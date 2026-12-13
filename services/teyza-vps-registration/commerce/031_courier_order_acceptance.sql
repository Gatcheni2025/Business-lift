-- National order admission, separate from the existing local checkout.
-- Requires 029/030, keeps national release disabled and exposes no new grants.
-- This migration is staged for database validation before deployment.
BEGIN;
SET LOCAL lock_timeout='8s';
CREATE TABLE teyza_registration.courier_release(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 accepted_at timestamptz,
 CHECK(NOT enabled OR accepted_at IS NOT NULL)
);
REVOKE ALL ON teyza_registration.courier_release FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app;
CREATE FUNCTION teyza_registration.courier_release_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT teyza_registration.shopper_card_release_ready() AND EXISTS(SELECT 1 FROM teyza_registration.courier_release WHERE singleton AND enabled)
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.courier_release_ready() FROM PUBLIC;
-- The original CHECKs have three independent purposes. Replace exactly those
-- three definitions, not the constraints on reservation, totals or identity.
DO $constraints$
DECLARE mode_name text;fee_name text;addr_name text;n integer;
BEGIN
 SELECT count(*),min(conname) INTO n,mode_name FROM pg_constraint
 WHERE conrelid='teyza_registration.commerce_orders'::regclass AND contype='c'
 AND pg_get_constraintdef(oid) LIKE '%mode = ANY%' AND pg_get_constraintdef(oid) LIKE '%collection%' AND pg_get_constraintdef(oid) LIKE '%delivery%';
 IF n<>1 THEN RAISE EXCEPTION 'Unexpected order mode constraint'; END IF;
 SELECT count(*),min(conname) INTO n,fee_name FROM pg_constraint
 WHERE conrelid='teyza_registration.commerce_orders'::regclass AND contype='c'
 AND pg_get_constraintdef(oid) LIKE '%delivery_fee_cents =%CASE%' AND pg_get_constraintdef(oid) LIKE '%3700%';
 IF n<>1 THEN RAISE EXCEPTION 'Unexpected fixed delivery fee constraint'; END IF;
 SELECT count(*),min(conname) INTO n,addr_name FROM pg_constraint
 WHERE conrelid='teyza_registration.commerce_orders'::regclass AND contype='c'
 AND pg_get_constraintdef(oid) LIKE '%delivery_lat IS NULL%' AND pg_get_constraintdef(oid) LIKE '%delivery_lon IS NOT NULL%' AND pg_get_constraintdef(oid) LIKE '%collection%';
 IF n<>1 OR mode_name=addr_name OR fee_name=addr_name THEN RAISE EXCEPTION 'Unexpected delivery address constraint'; END IF;
 EXECUTE format('ALTER TABLE teyza_registration.commerce_orders DROP CONSTRAINT %I,DROP CONSTRAINT %I,DROP CONSTRAINT %I',mode_name,fee_name,addr_name);
END $constraints$;
ALTER TABLE teyza_registration.commerce_orders
 ADD CONSTRAINT commerce_order_mode_v3 CHECK(mode IN ('collection','delivery','courier')),
 ADD CONSTRAINT commerce_order_fee_v3 CHECK(
 (mode='collection' AND delivery_fee_cents=0) OR (mode='delivery' AND delivery_fee_cents=3700)
 OR (mode='courier' AND delivery_fee_cents>0 AND payment_method='card' AND total_cents>=10000)),
 ADD CONSTRAINT commerce_order_address_v3 CHECK(
 (mode='collection' AND address='' AND delivery_lat IS NULL AND delivery_lon IS NULL) OR
 (mode='delivery' AND length(btrim(address))>=8 AND delivery_lat IS NOT NULL AND delivery_lon IS NOT NULL AND delivery_lat BETWEEN -35 AND -22 AND delivery_lon BETWEEN 16 AND 34) OR
 (mode='courier' AND length(btrim(address))>=8 AND delivery_lat IS NULL AND delivery_lon IS NULL));
