-- Administrative commerce visibility. No provider writes, no exposure of bank account details.
BEGIN;
SET LOCAL lock_timeout='8s';
CREATE TABLE teyza_registration.shopper_financial_reconciliation(
 order_id uuid PRIMARY KEY REFERENCES teyza_registration.shopper_order_payments(order_id) ON DELETE RESTRICT,
 refund_state text NOT NULL CHECK(refund_state IN ('none','pending','processing','needs_attention','failed','partial','processed','review_required')),
 refunded_cents integer NOT NULL CHECK(refunded_cents BETWEEN 0 AND 5000000),
 refund_ids text[] NOT NULL DEFAULT '{}',
 settlement_state text NOT NULL CHECK(settlement_state IN ('not_found','pending','failed','settled','review_required')),
 settlement_id text CHECK(settlement_id~'^[1-9][0-9]{0,19}CREATE OR REPLACE FUNCTION teyza_registration.staff_shopper_commerce_overview(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE actor record;
BEGIN
 SELECT * INTO actor FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR actor.actor_role IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
 'cardReleaseReady',teyza_registration.shopper_card_release_ready(),
 'orders',(SELECT jsonb_build_object('total',count(*),'cash',count(*) FILTER(WHERE payment_method='cash'),
 'card',count(*) FILTER(WHERE payment_method='card'),'completed',count(*) FILTER(WHERE status='completed'),
 'cancelled',count(*) FILTER(WHERE status='cancelled')) FROM commerce_orders),
 'payments',(SELECT jsonb_build_object('paid',count(*) FILTER(WHERE environment='live' AND state='paid'),
 'paidCents',coalesce(sum(amount_cents) FILTER(WHERE environment='live' AND state='paid'),0),
 'pending',count(*) FILTER(WHERE state IN ('initializing','pending')),
 'reviewRequired',count(*) FILTER(WHERE state='review_required'),
 'refundReview',count(*) FILTER(WHERE state='refund_review'),
 'refundReviewCents',coalesce(sum(amount_cents) FILTER(WHERE state='refund_review' AND environment='live'),0),
 'refunded',count(*) FILTER(WHERE state='refunded')) FROM shopper_order_payments),
 'bankReviewQueue',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM (
 SELECT b.request_id,b.registration_id,a.record#>>'{business,name}' AS business,b.bank_code,b.bank_last4,
 b.state,b.created_at,b.expires_at,commerce_selling_active(b.registration_id) AS selling_active
 FROM seller_bank_intake b JOIN applications a USING(registration_id)
 WHERE b.state='pending_review' AND b.expires_at>clock_timestamp()
 ORDER BY b.created_at,b.request_id LIMIT 200) q),
 'recentCardPayments',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM (
 SELECT p.order_id,p.reference,o.registration_id,a.record#>>'{business,name}' AS business,
 p.amount_cents,p.environment,p.state,o.status AS order_status,p.paid_at,p.updated_at
 FROM shopper_order_payments p JOIN commerce_orders o USING(order_id)
 JOIN applications a USING(registration_id)
 ORDER BY p.updated_at DESC,p.order_id LIMIT 200) q),
 'reconciliation',(SELECT jsonb_build_object(
 'providerSettled',count(*) FILTER(WHERE settlement_state='settled'),
 'refundPending',count(*) FILTER(WHERE refund_state IN ('pending','processing')),
 'refundNeedsAttention',count(*) FILTER(WHERE refund_state IN ('needs_attention','failed','review_required','partial')),
 'fullyRefunded',count(*) FILTER(WHERE refund_state='processed'),
 'lastCheckedAt',max(checked_at)) FROM shopper_financial_reconciliation),
 'recentOrders',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM (
 SELECT o.order_id,o.registration_id,a.record#>>'{business,name}' AS business,o.mode,o.status AS order_status,
 o.payment_method,o.total_cents,o.delivery_fee_cents,p.reference,p.state AS payment_state,
 coalesce(f.refund_state,CASE WHEN p.state='refund_review' THEN 'awaiting_action' ELSE 'not_checked' END) AS refund_state,
 coalesce(f.settlement_state,'not_checked') AS settlement_state,f.refunded_cents,f.settlement_id,f.checked_at,o.updated_at
 FROM commerce_orders o JOIN applications a USING(registration_id)
 LEFT JOIN shopper_order_payments p USING(order_id)
 LEFT JOIN shopper_financial_reconciliation f USING(order_id)
 ORDER BY o.updated_at DESC,o.order_id LIMIT 200) q),
 'verifiedSettlementAccounts',(SELECT count(*) FROM seller_settlement_reviews WHERE revoked_at IS NULL),
 'eligibleCardSellers',(SELECT count(*) FROM applications a WHERE shopper_card_seller_ready(a.registration_id)));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.staff_shopper_commerce_overview(bytea) FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment;
