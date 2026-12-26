BEGIN;
-- Distinct merchant-operated fulfilment mode. Never authorise the automatic
-- CJ journal or balance worker merely because customer checkout is enabled.
ALTER TABLE teyza_supplier_commerce.settings ADD COLUMN IF NOT EXISTS manual_fulfilment_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS teyza_supplier_commerce.manual_fulfilment (
 order_id uuid PRIMARY KEY REFERENCES teyza_supplier_commerce.orders(order_id), state text NOT NULL CHECK(state IN ('awaiting_supplier','supplier_ordered','shipped','delivered','review_required','refund_review','refund_recorded')),
 supplier_order_id text UNIQUE,tracking_number text,refund_reference text UNIQUE,updated_at timestamptz NOT NULL DEFAULT now(),created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON teyza_supplier_commerce.manual_fulfilment FROM PUBLIC;
DO $$BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_supplier_manual_admin') THEN
  CREATE ROLE teyza_supplier_manual_admin NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 END IF;
END$$;
GRANT USAGE ON SCHEMA teyza_supplier_commerce TO teyza_supplier_manual_admin;
-- Domestic baskets are checked independently of the historic CJ quote format.
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.save_cart_quote(
 p_id uuid,p_uid text,p_postal text,p_hash text,p_items jsonb,p_subtotal bigint,p_shipping bigint,p_import bigint,p_total bigint,
 p_from date,p_to date,p_expiry timestamptz
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM teyza_supplier_commerce.settings WHERE id=1 AND checkout_enabled
   AND live_payments_enabled AND manual_fulfilment_enabled AND NOT fulfilment_enabled)
 OR p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$'
 OR p_postal IS NULL OR p_postal !~ '^[0-9]{4}$' OR p_import IS DISTINCT FROM 0 OR p_shipping<0
 OR p_subtotal<=0 OR p_total<>p_subtotal+p_shipping OR p_total>9007199254740991
 OR p_from<CURRENT_DATE OR p_to<p_from OR p_to>CURRENT_DATE+21
 OR p_expiry<=clock_timestamp() OR p_expiry>clock_timestamp()+interval '15 minutes'
 OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items)=0
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_items) i WHERE
    i->>'provider' IS DISTINCT FROM 'gadgetgyz' OR i->'manualFulfilmentApproved' IS DISTINCT FROM 'true'::jsonb
    OR i->'supplierBalanceApproved' IS DISTINCT FROM 'false'::jsonb
    OR coalesce(i->>'productId','') !~ '^[a-f0-9]{64}$' OR coalesce(i->>'fingerprint','') !~ '^[a-f0-9]{64}$'
    OR length(coalesce(i->>'sku','')) NOT BETWEEN 1 AND 200
    OR coalesce(i->>'quantity','') !~ '^[1-9][0-9]*$' OR coalesce(i->>'unitCents','') !~ '^[1-9][0-9]*$'
    OR coalesce(i->>'stock','') !~ '^[1-9][0-9]*$' OR (i->>'quantity')::bigint>(i->>'stock')::bigint)
 OR (SELECT count(DISTINCT i->>'productId') FROM jsonb_array_elements(p_items) i)<>jsonb_array_length(p_items)
 OR (SELECT sum((i->>'unitCents')::numeric*(i->>'quantity')::numeric) FROM jsonb_array_elements(p_items) i)<>p_subtotal
 THEN RAISE EXCEPTION 'Invalid domestic quote'; END IF;
 INSERT INTO teyza_supplier_commerce.quotes(quote_id,shopper_uid,postal_code,address_hash,items,subtotal_cents,
   shipping_cents,import_cents,total_cents,estimated_arrival_from,estimated_arrival_to,expires_at,supplier_data_consent)
 VALUES(p_id,p_uid,p_postal,p_hash,p_items,p_subtotal,p_shipping,0,p_total,p_from,p_to,p_expiry,true);
 RETURN p_id;
