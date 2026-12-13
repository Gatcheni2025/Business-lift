-- Administrative commerce visibility. No provider writes, no exposure of bank account details.
BEGIN;
CREATE FUNCTION teyza_registration.staff_shopper_commerce_overview(p_token bytea)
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
 'verifiedSettlementAccounts',(SELECT count(*) FROM seller_settlement_reviews WHERE revoked_at IS NULL),
 'eligibleCardSellers',(SELECT count(*) FROM applications a WHERE shopper_card_seller_ready(a.registration_id)));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.staff_shopper_commerce_overview(bytea) FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment;
GRANT EXECUTE ON FUNCTION teyza_registration.staff_shopper_commerce_overview(bytea) TO teyza_staff_app;
COMMIT;