GRANT EXECUTE ON FUNCTION teyza_registration.staff_shopper_commerce_overview(bytea) TO teyza_staff_app;
COMMIT;
),
 checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(settlement_state<>'settled' OR settlement_id IS NOT NULL)
);
REVOKE ALL ON TABLE teyza_registration.shopper_financial_reconciliation FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app,teyza_seller_bank_api,teyza_seller_bank_reviewer;
-- Only the local root-operated, provider-reading reconciliation process calls this.
-- Never allow an Admin browser or shopper token to claim a refund or settlement.
CREATE FUNCTION teyza_registration.shopper_financial_record(p_order uuid,p_tx text,p_refund text,p_cents integer,p_ids text[],p_settlement text,p_settlement_id text)
RETURNS boolean LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE o commerce_orders%ROWTYPE; p shopper_order_payments%ROWTYPE; f shopper_financial_reconciliation%ROWTYPE;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO o FROM commerce_orders WHERE order_id=p_order FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO p FROM shopper_order_payments WHERE order_id=p_order FOR UPDATE;
 IF NOT FOUND OR p.environment<>'live' OR p.provider_transaction_id IS DISTINCT FROM p_tx OR p.paid_at IS NULL
  OR p.state NOT IN ('paid','refund_review','refunded') OR p.amount_cents<>o.total_cents
  OR p_cents IS NULL OR p_cents<0 OR p_cents>p.amount_cents OR p_ids IS NULL OR cardinality(p_ids)>1000
  OR EXISTS(SELECT 1 FROM unnest(p_ids) x WHERE x IS NULL OR x!~'^[1-9][0-9]{0,19}CREATE OR REPLACE FUNCTION teyza_registration.staff_shopper_commerce_overview(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE actor record;
BEGIN
 SELECT * INTO actor FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR actor.actor_role IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
 'cardReleaseReady',teyza_registration.shopper_card_release_ready(),
 'orders',(SELECT jsonb_build_object('total',count(*),'cash',count(*) FILTER(WHERE payment_method='cash'),
 'card',count(*) FILTER(WHERE payment_method='card'),'completed',count(*) FILTER(WHERE status='completed'),
 'cancelled',count(*) FILTER(WHERE status='cancelled')) FROM commerce_orders),
 'payments',(SELECT jsonb_build_object('paid',count(*) FILTER(WHERE environment='live' AND state='paid'),
 'paidCents',coalesce(sum(amount_cents) FILTER(WHERE environment='live' AND state='paid'),0),
 'pending',count(*) FILTER(WHERE state IN ('initializing','pending')),
 'reviewRequired',count(*) FILTER(WHERE state='review_required'),
 'refundReview',count(*) FILTER(WHERE state='refund_review'),
 'refundReviewCents',coalesce(sum(amount_cents) FILTER(WHERE state='refund_review' AND environment='live'),0),
 'refunded',count(*) FILTER(WHERE state='refunded')) FROM shopper_order_payments),
 'bankReviewQueue',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM (
 SELECT b.request_id,b.registration_id,a.record#>>'{business,name}' AS business,b.bank_code,b.bank_last4,
 b.state,b.created_at,b.expires_at,commerce_selling_active(b.registration_id) AS selling_active
 FROM seller_bank_intake b JOIN applications a USING(registration_id)
 WHERE b.state='pending_review' AND b.expires_at>clock_timestamp()
 ORDER BY b.created_at,b.request_id LIMIT 200) q),
 'recentCardPayments',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM (
 SELECT p.order_id,p.reference,o.registration_id,a.record#>>'{business,name}' AS business,
 p.amount_cents,p.environment,p.state,o.status AS order_status,p.paid_at,p.updated_at
 FROM shopper_order_payments p JOIN commerce_orders o USING(order_id)
 JOIN applications a USING(registration_id)
 ORDER BY p.updated_at DESC,p.order_id LIMIT 200) q),
 'reconciliation',(SELECT jsonb_build_object(
 'providerSettled',count(*) FILTER(WHERE settlement_state='settled'),
 'refundPending',count(*) FILTER(WHERE refund_state IN ('pending','processing')),
 'refundNeedsAttention',count(*) FILTER(WHERE refund_state IN ('needs_attention','failed','review_required','partial')),
 'fullyRefunded',count(*) FILTER(WHERE refund_state='processed'),
 'lastCheckedAt',max(checked_at)) FROM shopper_financial_reconciliation),
 'recentOrders',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM (
 SELECT o.order_id,o.registration_id,a.record#>>'{business,name}' AS business,o.mode,o.status AS order_status,
 o.payment_method,o.total_cents,o.delivery_fee_cents,p.reference,p.state AS payment_state,
 coalesce(f.refund_state,CASE WHEN p.state='refund_review' THEN 'awaiting_action' ELSE 'not_checked' END) AS refund_state,
 coalesce(f.settlement_state,'not_checked') AS settlement_state,f.refunded_cents,f.settlement_id,f.checked_at,o.updated_at
 FROM commerce_orders o JOIN applications a USING(registration_id)
 LEFT JOIN shopper_order_payments p USING(order_id)
 LEFT JOIN shopper_financial_reconciliation f USING(order_id)
 ORDER BY o.updated_at DESC,o.order_id LIMIT 200) q),
 'verifiedSettlementAccounts',(SELECT count(*) FROM seller_settlement_reviews WHERE revoked_at IS NULL),
 'eligibleCardSellers',(SELECT count(*) FROM applications a WHERE shopper_card_seller_ready(a.registration_id)));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.staff_shopper_commerce_overview(bytea) FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment;