END;$$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.domestic_items(p_uid text,p_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT items FROM teyza_supplier_commerce.quotes WHERE shopper_uid=p_uid AND quote_id=p_id
   AND supplier_data_consent AND expires_at>clock_timestamp() AND items->0->>'provider'='gadgetgyz';
$$;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.domestic_items(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.domestic_items(text,uuid) TO teyza_supplier_checkout_api;

CREATE OR REPLACE FUNCTION teyza_supplier_commerce.claim_order_payment(
 p_uid text,p_quote uuid,p_request uuid,p_hash text,p_address jsonb,p_email text,p_env text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE q teyza_supplier_commerce.quotes%ROWTYPE; o teyza_supplier_commerce.orders%ROWTYPE;
 p teyza_supplier_commerce.payments%ROWTYPE; flags teyza_supplier_commerce.settings%ROWTYPE;
 oid uuid; line jsonb; held numeric;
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
 IF p_env<>'live' OR q.import_cents<>0 OR jsonb_array_length(q.items)=0 OR EXISTS (
  SELECT 1 FROM jsonb_array_elements(q.items) i WHERE i->>'provider' IS DISTINCT FROM 'gadgetgyz'
  OR i->'manualFulfilmentApproved' IS DISTINCT FROM 'true'::jsonb
  OR i->'supplierBalanceApproved' IS DISTINCT FROM 'false'::jsonb)
 THEN RAISE EXCEPTION 'Domestic manual payment required'; END IF;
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
 IF NOT FOUND OR NOT flags.checkout_enabled OR NOT flags.live_payments_enabled
    OR flags.fulfilment_enabled OR NOT flags.manual_fulfilment_enabled THEN
  RAISE EXCEPTION 'Manual payments disabled'; END IF;
 -- Lock shared SKUs in a fixed order. Pending Paystack sessions and unplaced
 -- paid orders compete for the same stock, without a daily or order value cap.
 FOR line IN SELECT i FROM jsonb_array_elements(q.items) i ORDER BY i->>'productId' LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('gadgetgyz:'||(line->>'productId'),0));
  SELECT coalesce(sum((i->>'quantity')::bigint),0) INTO held
    FROM teyza_supplier_commerce.orders x JOIN teyza_supplier_commerce.quotes y ON x.quote_id=y.quote_id
    JOIN teyza_supplier_commerce.payments pay ON pay.order_id=x.order_id
    LEFT JOIN teyza_supplier_commerce.manual_fulfilment mf ON mf.order_id=x.order_id
    CROSS JOIN LATERAL jsonb_array_elements(y.items) i
    WHERE pay.environment='live' AND i->>'productId'=line->>'productId' AND
    ((pay.verified_at IS NULL AND y.expires_at>clock_timestamp()) OR mf.state IN ('awaiting_supplier','review_required','refund_review')
     OR (mf.state IN ('supplier_ordered','shipped') AND mf.updated_at>clock_timestamp()-interval '30 minutes'));
  IF held+(line->>'quantity')::bigint>(line->>'stock')::bigint THEN RAISE EXCEPTION 'Stock changed'; END IF;
 END LOOP;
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

CREATE OR REPLACE FUNCTION teyza_supplier_commerce.record_verified_payment(
 p_ref text,p_env text,p_amount bigint,p_currency text,p_tx text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p teyza_supplier_commerce.payments%ROWTYPE; o teyza_supplier_commerce.orders%ROWTYPE;
 q teyza_supplier_commerce.quotes%ROWTYPE; f teyza_supplier_commerce.settings%ROWTYPE; target text; manual boolean; order_target text;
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
 manual:=p_env='live' AND q.items->0->>'manualFulfilmentApproved'='true' AND q.items->0->>'supplierBalanceApproved'='false';
 target:=CASE WHEN p_env='test' THEN 'test_paid'
   WHEN q.expires_at>clock_timestamp() AND f.checkout_enabled AND f.live_payments_enabled AND
     ((coalesce(manual,false) AND f.manual_fulfilment_enabled AND NOT f.fulfilment_enabled)
      OR (NOT coalesce(manual,false) AND f.fulfilment_enabled AND NOT f.manual_fulfilment_enabled)) THEN 'paid'
   ELSE 'paid_review' END;
 order_target:=CASE WHEN coalesce(manual,false) AND target='paid' THEN 'manual_fulfilment_pending' ELSE target END;
 UPDATE teyza_supplier_commerce.payments SET state=target,provider_transaction_id=p_tx,verified_at=clock_timestamp() WHERE payment_id=p.payment_id;
 UPDATE teyza_supplier_commerce.orders SET status=order_target,updated_at=clock_timestamp() WHERE order_id=o.order_id;
 IF coalesce(manual,false) THEN
  INSERT INTO teyza_supplier_commerce.manual_fulfilment(order_id,state)
    VALUES(o.order_id,CASE WHEN target='paid' THEN 'awaiting_supplier' ELSE 'review_required' END) ON CONFLICT(order_id) DO NOTHING;
 END IF;
 INSERT INTO teyza_supplier_commerce.order_events(order_id,event_type) VALUES(o.order_id,order_target);
 -- A verified payment alone must NOT create an external supplier order.
 RETURN teyza_supplier_commerce.payment_state(NULL,p_ref,p_env);
END;
$$;


CREATE OR REPLACE FUNCTION teyza_supplier_commerce.manual_pending_payments() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('reference',p.reference,'mode',p.environment,'amount',p.amount_cents,'currency',p.currency)),'[]'::jsonb)
 FROM (SELECT x.* FROM teyza_supplier_commerce.payments x JOIN teyza_supplier_commerce.orders o ON o.order_id=x.order_id JOIN teyza_supplier_commerce.quotes q ON q.quote_id=o.quote_id
  WHERE x.environment='live' AND x.state IN ('initializing','checkout_open','payment_unknown') AND x.created_at>clock_timestamp()-interval '7 days' AND q.items->0->>'manualFulfilmentApproved'='true'
  ORDER BY x.created_at DESC) p;
$$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.manual_queue() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('orderId',o.order_id,'state',m.state,'paymentState',p.state,'amountCents',p.amount_cents,'shippingCents',q.shipping_cents,'reference',p.reference,
  'payerEmail',p.payer_email,'deliveryAddress',o.delivery_address,'items',q.items,'estimatedArrivalFrom',q.estimated_arrival_from,'estimatedArrivalTo',q.estimated_arrival_to,
  'supplierOrderId',m.supplier_order_id,'trackingNumber',m.tracking_number,'refundReference',m.refund_reference,'createdAt',m.created_at,'updatedAt',m.updated_at) ORDER BY m.created_at DESC),'[]'::jsonb)
 FROM (SELECT * FROM teyza_supplier_commerce.manual_fulfilment ORDER BY (state IN ('awaiting_supplier','supplier_ordered','shipped','review_required','refund_review')) DESC,created_at DESC) m JOIN teyza_supplier_commerce.orders o ON o.order_id=m.order_id JOIN teyza_supplier_commerce.payments p ON p.order_id=o.order_id
 JOIN teyza_supplier_commerce.quotes q ON q.quote_id=o.quote_id WHERE p.environment='live' AND p.verified_at IS NOT NULL;