-- Durable link between seller packing confirmation and authenticated quote.
-- Only the private future carrier service may write confirmation after
-- independently authenticating the seller; no app grants are added here.
CREATE TABLE teyza_registration.courier_packing_confirmation(
 quote_id uuid PRIMARY KEY REFERENCES teyza_registration.courier_quotes(quote_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id),
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 fulfilment_fingerprint text NOT NULL CHECK(fulfilment_fingerprint~'^[a-f0-9]{64}$')
);
REVOKE ALL ON teyza_registration.courier_packing_confirmation FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app;
-- Existing local payment claim must never initialize a national transaction
-- with its zero-commission calculation instead of the exact delivery split.
CREATE FUNCTION teyza_registration.courier_payment_insert_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE o teyza_registration.commerce_orders%ROWTYPE;q teyza_registration.courier_quotes%ROWTYPE;
BEGIN
 SELECT * INTO o FROM teyza_registration.commerce_orders WHERE order_id=NEW.order_id FOR UPDATE;
 IF o.mode<>'courier' THEN RETURN NEW; END IF;
 SELECT * INTO q FROM teyza_registration.courier_quotes WHERE order_id=o.order_id FOR SHARE;
 IF NOT teyza_registration.courier_release_ready() OR q.quote_id IS NULL OR q.accepted_at IS NULL
 OR q.expires_at<=clock_timestamp() OR q.carrier<>'courier_guy'
 OR NEW.environment<>'live' OR NEW.amount_cents<>q.total_cents OR NEW.amount_cents<>o.total_cents
 OR NEW.platform_cents<>q.delivery_fee_cents OR NEW.fee_bearer<>'subaccount'
 THEN RAISE EXCEPTION 'National payment must use current approved carrier allocation' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER courier_payment_insert_guard BEFORE INSERT ON teyza_registration.shopper_order_payments
 FOR EACH ROW EXECUTE FUNCTION teyza_registration.courier_payment_insert_guard();
REVOKE ALL ON FUNCTION teyza_registration.courier_payment_insert_guard() FROM PUBLIC;
-- Legacy seller controls cannot mark national orders dispatched/delivered
-- without the independent shipment ledger. Do not cancel in-flight bookings
-- via a generic seller action; reconcile with the carrier first.
CREATE FUNCTION teyza_registration.courier_order_state_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE state_now text;
BEGIN
 IF OLD.mode<>'courier' THEN
  IF NEW.mode='courier' THEN RAISE EXCEPTION 'Order mode immutable for national delivery' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF ROW(NEW.mode,NEW.registration_id,NEW.shopper_uid,NEW.quote_id,NEW.items,NEW.subtotal_cents,NEW.delivery_fee_cents,NEW.total_cents,NEW.address,NEW.phone)
 IS DISTINCT FROM ROW(OLD.mode,OLD.registration_id,OLD.shopper_uid,OLD.quote_id,OLD.items,OLD.subtotal_cents,OLD.delivery_fee_cents,OLD.total_cents,OLD.address,OLD.phone)
 THEN RAISE EXCEPTION 'Accepted national order immutable' USING ERRCODE='23514'; END IF;
 IF NEW.status IS DISTINCT FROM OLD.status THEN
  SELECT state INTO state_now FROM teyza_registration.courier_shipments WHERE order_id=OLD.order_id;
  IF (NEW.status='out_for_delivery' AND coalesce(state_now,'') NOT IN ('in_transit','delivered'))
  OR (NEW.status='completed' AND coalesce(state_now,'')<>'delivered')
  OR (NEW.status='cancelled' AND coalesce(state_now,'') NOT IN ('','awaiting_booking','cancelled'))
  THEN RAISE EXCEPTION 'Carrier confirmation required for order transition' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER courier_order_state_guard BEFORE UPDATE ON teyza_registration.commerce_orders
 FOR EACH ROW EXECUTE FUNCTION teyza_registration.courier_order_state_guard();
