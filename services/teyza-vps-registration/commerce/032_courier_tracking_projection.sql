-- Add carrier-only public-safe tracking fields to the existing authenticated order projection.
-- Does not expose waybill URLs, provider credentials, parcel contacts or internal IDs.
-- No national activation, payment writes, carrier requests or changes to local projection.
BEGIN;
SET LOCAL lock_timeout='8s';
DO $guard$ BEGIN
 IF (SELECT prosrc FROM pg_proc WHERE oid='teyza_registration.commerce_order_projection(teyza_registration.commerce_orders)'::regprocedure) IS DISTINCT FROM $prior$
 SELECT jsonb_build_object('id',o.order_id,'shopId',o.registration_id,'ownerUid',o.registration_id,
  'shopName',a.record#>>'{business,name}','shopperName','Customer','mode',o.mode,'address',o.address,'phone',o.phone,
  'items',o.items,'subtotalCents',o.subtotal_cents,'deliveryFeeCents',o.delivery_fee_cents,'totalCents',o.total_cents,
  'currency','ZAR','paymentMethod',CASE o.payment_method WHEN 'card' THEN 'card_online' ELSE 'cash' END,
  'paymentStatus',CASE WHEN o.payment_method='cash' THEN 'arrange_with_shop'
    WHEN p.state IN ('initializing','pending') THEN 'checkout_pending'
    ELSE coalesce(p.state,'awaiting_payment') END,
  'paymentReference',p.reference,'paymentCheckoutReady',coalesce(p.checkout_url IS NOT NULL AND p.state IN ('pending','payment_failed'),false),
  'orderType','retail','status',o.status,
  'createdAt',floor(extract(epoch from o.created_at)*1000)::bigint,'updatedAt',floor(extract(epoch from o.updated_at)*1000)::bigint)
 FROM teyza_registration.applications a LEFT JOIN teyza_registration.shopper_order_payments p ON p.order_id=o.order_id WHERE a.registration_id=o.registration_id
$prior$
 THEN RAISE EXCEPTION 'Installed order projection differs from reviewed source'; END IF;
 IF teyza_registration.courier_release_ready() THEN RAISE EXCEPTION 'National release must remain paused until runtime integration'; END IF;
END $guard$;
CREATE OR REPLACE FUNCTION teyza_registration.commerce_order_projection(o teyza_registration.commerce_orders)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT jsonb_build_object('id',o.order_id,'shopId',o.registration_id,'ownerUid',o.registration_id,
  'shopName',a.record#>>'{business,name}','shopperName','Customer','mode',o.mode,'address',o.address,'phone',o.phone,
  'items',o.items,'subtotalCents',o.subtotal_cents,'deliveryFeeCents',o.delivery_fee_cents,'totalCents',o.total_cents,
  'currency','ZAR','paymentMethod',CASE o.payment_method WHEN 'card' THEN 'card_online' ELSE 'cash' END,
  'paymentStatus',CASE WHEN o.payment_method='cash' THEN 'arrange_with_shop'
    WHEN p.state IN ('initializing','pending') THEN 'checkout_pending'
    ELSE coalesce(p.state,'awaiting_payment') END,
  'paymentReference',p.reference,'paymentCheckoutReady',coalesce(p.checkout_url IS NOT NULL AND p.state IN ('pending','payment_failed'),false),
  'orderType','retail','status',o.status,
  'createdAt',floor(extract(epoch from o.created_at)*1000)::bigint,'updatedAt',floor(extract(epoch from o.updated_at)*1000)::bigint)
 || CASE WHEN o.mode='courier' THEN jsonb_build_object('courier',jsonb_build_object(
 'provider','courier_guy','serviceCode',q.service_code,'trackingReference',s.tracking_reference,
 'shipmentStatus',coalesce(s.state,'awaiting_booking'),
 'lastCarrierUpdate',CASE WHEN s.provider_shipment_id IS NOT NULL THEN floor(extract(epoch from s.updated_at)*1000)::bigint END,
 'events',coalesce((SELECT jsonb_agg(jsonb_build_object('status',e.status,'occurredAt',floor(extract(epoch from e.occurred_at)*1000)::bigint) ORDER BY e.occurred_at DESC)
 FROM (SELECT status,occurred_at FROM teyza_registration.courier_shipment_events WHERE order_id=o.order_id ORDER BY occurred_at DESC LIMIT 30) e),'[]'::jsonb)
 )) ELSE '{}'::jsonb END
 FROM teyza_registration.applications a
 LEFT JOIN teyza_registration.shopper_order_payments p ON p.order_id=o.order_id
 LEFT JOIN teyza_registration.courier_quotes q ON q.order_id=o.order_id
 LEFT JOIN teyza_registration.courier_shipments s ON s.order_id=o.order_id
 WHERE a.registration_id=o.registration_id
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.commerce_order_projection(teyza_registration.commerce_orders) FROM PUBLIC;
COMMIT;