$$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.manual_update(p_id uuid,p_action text,p_value text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r teyza_supplier_commerce.manual_fulfilment%ROWTYPE; next_state text; order_status text;
BEGIN
 SELECT * INTO r FROM teyza_supplier_commerce.manual_fulfilment WHERE order_id=p_id FOR UPDATE;
 IF NOT FOUND OR p_action NOT IN ('supplier_ordered','shipped','delivered','refund_review') THEN RETURN false; END IF;
 IF p_action='supplier_ordered' AND r.state='awaiting_supplier' AND p_value ~ '^[A-Za-z0-9_-]{3,100}$' THEN
  UPDATE teyza_supplier_commerce.manual_fulfilment SET state='supplier_ordered',supplier_order_id=p_value,updated_at=clock_timestamp() WHERE order_id=p_id;order_status:='manual_supplier_ordered';
 ELSIF p_action='shipped' AND r.state='supplier_ordered' AND p_value ~ '^[A-Za-z0-9_-]{3,100}$' THEN
  UPDATE teyza_supplier_commerce.manual_fulfilment SET state='shipped',tracking_number=p_value,updated_at=clock_timestamp() WHERE order_id=p_id;order_status:='manual_shipped';
 ELSIF p_action='delivered' AND r.state='shipped' THEN
  UPDATE teyza_supplier_commerce.manual_fulfilment SET state='delivered',updated_at=clock_timestamp() WHERE order_id=p_id;order_status:='manual_delivered';
 ELSIF p_action='refund_review' AND r.state IN ('awaiting_supplier','review_required','supplier_ordered','shipped','delivered') THEN
  UPDATE teyza_supplier_commerce.manual_fulfilment SET state='refund_review',updated_at=clock_timestamp() WHERE order_id=p_id;order_status:='paid_review';
 ELSE RETURN false; END IF;
 UPDATE teyza_supplier_commerce.orders SET status=order_status,updated_at=clock_timestamp() WHERE order_id=p_id;
 INSERT INTO teyza_supplier_commerce.order_events(order_id,event_type) VALUES(p_id,'manual_'||p_action);
 RETURN true;
END;$$;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.manual_pending_payments() FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.manual_queue() FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.manual_update(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.manual_pending_payments() TO teyza_supplier_checkout_api;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.manual_queue() TO teyza_supplier_manual_admin;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.manual_update(uuid,text,text) TO teyza_supplier_manual_admin;
-- The private rate desk sees only the basket and delivery location. Prices
-- expire independently of the shorter payment quote, and cannot move between
-- addresses, accounts, basket quantities or retail prices.
CREATE TABLE IF NOT EXISTS teyza_supplier_commerce.delivery_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), uid text NOT NULL, binding text NOT NULL UNIQUE,
 delivery jsonb NOT NULL, basket jsonb NOT NULL, fee bigint CHECK(fee>=0),
 expires timestamptz NOT NULL DEFAULT clock_timestamp()+interval '24 hours'
);
REVOKE ALL ON TABLE teyza_supplier_commerce.delivery_requests FROM PUBLIC;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.delivery_request(
 owner_uid text, k text, dest jsonb, lines jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r teyza_supplier_commerce.delivery_requests%ROWTYPE;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM teyza_supplier_commerce.settings WHERE id=1 AND checkout_enabled
   AND live_payments_enabled AND manual_fulfilment_enabled AND NOT fulfilment_enabled) OR
   k !~ '^[0-9a-f]{64}$' OR length(owner_uid) NOT BETWEEN 1 AND 128 OR
   dest->>'country' IS DISTINCT FROM 'ZA' OR dest ? 'phone' OR dest ? 'recipient' OR
   jsonb_typeof(lines) IS DISTINCT FROM 'array' OR jsonb_array_length(lines)=0
   THEN RAISE EXCEPTION 'Invalid delivery request'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('delivery:'||k,0));
 DELETE FROM teyza_supplier_commerce.delivery_requests WHERE expires<=clock_timestamp();
 INSERT INTO teyza_supplier_commerce.delivery_requests(uid,binding,delivery,basket) VALUES(owner_uid,k,dest,lines)
   ON CONFLICT(binding) DO NOTHING;
 SELECT * INTO STRICT r FROM teyza_supplier_commerce.delivery_requests
  WHERE uid=owner_uid AND binding=k AND delivery=dest AND basket=lines;
 RETURN jsonb_build_object('pending',r.fee IS NULL,'cents',r.fee,'until',r.expires);
END;$$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.delivery_desk() RETURNS jsonb
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'delivery',delivery,'items',basket) ORDER BY expires),'[]'::jsonb)
 FROM teyza_supplier_commerce.delivery_requests WHERE expires>clock_timestamp() AND fee IS NULL;
$$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.delivery_price(target uuid, cents bigint) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF cents IS NULL OR cents<0 OR cents>9007199254740991 THEN RETURN false; END IF;
 UPDATE teyza_supplier_commerce.delivery_requests SET fee=cents,expires=clock_timestamp()+interval '30 minutes'
 WHERE id=target AND fee IS NULL AND expires>clock_timestamp();
 RETURN FOUND;
END;$$;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.delivery_request(text,text,jsonb,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.delivery_desk() FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.delivery_price(uuid,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.delivery_request(text,text,jsonb,jsonb) TO teyza_supplier_checkout_api;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.delivery_desk() TO teyza_supplier_manual_admin;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.delivery_price(uuid,bigint) TO teyza_supplier_manual_admin;
COMMIT;