REVOKE ALL ON FUNCTION teyza_registration.courier_order_state_guard() FROM PUBLIC;
-- Atomic quote acceptance + stock reservation. An authenticated seller must
-- have confirmed packed dimensions and the shopper must accept a fresh quote.
-- The only current executor is postgres; do not expose it to legacy clients.
CREATE FUNCTION teyza_registration.courier_order_accept(p_uid text,p_quote uuid,p_request text,p_id uuid,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE q teyza_registration.courier_quotes%ROWTYPE;d teyza_registration.courier_quote_details%ROWTYPE;
 o teyza_registration.commerce_orders%ROWTYPE;h text;address_text text;owner uuid;
 item jsonb; prod teyza_registration.commerce_products%ROWTYPE; subtotal bigint:=0;
BEGIN
 IF p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 OR p_quote IS NULL OR p_id IS NULL
 OR coalesce(p_request,'')!~'^[A-Za-z0-9_-]{1,100}$' OR coalesce(p_phone,'')!~'^[+0-9 ()-]{9,25}$'
 OR length(regexp_replace(p_phone,'[^0-9]','','g'))<9 THEN RETURN jsonb_build_object('status',400); END IF;
 h:=encode(sha256(convert_to(jsonb_build_array('courier-v1',p_uid,p_quote,p_phone)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-order-request:'||p_uid||':'||p_request,0));
 SELECT * INTO o FROM teyza_registration.commerce_orders WHERE shopper_uid=p_uid AND request_id=p_request;
 IF FOUND THEN
  IF o.mode<>'courier' OR o.request_hash<>h THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_order_projection(o));
 END IF;
 IF NOT teyza_registration.courier_release_ready() THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO q FROM teyza_registration.courier_quotes WHERE quote_id=p_quote FOR UPDATE;
 IF NOT FOUND OR q.shopper_uid<>p_uid OR q.carrier<>'courier_guy' OR q.order_id IS NOT NULL OR q.expires_at<=clock_timestamp()
 OR NOT teyza_registration.shopper_card_seller_ready(q.registration_id) THEN RETURN jsonb_build_object('status',409); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-catalogue:'||q.registration_id,0));
 SELECT * INTO d FROM teyza_registration.courier_quote_details WHERE quote_id=q.quote_id;
 IF NOT FOUND OR q.fulfilment_fingerprint<>encode(sha256(convert_to(jsonb_build_object('items',d.items,'fulfilment',d.fulfilment)::text,'UTF8')),'hex')
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT owner_id INTO owner FROM teyza_registration.applications WHERE registration_id=q.registration_id AND status='approved' FOR SHARE;
 IF owner IS NULL OR NOT EXISTS(SELECT 1 FROM teyza_registration.courier_packing_confirmation c
 WHERE c.quote_id=q.quote_id AND c.owner_id=owner AND c.fulfilment_fingerprint=q.fulfilment_fingerprint)
 THEN RETURN jsonb_build_object('status',409); END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(d.items) LOOP
  SELECT * INTO prod FROM teyza_registration.commerce_products WHERE product_id=(item->>'id')::uuid AND registration_id=q.registration_id
  AND published AND stock>=(item->>'quantity')::integer AND price_cents=(item->>'priceCents')::integer FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
  subtotal:=subtotal+prod.price_cents::bigint*(item->>'quantity')::integer;
 END LOOP;
 IF subtotal<>q.subtotal_cents OR q.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('status',409); END IF;
 address_text:=concat_ws(', ',d.fulfilment#>>'{delivery_address,street_address}',d.fulfilment#>>'{delivery_address,local_area}',
 d.fulfilment#>>'{delivery_address,city}',d.fulfilment#>>'{delivery_address,zone}',d.fulfilment#>>'{delivery_address,code}');
 IF length(address_text) NOT BETWEEN 8 AND 300 OR address_text~'[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
 INSERT INTO teyza_registration.commerce_orders(order_id,registration_id,shopper_uid,request_id,request_hash,quote_id,mode,address,phone,items,subtotal_cents,delivery_fee_cents,total_cents,status,reserved,payment_method)
 VALUES(p_id,q.registration_id,p_uid,p_request,h,encode(sha256(convert_to('courier-v1:'||q.quote_id::text,'UTF8')),'hex'),'courier',address_text,p_phone,d.items,
 q.subtotal_cents,q.delivery_fee_cents,q.total_cents,'confirmed',true,'card') RETURNING * INTO o;
 UPDATE teyza_registration.courier_quotes SET order_id=p_id,accepted_at=clock_timestamp() WHERE quote_id=q.quote_id;
 UPDATE teyza_registration.commerce_products p SET stock=p.stock-(i.value->>'quantity')::integer,revision=p.revision+1,updated_at=clock_timestamp()
 FROM jsonb_array_elements(d.items) i(value) WHERE p.registration_id=q.registration_id AND p.product_id=(i.value->>'id')::uuid;
 INSERT INTO teyza_registration.commerce_order_events(order_id,status,actor_kind,actor_uid)
 VALUES(p_id,'requested','shopper',p_uid),(p_id,'confirmed','seller',owner::text);
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_order_projection(o));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.courier_order_accept(text,uuid,text,uuid,text) FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app;
-- Separate private payment claim: do not modify the existing local card
-- checkout function. The national payment runtime must call this function
-- after revalidating the seller's current Paystack destination.
CREATE FUNCTION teyza_registration.courier_card_claim(p_uid text,p_email text,p_id uuid,p_reference text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE o teyza_registration.commerce_orders%ROWTYPE;p teyza_registration.shopper_order_payments%ROWTYPE;
 q teyza_registration.courier_quotes%ROWTYPE;s teyza_registration.seller_settlement_reviews%ROWTYPE;
 t teyza_registration.shopper_card_terms%ROWTYPE;
BEGIN
 IF p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 OR p_id IS NULL OR p_email IS NULL
 OR p_email!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' OR length(p_email)>254
 OR coalesce(p_reference,'')!~'^TZO-[a-f0-9]{32}$' THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO o FROM teyza_registration.commerce_orders WHERE order_id=p_id FOR UPDATE;
 IF NOT FOUND OR o.shopper_uid<>p_uid OR o.mode<>'courier' OR o.payment_method<>'card' THEN RETURN jsonb_build_object('status',404); END IF;
 IF o.status<>'confirmed' OR NOT o.reserved OR NOT teyza_registration.courier_release_ready()
 OR NOT teyza_registration.shopper_card_seller_ready(o.registration_id) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO q FROM teyza_registration.courier_quotes WHERE order_id=o.order_id FOR SHARE;
 IF NOT FOUND OR q.carrier<>'courier_guy' OR q.accepted_at IS NULL OR q.total_cents<>o.total_cents OR q.delivery_fee_cents<>o.delivery_fee_cents
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO p FROM teyza_registration.shopper_order_payments WHERE order_id=p_id;
 IF FOUND THEN
  IF p.environment<>'live' OR lower(p.shopper_email)<>lower(p_email) OR p.platform_cents<>q.delivery_fee_cents
  OR p.fee_bearer<>'subaccount' THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.shopper_card_payment_projection(p,o,false)||
   jsonb_build_object('nationalDelivery',true,'deliveryFeeCents',q.delivery_fee_cents,'subtotalCents',q.subtotal_cents));
 END IF;
 IF q.expires_at<=clock_timestamp() OR NOT teyza_registration.shopper_card_minimum_met(o.total_cents::bigint)
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO s FROM teyza_registration.seller_settlement_reviews WHERE registration_id=o.registration_id FOR SHARE;
 SELECT * INTO t FROM teyza_registration.shopper_card_terms WHERE registration_id=o.registration_id FOR SHARE;
 IF s.registration_id IS NULL OR t.registration_id IS NULL OR s.revoked_at IS NOT NULL OR t.revoked_at IS NOT NULL
 OR t.commission_bps<>0 OR s.commission_bps<>0 OR t.fee_bearer<>'subaccount' THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.shopper_order_payments(order_id,reference,environment,shopper_email,amount_cents,subaccount,subaccount_id,settlement_fingerprint,platform_cents,fee_bearer)
 VALUES(o.order_id,p_reference,'live',lower(p_email),o.total_cents,s.provider_subaccount,s.provider_id,s.provider_fingerprint,q.delivery_fee_cents,'subaccount') RETURNING * INTO p;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.shopper_card_payment_projection(p,o,true)||
   jsonb_build_object('nationalDelivery',true,'deliveryFeeCents',q.delivery_fee_cents,'subtotalCents',q.subtotal_cents));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.courier_card_claim(text,text,uuid,text) FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app;
DO $verify$ BEGIN
 IF teyza_registration.courier_release_ready() OR
 has_function_privilege('teyza_commerce_api','teyza_registration.courier_order_accept(text,uuid,text,uuid,text)','EXECUTE')
 OR has_function_privilege('teyza_commerce_payment','teyza_registration.courier_order_accept(text,uuid,text,uuid,text)','EXECUTE')
 OR has_function_privilege('teyza_staff_app','teyza_registration.courier_order_accept(text,uuid,text,uuid,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected national checkout admission'; END IF;
END $verify$;
COMMIT;
