
BEGIN;
-- Additive supplier-only migration. It never changes any activation flags.
ALTER TABLE teyza_supplier_commerce.quotes ADD COLUMN IF NOT EXISTS address_hash text;
ALTER TABLE teyza_supplier_commerce.quotes ADD COLUMN IF NOT EXISTS supplier_data_consent boolean NOT NULL DEFAULT false;
ALTER TABLE teyza_supplier_commerce.payments ADD COLUMN IF NOT EXISTS checkout_url text;
ALTER TABLE teyza_supplier_commerce.payments ADD COLUMN IF NOT EXISTS payer_email text;
CREATE UNIQUE INDEX IF NOT EXISTS supplier_one_payment_per_order ON teyza_supplier_commerce.payments(order_id);
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.save_cart_quote(
 p_id uuid,p_uid text,p_postal text,p_hash text,p_items jsonb,p_subtotal bigint,p_shipping bigint,p_import bigint,p_total bigint,
 p_from date,p_to date,p_expiry timestamptz
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
  RAISE EXCEPTION 'Invalid bound cart';
 END IF;
 IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 10 OR EXISTS(
  SELECT 1 FROM jsonb_array_elements(p_items) item
  WHERE jsonb_typeof(item) IS DISTINCT FROM 'object'
    OR coalesce(item->>'productId','') !~ '^[a-f0-9]{64}$'
    OR coalesce(item->>'fingerprint','') !~ '^[a-f0-9]{64}$'
    OR length(coalesce(item->>'variantId','')) NOT BETWEEN 1 AND 200
    OR coalesce(item->>'quantity','') !~ '^[1-9][0-9]{0,2}$'
    OR coalesce(item->>'maxSupplierLandedCents','') !~ '^[1-9][0-9]{0,9}$'
 ) OR (SELECT count(DISTINCT item->>'productId') FROM jsonb_array_elements(p_items) item)<>jsonb_array_length(p_items)
 THEN RAISE EXCEPTION 'Invalid bound cart items'; END IF;
 PERFORM teyza_supplier_commerce.save_quote(p_id,p_uid,p_postal,p_items,p_subtotal,p_shipping,p_import,p_total,p_from,p_to,p_expiry);
 UPDATE teyza_supplier_commerce.quotes SET address_hash=p_hash,supplier_data_consent=true WHERE quote_id=p_id;
 RETURN p_id;
END;
$$;

CREATE OR REPLACE FUNCTION teyza_supplier_commerce.payment_state(p_uid text,p_ref text,p_env text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p teyza_supplier_commerce.payments%ROWTYPE; o teyza_supplier_commerce.orders%ROWTYPE; q teyza_supplier_commerce.quotes%ROWTYPE;
BEGIN
 SELECT * INTO p FROM teyza_supplier_commerce.payments WHERE reference=p_ref AND environment=p_env;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO o FROM teyza_supplier_commerce.orders WHERE order_id=p.order_id;
 IF NOT FOUND OR (p_uid IS NOT NULL AND o.shopper_uid<>p_uid) THEN RETURN NULL; END IF;
 SELECT * INTO q FROM teyza_supplier_commerce.quotes WHERE quote_id=o.quote_id;
 RETURN jsonb_build_object('expiresAt',q.expires_at,'reference',p.reference,'amount',p.amount_cents,'currency',p.currency,
 'mode',p.environment,'email',p.payer_email,'state',p.state,'orderStatus',o.status,'orderId',o.order_id,'authorization_url',p.checkout_url);
END;
$$;

CREATE OR REPLACE FUNCTION teyza_supplier_commerce.claim_order_payment(
 p_uid text,p_quote uuid,p_request uuid,p_hash text,p_address jsonb,p_email text,p_env text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE q teyza_supplier_commerce.quotes%ROWTYPE; o teyza_supplier_commerce.orders%ROWTYPE;
 p teyza_supplier_commerce.payments%ROWTYPE; flags teyza_supplier_commerce.settings%ROWTYPE;
 oid uuid;
BEGIN
 IF p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 OR p_request IS NULL OR p_quote IS NULL OR p_hash IS NULL
  OR p_hash !~ '^[a-f0-9]{64}$' OR p_env IS NULL OR p_env NOT IN ('test','live') OR p_email IS NULL
  OR length(p_email) NOT BETWEEN 3 AND 254 OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  OR jsonb_typeof(p_address) IS DISTINCT FROM 'object' OR octet_length(p_address::text)>4000
  OR coalesce(p_address->>'country','')<>'ZA' OR coalesce(p_address->>'postalCode','') !~ '^[0-9]{4}$'
 THEN RAISE EXCEPTION 'Invalid supplier checkout request'; END IF;
 -- Serialize by verified owner and quote; uniqueness also protects retries.
 PERFORM pg_advisory_xact_lock(hashtextextended('supplier:shopper:'||p_uid,0));
 SELECT * INTO q FROM teyza_supplier_commerce.quotes WHERE quote_id=p_quote AND shopper_uid=p_uid FOR UPDATE;
 IF NOT FOUND OR q.supplier_data_consent IS NOT TRUE OR q.address_hash IS NULL OR q.address_hash<>p_hash OR q.postal_code<>p_address->>'postalCode' THEN
  RAISE EXCEPTION 'Supplier quote unavailable';
 END IF;
 -- Live pilot is an explicitly approved single-item supplier shipment.
 IF p_env='live' AND (jsonb_array_length(q.items)<>1 OR q.items->0->>'supplierBalanceApproved' IS DISTINCT FROM 'true'
   OR length(coalesce(q.items->0->>'warehouseStorageId','')) NOT BETWEEN 1 AND 200
   OR length(coalesce(q.items->0->>'logisticName','')) NOT BETWEEN 2 AND 100
   OR coalesce(q.items->0->>'supplierUnitUsdCents','') !~ '^[1-9][0-9]{0,8}$'
   OR coalesce(q.items->0->>'supplierPayableUsdCents','') !~ '^[1-9][0-9]{0,8}$'
   OR (q.items->0->>'supplierPayableUsdCents')::bigint<(q.items->0->>'supplierUnitUsdCents')::bigint*(q.items->0->>'quantity')::bigint
  ) THEN RAISE EXCEPTION 'Live supplier quote evidence missing'; END IF;
 SELECT * INTO o FROM teyza_supplier_commerce.orders WHERE shopper_uid=p_uid AND request_id=p_request::text;
 IF FOUND THEN
  IF o.quote_id<>p_quote OR o.delivery_address<>p_address THEN RAISE EXCEPTION 'Supplier request conflict'; END IF;
  SELECT * INTO p FROM teyza_supplier_commerce.payments WHERE order_id=o.order_id;
  IF NOT FOUND OR p.environment<>p_env OR lower(p.payer_email)<>lower(p_email) THEN RAISE EXCEPTION 'Supplier payment conflict'; END IF;
  RETURN teyza_supplier_commerce.payment_state(p_uid,p.reference,p_env)||jsonb_build_object('claimed',false);
 END IF;
 IF EXISTS(SELECT 1 FROM teyza_supplier_commerce.orders WHERE quote_id=p_quote) OR q.expires_at<=clock_timestamp() THEN
  RAISE EXCEPTION 'Supplier quote unavailable'; END IF;
 SELECT * INTO flags FROM teyza_supplier_commerce.settings WHERE id=1 FOR SHARE;
 IF NOT FOUND OR NOT flags.checkout_enabled OR (p_env='live' AND (NOT flags.live_payments_enabled OR NOT flags.fulfilment_enabled))
    OR (p_env='test' AND (flags.live_payments_enabled OR flags.fulfilment_enabled)) THEN
  RAISE EXCEPTION 'Supplier payment disabled'; END IF;
 oid:=gen_random_uuid();
 INSERT INTO teyza_supplier_commerce.orders(order_id,quote_id,shopper_uid,request_id,delivery_address,total_cents,currency,status)
 VALUES(oid,p_quote,p_uid,p_request::text,p_address,q.total_cents,'ZAR','awaiting_payment');
 INSERT INTO teyza_supplier_commerce.payments(payment_id,order_id,reference,environment,amount_cents,currency,state,payer_email)
 VALUES(gen_random_uuid(),oid,'teyza-supplier-'||oid::text,p_env,q.total_cents,'ZAR','initializing',p_email)
 RETURNING * INTO p;
 INSERT INTO teyza_supplier_commerce.order_events(order_id,event_type) VALUES(oid,'payment_initialization_claimed');
 RETURN teyza_supplier_commerce.payment_state(p_uid,p.reference,p_env)||jsonb_build_object('claimed',true);
END;
$$;

CREATE OR REPLACE FUNCTION teyza_supplier_commerce.record_checkout(p_ref text,p_env text,p_url text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p teyza_supplier_commerce.payments%ROWTYPE;
BEGIN
 IF p_url IS NOT NULL AND (length(p_url)>300 OR p_url !~ '^https://checkout\.paystack\.com/[A-Za-z0-9/_-]+$') THEN
  RAISE EXCEPTION 'Invalid checkout URL'; END IF;
 SELECT * INTO p FROM teyza_supplier_commerce.payments WHERE reference=p_ref AND environment=p_env FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- An uncertain response is reconciled by provider verify; never blindly re-initialize.
 IF p.state='initializing' THEN
  UPDATE teyza_supplier_commerce.payments SET checkout_url=p_url,state=CASE WHEN p_url IS NULL THEN 'payment_unknown' ELSE 'checkout_open' END WHERE payment_id=p.payment_id;
  INSERT INTO teyza_supplier_commerce.order_events(order_id,event_type) VALUES(p.order_id,CASE WHEN p_url IS NULL THEN 'initialization_uncertain' ELSE 'checkout_open' END);
 ELSIF p.state='checkout_open' AND p.checkout_url IS DISTINCT FROM p_url THEN RAISE EXCEPTION 'Checkout URL conflict';
 END IF;
 RETURN teyza_supplier_commerce.payment_state(NULL,p_ref,p_env);
END;
$$;

CREATE OR REPLACE FUNCTION teyza_supplier_commerce.record_verified_payment(
 p_ref text,p_env text,p_amount bigint,p_currency text,p_tx text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p teyza_supplier_commerce.payments%ROWTYPE; o teyza_supplier_commerce.orders%ROWTYPE;
 q teyza_supplier_commerce.quotes%ROWTYPE; f teyza_supplier_commerce.settings%ROWTYPE; target text;
BEGIN
 SELECT * INTO p FROM teyza_supplier_commerce.payments WHERE reference=p_ref AND environment=p_env FOR UPDATE;
 IF NOT FOUND OR p_amount IS NULL OR p_amount<>p.amount_cents OR p_currency IS DISTINCT FROM 'ZAR'
  OR p_tx IS NULL OR p_tx !~ '^[1-9][0-9]{0,29}$' THEN RAISE EXCEPTION 'Verified payment mismatch'; END IF;
 IF p.verified_at IS NOT NULL THEN
  IF p.provider_transaction_id<>p_tx THEN RAISE EXCEPTION 'Transaction identity conflict'; END IF;
  RETURN teyza_supplier_commerce.payment_state(NULL,p_ref,p_env);
 END IF;
 IF p.state NOT IN ('initializing','checkout_open','payment_unknown') THEN RAISE EXCEPTION 'Unexpected payment state'; END IF;
 SELECT * INTO o FROM teyza_supplier_commerce.orders WHERE order_id=p.order_id FOR UPDATE;
 IF o.total_cents<>p.amount_cents OR o.currency<>'ZAR' THEN RAISE EXCEPTION 'Order amount mismatch'; END IF;
 SELECT * INTO q FROM teyza_supplier_commerce.quotes WHERE quote_id=o.quote_id;
 SELECT * INTO f FROM teyza_supplier_commerce.settings WHERE id=1 FOR SHARE;
 target:=CASE WHEN p_env='test' THEN 'test_paid'
   WHEN q.expires_at>clock_timestamp() AND f.checkout_enabled AND f.live_payments_enabled AND f.fulfilment_enabled THEN 'paid'
   ELSE 'paid_review' END;
 UPDATE teyza_supplier_commerce.payments SET state=target,provider_transaction_id=p_tx,verified_at=clock_timestamp() WHERE payment_id=p.payment_id;
 UPDATE teyza_supplier_commerce.orders SET status=target,updated_at=clock_timestamp() WHERE order_id=o.order_id;
 INSERT INTO teyza_supplier_commerce.order_events(order_id,event_type) VALUES(o.order_id,target);
 -- A verified payment alone must NOT create an external supplier order.
 RETURN teyza_supplier_commerce.payment_state(NULL,p_ref,p_env);
END;
$$;

REVOKE ALL ON FUNCTION teyza_supplier_commerce.save_cart_quote(uuid,text,text,text,jsonb,bigint,bigint,bigint,bigint,date,date,timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.payment_state(text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.claim_order_payment(text,uuid,uuid,text,jsonb,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.record_checkout(text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.record_verified_payment(text,text,bigint,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.save_cart_quote(uuid,text,text,text,jsonb,bigint,bigint,bigint,bigint,date,date,timestamptz) TO teyza_supplier_checkout_api;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.payment_state(text,text,text) TO teyza_supplier_checkout_api;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.claim_order_payment(text,uuid,uuid,text,jsonb,text,text) TO teyza_supplier_checkout_api;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.record_checkout(text,text,text) TO teyza_supplier_checkout_api;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.record_verified_payment(text,text,bigint,text,text) TO teyza_supplier_checkout_api;

CREATE TABLE IF NOT EXISTS teyza_supplier_commerce.provider_events(
 dedupe_key text PRIMARY KEY, reference text NOT NULL REFERENCES teyza_supplier_commerce.payments(reference),
 environment text NOT NULL CHECK(environment IN ('test','live')), transaction_id text NOT NULL,
 state text NOT NULL CHECK(state IN ('queued','verified')) DEFAULT 'queued',
 created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON teyza_supplier_commerce.provider_events FROM PUBLIC;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.queue_payment_event(p_key text,p_ref text,p_env text,p_tx text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE e teyza_supplier_commerce.provider_events%ROWTYPE;
BEGIN
 IF p_key IS DISTINCT FROM 'paystack:'||p_env||':charge.success:'||p_tx OR p_env IS NULL OR p_env NOT IN ('test','live') OR p_tx IS NULL OR p_tx !~ '^[1-9][0-9]{0,29}$' THEN RAISE EXCEPTION 'Invalid provider event'; END IF;
 IF NOT EXISTS(SELECT 1 FROM teyza_supplier_commerce.payments WHERE reference=p_ref AND environment=p_env) THEN RETURN 'unknown'; END IF;
 INSERT INTO teyza_supplier_commerce.provider_events(dedupe_key,reference,environment,transaction_id) VALUES(p_key,p_ref,p_env,p_tx)
 ON CONFLICT(dedupe_key) DO NOTHING;
 SELECT * INTO e FROM teyza_supplier_commerce.provider_events WHERE dedupe_key=p_key;
 IF e.reference<>p_ref OR e.environment<>p_env OR e.transaction_id<>p_tx THEN RAISE EXCEPTION 'Provider event conflict'; END IF;
 RETURN e.state;
END; $$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.complete_payment_event(p_key text,p_ref text,p_env text,p_tx text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM teyza_supplier_commerce.payments WHERE reference=p_ref AND environment=p_env AND provider_transaction_id=p_tx AND verified_at IS NOT NULL) THEN RETURN false; END IF;
 UPDATE teyza_supplier_commerce.provider_events SET state='verified' WHERE dedupe_key=p_key AND reference=p_ref AND environment=p_env AND transaction_id=p_tx;
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.queue_payment_event(text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.complete_payment_event(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.queue_payment_event(text,text,text,text) TO teyza_supplier_checkout_api;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.complete_payment_event(text,text,text,text) TO teyza_supplier_checkout_api;
COMMIT;
