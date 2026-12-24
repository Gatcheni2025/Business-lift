
BEGIN;
-- Isolated worker role. This additive migration neither changes the checkout
-- switches nor authorises a supplier balance debit.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_supplier_fulfilment_api') THEN
  CREATE ROLE teyza_supplier_fulfilment_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 END IF;
END $$;
GRANT USAGE ON SCHEMA teyza_supplier_commerce TO teyza_supplier_fulfilment_api;
ALTER TABLE teyza_supplier_commerce.fulfilment_jobs ADD COLUMN IF NOT EXISTS journal_version integer;
ALTER TABLE teyza_supplier_commerce.fulfilment_jobs ADD COLUMN IF NOT EXISTS journal_record jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS cj_journal_provider_order ON teyza_supplier_commerce.fulfilment_jobs((journal_record->>'providerOrderId')) WHERE supplier='cj' AND journal_record->>'providerOrderId' IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cj_journal_parent_order ON teyza_supplier_commerce.fulfilment_jobs((journal_record->>'parentId')) WHERE supplier='cj' AND journal_record->>'parentId' IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cj_journal_pay_id ON teyza_supplier_commerce.fulfilment_jobs((journal_record->>'payId')) WHERE supplier='cj' AND journal_record->>'payId' IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cj_journal_customer_ref ON teyza_supplier_commerce.fulfilment_jobs((journal_record->>'customerPaymentRef')) WHERE supplier='cj' AND journal_record->>'customerPaymentRef' IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cj_journal_customer_transaction ON teyza_supplier_commerce.fulfilment_jobs((journal_record->>'customerTransactionId')) WHERE supplier='cj' AND journal_record->>'customerTransactionId' IS NOT NULL;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.fulfilment_journal_get(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r jsonb;
BEGIN SELECT journal_record INTO r FROM teyza_supplier_commerce.fulfilment_jobs WHERE order_id=p_id AND supplier='cj'; RETURN r; END;
$$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.fulfilment_journal_cas(p_id uuid,p_expected integer,p_next jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j teyza_supplier_commerce.fulfilment_jobs%ROWTYPE; o teyza_supplier_commerce.orders%ROWTYPE;
 p teyza_supplier_commerce.payments%ROWTYPE; q teyza_supplier_commerce.quotes%ROWTYPE; flags teyza_supplier_commerce.settings%ROWTYPE;
 s text; prev text; v int;
BEGIN
 IF p_id IS NULL OR jsonb_typeof(p_next) IS DISTINCT FROM 'object' OR octet_length(p_next::text)>32000
   OR p_next->>'orderId' IS DISTINCT FROM p_id::text OR coalesce(p_next->>'descriptorHash','') !~ '^[a-f0-9]{64}$'
   OR coalesce(p_next->>'version','') !~ '^(0|[1-9][0-9]{0,8})$'
 THEN RETURN false; END IF;
 s:=p_next->>'state';v:=(p_next->>'version')::int;
 SELECT * INTO o FROM teyza_supplier_commerce.orders WHERE order_id=p_id FOR UPDATE;
 IF NOT FOUND OR o.status NOT IN ('paid','supplier_paid','paid_review') THEN RETURN false; END IF;
 SELECT * INTO p FROM teyza_supplier_commerce.payments WHERE order_id=p_id AND environment='live' AND verified_at IS NOT NULL AND state IN ('paid','paid_review');
 IF NOT FOUND OR p.amount_cents<>o.total_cents OR p.currency<>'ZAR' OR p_next->>'customerPaymentRef' IS DISTINCT FROM p.reference OR p_next->>'customerTransactionId' IS DISTINCT FROM p.provider_transaction_id THEN RETURN false; END IF;
 SELECT * INTO q FROM teyza_supplier_commerce.quotes WHERE quote_id=o.quote_id;
 SELECT * INTO flags FROM teyza_supplier_commerce.settings WHERE id=1 FOR SHARE;
 SELECT * INTO j FROM teyza_supplier_commerce.fulfilment_jobs WHERE order_id=p_id AND supplier='cj' FOR UPDATE;
 IF NOT FOUND THEN
  IF p_expected IS NOT NULL OR v<>0 OR s<>'new' OR o.status<>'paid' OR q.expires_at<=clock_timestamp() OR flags.id IS DISTINCT FROM 1 OR flags.checkout_enabled IS DISTINCT FROM true OR flags.live_payments_enabled IS DISTINCT FROM true OR flags.fulfilment_enabled IS DISTINCT FROM true THEN RETURN false; END IF;
  INSERT INTO teyza_supplier_commerce.fulfilment_jobs(job_id,order_id,supplier,idempotency_key,state,journal_version,journal_record)
  VALUES(gen_random_uuid(),p_id,'cj','teyza-'||p_id::text,s,v,p_next);
  RETURN true;
 END IF;
 IF p_expected IS NULL OR j.journal_version IS DISTINCT FROM p_expected OR v<>p_expected+1 OR p_next->>'descriptorHash' IS DISTINCT FROM j.journal_record->>'descriptorHash' THEN RETURN false; END IF;
 prev:=j.state;
 IF NOT ((prev='new' AND s='creating') OR (prev='creating' AND s IN ('create_ack','manual_review','created')) OR
  (prev='create_ack' AND s='created') OR (prev='created' AND s='carting') OR
  (prev='carting' AND s IN ('cart_ack','carted')) OR (prev='cart_ack' AND s='carted') OR
  (prev='carted' AND s='confirming') OR (prev='confirming' AND s IN ('confirm_ack','confirmed')) OR
  (prev='confirm_ack' AND s='confirmed') OR (prev='confirmed' AND s='generating') OR
  (prev='generating' AND s IN ('payment_ready','manual_review')) OR
  (prev='payment_ready' AND s='paying') OR (prev='paying' AND s IN ('balance_ack','supplier_paid')) OR
  (prev='balance_ack' AND s='supplier_paid')) THEN RETURN false; END IF;
 -- Claim each provider write only while all live controls stay on and the
 -- immutable shopper quote is current. Read-only reconciliation is allowed
 -- after pause or expiry, so a paid supplier debit is never lost.
 IF s IN ('creating','carting','confirming','generating','paying') AND
  (o.status<>'paid' OR q.expires_at<=clock_timestamp() OR flags.id IS DISTINCT FROM 1 OR flags.checkout_enabled IS DISTINCT FROM true OR flags.live_payments_enabled IS DISTINCT FROM true OR flags.fulfilment_enabled IS DISTINCT FROM true) THEN RETURN false; END IF;
 -- Once known, provider identities cannot be replaced by a subsequent stage.
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['providerOrderId','parentId','payId']) AS names(k) WHERE j.journal_record->>k IS NOT NULL AND p_next->>k IS DISTINCT FROM j.journal_record->>k) THEN RETURN false; END IF;
 UPDATE teyza_supplier_commerce.fulfilment_jobs SET state=s,journal_version=v,journal_record=p_next,
  supplier_order_id=coalesce(p_next->>'providerOrderId',supplier_order_id),tracking_number=coalesce(p_next->>'trackingNumber',tracking_number),updated_at=clock_timestamp()
  WHERE job_id=j.job_id AND journal_version=p_expected;
 IF NOT FOUND THEN RETURN false; END IF;
 IF s='supplier_paid' THEN
  UPDATE teyza_supplier_commerce.orders SET status='supplier_paid',updated_at=clock_timestamp() WHERE order_id=p_id;
 ELSIF s='manual_review' THEN
  UPDATE teyza_supplier_commerce.orders SET status='paid_review',updated_at=clock_timestamp() WHERE order_id=p_id;
 END IF;
 INSERT INTO teyza_supplier_commerce.order_events(order_id,event_type) VALUES(p_id,'cj_'||s);
 RETURN true;