GRANT EXECUTE ON FUNCTION teyza_registration.staff_shopper_commerce_overview(bytea) TO teyza_staff_app;
COMMIT;
)
  OR cardinality(p_ids)<>(SELECT count(DISTINCT x) FROM unnest(p_ids) x)
  OR p_refund NOT IN ('none','pending','processing','needs_attention','failed','partial','processed','review_required')
  OR (p_refund='processed' AND (p_cents<>p.amount_cents OR cardinality(p_ids)=0))
  OR (p_refund='partial' AND (p_cents<=0 OR p_cents>=p.amount_cents))
  OR p_settlement NOT IN ('not_found','pending','failed','settled','review_required')
  OR (p_settlement='settled' AND p_settlement_id IS NULL)
  THEN RETURN false; END IF;
 SELECT * INTO f FROM shopper_financial_reconciliation WHERE order_id=p_order FOR UPDATE;
 IF FOUND THEN
  -- Never erase previously verified financial evidence on a missing or stale response.
  IF p_cents<f.refunded_cents OR (f.refund_state='processed' AND p_refund<>'processed')
    OR (f.settlement_state='settled' AND (p_settlement<>'settled' OR p_settlement_id IS DISTINCT FROM f.settlement_id))
  THEN RETURN false; END IF;
 END IF;
 INSERT INTO shopper_financial_reconciliation(order_id,refund_state,refunded_cents,refund_ids,settlement_state,settlement_id)
 VALUES(p_order,p_refund,p_cents,p_ids,p_settlement,p_settlement_id)
 ON CONFLICT(order_id) DO UPDATE SET refund_state=excluded.refund_state,refunded_cents=excluded.refunded_cents,
 refund_ids=excluded.refund_ids,settlement_state=excluded.settlement_state,settlement_id=excluded.settlement_id,checked_at=clock_timestamp();
 IF p_refund='processed' THEN
  UPDATE shopper_order_payments SET state='refunded',updated_at=clock_timestamp() WHERE order_id=p_order AND state<>'refunded';
 ELSIF p_refund<>'none' AND p.state='paid' AND o.status NOT IN ('completed','cancelled') THEN
  -- An externally initiated refund must stop fulfilment until reviewed.
  UPDATE shopper_order_payments SET state='refund_review',updated_at=clock_timestamp() WHERE order_id=p_order;
 END IF;
 RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.shopper_financial_record(uuid,text,text,integer,text[],text,text) FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app,teyza_seller_bank_api,teyza_seller_bank_reviewer;
CREATE OR REPLACE FUNCTION teyza_registration.staff_shopper_commerce_overview(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE actor record;
BEGIN
 SELECT * INTO actor FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR actor.actor_role IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object(
 'cardReleaseReady',teyza_registration.shopper_card_release_ready(),
 'orders',(SELECT jsonb_build_object('total',count(*),'cash',count(*) FILTER(WHERE payment_method='cash'),
 'card',count(*) FILTER(WHERE payment_method='card'),'completed',count(*) FILTER(WHERE status='completed'),
 'cancelled',count(*) FILTER(WHERE status='cancelled')) FROM commerce_orders),
 'payments',(SELECT jsonb_build_object('paid',count(*) FILTER(WHERE environment='live' AND state='paid'),
 'paidCents',coalesce(sum(amount_cents) FILTER(WHERE environment='live' AND state='paid'),0),
 'pending',count(*) FILTER(WHERE state IN ('initializing','pending')),
 'reviewRequired',count(*) FILTER(WHERE state='review_required'),
 'refundReview',count(*) FILTER(WHERE state='refund_review'),
 'refundReviewCents',coalesce(sum(amount_cents) FILTER(WHERE state='refund_review' AND environment='live'),0),
 'refunded',count(*) FILTER(WHERE state='refunded')) FROM shopper_order_payments),
 'bankReviewQueue',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM (
 SELECT b.request_id,b.registration_id,a.record#>>'{business,name}' AS business,b.bank_code,b.bank_last4,
 b.state,b.created_at,b.expires_at,commerce_selling_active(b.registration_id) AS selling_active
 FROM seller_bank_intake b JOIN applications a USING(registration_id)
 WHERE b.state='pending_review' AND b.expires_at>clock_timestamp()
 ORDER BY b.created_at,b.request_id LIMIT 200) q),
 'recentCardPayments',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM (
 SELECT p.order_id,p.reference,o.registration_id,a.record#>>'{business,name}' AS business,
 p.amount_cents,p.environment,p.state,o.status AS order_status,p.paid_at,p.updated_at
 FROM shopper_order_payments p JOIN commerce_orders o USING(order_id)
 JOIN applications a USING(registration_id)
 ORDER BY p.updated_at DESC,p.order_id LIMIT 200) q),
 'reconciliation',(SELECT jsonb_build_object(
 'providerSettled',count(*) FILTER(WHERE settlement_state='settled'),
 'refundPending',count(*) FILTER(WHERE refund_state IN ('pending','processing')),
 'refundNeedsAttention',count(*) FILTER(WHERE refund_state IN ('needs_attention','failed','review_required','partial')),
 'fullyRefunded',count(*) FILTER(WHERE refund_state='processed'),
 'lastCheckedAt',max(checked_at)) FROM shopper_financial_reconciliation),
 'recentOrders',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM (
 SELECT o.order_id,o.registration_id,a.record#>>'{business,name}' AS business,o.mode,o.status AS order_status,
 o.payment_method,o.total_cents,o.delivery_fee_cents,p.reference,p.state AS payment_state,
 coalesce(f.refund_state,CASE WHEN p.state='refund_review' THEN 'awaiting_action' ELSE 'not_checked' END) AS refund_state,
 coalesce(f.settlement_state,'not_checked') AS settlement_state,f.refunded_cents,f.settlement_id,f.checked_at,o.updated_at
 FROM commerce_orders o JOIN applications a USING(registration_id)
 LEFT JOIN shopper_order_payments p USING(order_id)
 LEFT JOIN shopper_financial_reconciliation f USING(order_id)
 ORDER BY o.updated_at DESC,o.order_id LIMIT 200) q),
 'verifiedSettlementAccounts',(SELECT count(*) FROM seller_settlement_reviews WHERE revoked_at IS NULL),
 'eligibleCardSellers',(SELECT count(*) FROM applications a WHERE shopper_card_seller_ready(a.registration_id)));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.staff_shopper_commerce_overview(bytea) FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment;
GRANT EXECUTE ON FUNCTION teyza_registration.staff_shopper_commerce_overview(bytea) TO teyza_staff_app;
COMMIT;