END;
$$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.fulfilment_work(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE o teyza_supplier_commerce.orders%ROWTYPE; p teyza_supplier_commerce.payments%ROWTYPE; q teyza_supplier_commerce.quotes%ROWTYPE;
BEGIN
 SELECT * INTO o FROM teyza_supplier_commerce.orders WHERE order_id=p_id AND status IN ('paid','paid_review','supplier_paid');
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO p FROM teyza_supplier_commerce.payments WHERE order_id=p_id AND environment='live' AND verified_at IS NOT NULL AND state IN ('paid','paid_review');
 IF NOT FOUND OR p.amount_cents<>o.total_cents OR p.currency<>'ZAR' THEN RETURN NULL; END IF;
 SELECT * INTO q FROM teyza_supplier_commerce.quotes WHERE quote_id=o.quote_id;
 RETURN jsonb_build_object('orderId',o.order_id,'orderStatus',o.status,'customerTotalCents',o.total_cents,
  'customerPaymentRef',p.reference,'customerTransactionId',p.provider_transaction_id,'deliveryAddress',o.delivery_address,
  'quoteId',q.quote_id,'addressHash',q.address_hash,'items',q.items,'quoteExpiresAt',q.expires_at);
END;
$$;
CREATE OR REPLACE FUNCTION teyza_supplier_commerce.pending_fulfilment_work()
RETURNS SETOF uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 RETURN QUERY SELECT o.order_id FROM teyza_supplier_commerce.orders o
 JOIN teyza_supplier_commerce.payments p ON p.order_id=o.order_id AND p.environment='live' AND p.verified_at IS NOT NULL
 LEFT JOIN teyza_supplier_commerce.fulfilment_jobs j ON j.order_id=o.order_id AND j.supplier='cj'
 WHERE o.status='paid' AND (j.state IS NULL OR j.state NOT IN ('supplier_paid','manual_review')) OR
       (o.status='paid_review' AND j.state IN ('paying','balance_ack'))
 ORDER BY o.created_at LIMIT 20;
END;
$$;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.fulfilment_journal_get(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.fulfilment_journal_cas(uuid,integer,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.fulfilment_work(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.pending_fulfilment_work() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.fulfilment_journal_get(uuid) TO teyza_supplier_fulfilment_api;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.fulfilment_journal_cas(uuid,integer,jsonb) TO teyza_supplier_fulfilment_api;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.fulfilment_work(uuid) TO teyza_supplier_fulfilment_api;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.pending_fulfilment_work() TO teyza_supplier_fulfilment_api;

CREATE OR REPLACE FUNCTION teyza_supplier_commerce.fulfilment_hold(p_id uuid,p_reason text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_reason IS NULL OR p_reason !~ '^[a-z0-9_]{3,120}$' THEN RETURN false; END IF;
 UPDATE teyza_supplier_commerce.orders SET status='paid_review',updated_at=clock_timestamp() WHERE order_id=p_id AND status='paid';
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO teyza_supplier_commerce.order_events(order_id,event_type,details) VALUES(p_id,'supplier_review_required',jsonb_build_object('reason',p_reason));
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION teyza_supplier_commerce.fulfilment_hold(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_supplier_commerce.fulfilment_hold(uuid,text) TO teyza_supplier_fulfilment_api;
COMMIT;
