-- Staged checkout SQL. Requires 021. Keep disabled until integrated release acceptance.
BEGIN;
SET LOCAL lock_timeout='8s';

-- Explicit global gate. No enabled row is created by this migration.
CREATE TABLE teyza_registration.shopper_card_release(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 accepted_at timestamptz,
 CHECK(NOT enabled OR accepted_at IS NOT NULL)
);
REVOKE ALL ON TABLE teyza_registration.shopper_card_release FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app;
CREATE FUNCTION teyza_registration.shopper_card_release_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT EXISTS(SELECT 1 FROM teyza_registration.shopper_card_release WHERE singleton AND enabled)
$fn$;
CREATE OR REPLACE FUNCTION teyza_registration.shopper_card_seller_ready(p_reg text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT teyza_registration.shopper_card_release_ready() AND EXISTS(
  SELECT 1 FROM teyza_registration.seller_settlement_reviews s
  JOIN teyza_registration.shopper_card_terms t USING(registration_id)
  JOIN teyza_registration.applications a USING(registration_id)
  WHERE s.registration_id=p_reg AND s.owner_id=a.owner_id AND a.status='approved'
   AND s.revoked_at IS NULL AND t.revoked_at IS NULL AND t.commission_bps=s.commission_bps
   AND teyza_registration.commerce_selling_active(p_reg))
$fn$;

CREATE FUNCTION teyza_registration.commerce_card_quote(p_uid text,p_reg text,p_mode text,p_items jsonb,p_lat double precision,p_lon double precision)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE prefs jsonb; rec jsonb; item jsonb; prod teyza_registration.commerce_products%ROWTYPE;
 rows jsonb:='[]'::jsonb; ids uuid[]:=ARRAY[]::uuid[]; pid uuid; qty integer; subtotal bigint:=0; fee integer; body jsonb; qid text;
BEGIN
 IF p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 OR p_mode IS NULL OR p_mode NOT IN ('delivery','collection')
 OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('status',400); END IF;
 IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 40 THEN RETURN jsonb_build_object('status',400); END IF;
 IF NOT teyza_registration.commerce_selling_active(p_reg) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT a.record,o.preferences INTO rec,prefs FROM teyza_registration.applications a
 JOIN teyza_registration.owner_operation_preferences o USING(registration_id)
 WHERE a.registration_id=p_reg AND a.record#>>'{business,locationPublicationConsent}'='true'
  AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
  AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number';
 IF NOT FOUND OR NOT teyza_registration.shopper_card_seller_ready(p_reg) THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_mode='collection' THEN
  IF prefs->>'pickupEnabled' IS DISTINCT FROM 'true' OR p_lat IS NOT NULL OR p_lon IS NOT NULL THEN RETURN jsonb_build_object('status',409); END IF;
  fee:=0;
 ELSE
  IF prefs->>'deliveryEnabled' IS DISTINCT FROM 'true' OR p_lat IS NULL OR p_lon IS NULL OR p_lat NOT BETWEEN -35 AND -22 OR p_lon NOT BETWEEN 16 AND 34
   OR coalesce(prefs->>'deliveryRadiusKm','') !~ '^([1-9][0-9]?|100)$' THEN RETURN jsonb_build_object('status',409); END IF;
  IF (rec#>>'{location,latitude}')::double precision NOT BETWEEN -35 AND -22 OR (rec#>>'{location,longitude}')::double precision NOT BETWEEN 16 AND 34
   OR teyza_registration.commerce_distance_m((rec#>>'{location,latitude}')::double precision,(rec#>>'{location,longitude}')::double precision,p_lat,p_lon)>(prefs->>'deliveryRadiusKm')::int*1000
  THEN RETURN jsonb_build_object('status',409); END IF;
  fee:=3700;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status',400); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(item))<>2 OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string'
   OR coalesce(item->>'id','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
   OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number' OR coalesce(item->>'quantity','') !~ '^[1-9][0-9]?$'
   THEN RETURN jsonb_build_object('status',400); END IF;
  pid:=(item->>'id')::uuid;qty:=(item->>'quantity')::int;
  IF pid=ANY(ids) THEN RETURN jsonb_build_object('status',400); END IF;
  ids:=array_append(ids,pid);
  SELECT * INTO prod FROM teyza_registration.commerce_products WHERE product_id=pid AND registration_id=p_reg AND published AND stock>=qty;
  IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
  subtotal:=subtotal+prod.price_cents::bigint*qty;
  rows:=rows||jsonb_build_array(jsonb_build_object('id',pid,'name',prod.name,'quantity',qty,'priceCents',prod.price_cents));
 END LOOP;
 IF subtotal+fee>5000000 THEN RETURN jsonb_build_object('status',400); END IF;
 body:=jsonb_build_object('items',rows,'mode',p_mode,'subtotalCents',subtotal,'deliveryFeeCents',fee,'totalCents',subtotal+fee,'currency','ZAR',
  'paymentMethod','card_online','cashDiscountCents',0,'cardFeeCents',0,'cardPayments',true,
  'commerce',jsonb_build_object('onlineOrdersReady',true,'onlinePaymentsReady',true,'onlinePaymentsEnabled',true,'onlinePaymentsReason','','shopperPaymentEligible',true));
 qid:=encode(sha256(convert_to(jsonb_build_array(p_uid,p_reg,p_lat,p_lon,body)::text,'UTF8')),'hex');
 RETURN jsonb_build_object('status',200,'result',body||jsonb_build_object('quoteId',qid));
END $fn$;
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
 FROM teyza_registration.applications a LEFT JOIN teyza_registration.shopper_order_payments p ON p.order_id=o.order_id WHERE a.registration_id=o.registration_id
$fn$;
CREATE FUNCTION teyza_registration.commerce_card_order_request(p_uid text,p_reg text,p_mode text,p_items jsonb,p_lat double precision,p_lon double precision,
 p_request text,p_quote text,p_phone text,p_address text,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE x jsonb; result jsonb; h text; old teyza_registration.commerce_orders%ROWTYPE; created teyza_registration.commerce_orders%ROWTYPE;
BEGIN
 IF p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 OR coalesce(p_request,'') !~ '^[A-Za-z0-9_-]{1,100}$'
  OR coalesce(p_quote,'') !~ '^[a-f0-9]{64}$' OR p_id IS NULL OR p_phone IS NULL OR length(p_phone) NOT BETWEEN 9 AND 25
  OR p_phone !~ '^[+0-9 ()-]+$' OR length(regexp_replace(p_phone,'[^0-9]','','g'))<9
  OR p_address IS NULL OR length(p_address)>300 OR p_address~'[[:cntrl:]]' OR p_mode IS NULL OR p_mode NOT IN ('collection','delivery')
  OR (p_mode='collection' AND p_address<>'') OR (p_mode='delivery' AND length(btrim(p_address))<8)
  THEN RETURN jsonb_build_object('status',400); END IF;
 h:=encode(sha256(convert_to(jsonb_build_array('card',p_reg,p_mode,p_items,p_lat,p_lon,p_quote,p_phone,p_address)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-order-request:'||p_uid||':'||p_request,0));
 SELECT * INTO old FROM teyza_registration.commerce_orders WHERE shopper_uid=p_uid AND request_id=p_request;
 IF FOUND THEN
  IF old.payment_method<>'card' OR old.request_hash<>h THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_order_projection(old));
 END IF;
 IF p_reg IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-catalogue:'||p_reg,0));
 x:=teyza_registration.commerce_card_quote(p_uid,p_reg,p_mode,p_items,p_lat,p_lon);
 IF x->>'status' IS DISTINCT FROM '200' THEN RETURN x; END IF;
 result:=x->'result';
 IF result->>'quoteId' IS DISTINCT FROM p_quote THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.commerce_orders(order_id,registration_id,shopper_uid,request_id,request_hash,quote_id,mode,address,phone,delivery_lat,delivery_lon,items,subtotal_cents,delivery_fee_cents,total_cents,payment_method)
 VALUES(p_id,p_reg,p_uid,p_request,h,p_quote,p_mode,p_address,p_phone,p_lat,p_lon,result->'items',(result->>'subtotalCents')::int,(result->>'deliveryFeeCents')::int,(result->>'totalCents')::int,'card')
 RETURNING * INTO created;
 INSERT INTO teyza_registration.commerce_order_events(order_id,status,actor_kind,actor_uid) VALUES(p_id,'requested','shopper',p_uid);
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_order_projection(created));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.commerce_order_update(p_uid text,p_provider text,p_subject text,p_email text,p_id uuid,p_next text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE o teyza_registration.commerce_orders%ROWTYPE; seller boolean; actor text; allowed text[]; req jsonb; x jsonb;
BEGIN
 IF p_id IS NULL OR p_next IS NULL OR p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO o FROM teyza_registration.commerce_orders WHERE order_id=p_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 seller:=coalesce(teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email)=o.registration_id,false);
 IF NOT seller AND NOT(o.shopper_uid=p_uid AND o.status='requested' AND p_next='cancelled') THEN RETURN jsonb_build_object('status',403); END IF;
 actor:=CASE WHEN seller THEN 'seller' ELSE 'shopper' END;
 allowed:=CASE o.status WHEN 'requested' THEN ARRAY['confirmed','cancelled'] WHEN 'confirmed' THEN ARRAY['preparing','cancelled']
  WHEN 'preparing' THEN CASE o.mode WHEN 'delivery' THEN ARRAY['out_for_delivery','cancelled'] ELSE ARRAY['ready','cancelled'] END
  WHEN 'ready' THEN ARRAY['completed','cancelled'] WHEN 'out_for_delivery' THEN ARRAY['completed'] ELSE ARRAY[]::text[] END;
 IF NOT p_next=ANY(allowed) THEN RETURN jsonb_build_object('status',409); END IF;
 IF o.payment_method='card' AND p_next IN ('preparing','ready','out_for_delivery','completed') AND NOT EXISTS(SELECT 1 FROM teyza_registration.shopper_order_payments p WHERE p.order_id=o.order_id AND p.environment='live' AND p.state='paid') THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_next='confirmed' OR (p_next='cancelled' AND o.reserved) THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('teyza-catalogue:'||o.registration_id,0));
  IF p_next='confirmed' THEN
   SELECT jsonb_agg(jsonb_build_object('id',i.value->>'id','quantity',i.value->'quantity') ORDER BY i.ord) INTO req
    FROM jsonb_array_elements(o.items) WITH ORDINALITY i(value,ord);
   x:=CASE WHEN o.payment_method='card' THEN teyza_registration.commerce_card_quote(o.shopper_uid,o.registration_id,o.mode,req,o.delivery_lat,o.delivery_lon) ELSE teyza_registration.commerce_quote_local(o.shopper_uid,o.registration_id,o.mode,req,o.delivery_lat,o.delivery_lon) END;
   IF x->>'status' IS DISTINCT FROM '200' OR x#>>'{result,quoteId}' IS DISTINCT FROM o.quote_id THEN RETURN jsonb_build_object('status',409); END IF;
   UPDATE teyza_registration.commerce_products p SET stock=p.stock-(i.value->>'quantity')::int,revision=p.revision+1,updated_at=clock_timestamp()
    FROM jsonb_array_elements(o.items) i(value) WHERE p.registration_id=o.registration_id AND p.product_id=(i.value->>'id')::uuid;
  ELSE
   IF EXISTS(SELECT 1 FROM jsonb_array_elements(o.items) i(value)
    LEFT JOIN teyza_registration.commerce_products p ON p.product_id=(i.value->>'id')::uuid AND p.registration_id=o.registration_id
    WHERE p.product_id IS NULL OR p.stock+(i.value->>'quantity')::int>1000000) THEN RETURN jsonb_build_object('status',409); END IF;
   UPDATE teyza_registration.commerce_products p SET stock=p.stock+(i.value->>'quantity')::int,revision=p.revision+1,updated_at=clock_timestamp()
    FROM jsonb_array_elements(o.items) i(value) WHERE p.registration_id=o.registration_id AND p.product_id=(i.value->>'id')::uuid;
  END IF;
 END IF;
 UPDATE teyza_registration.commerce_orders SET status=p_next,reserved=p_next IN ('confirmed','preparing','ready','out_for_delivery'),updated_at=clock_timestamp()
 WHERE order_id=p_id RETURNING * INTO o;
 INSERT INTO teyza_registration.commerce_order_events(order_id,status,actor_kind,actor_uid) VALUES(p_id,p_next,actor,p_uid);
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_order_projection(o));
END $fn$;

-- Internal payment projection. Never granted to shopper or merchant callers.
CREATE FUNCTION teyza_registration.shopper_card_payment_projection(p teyza_registration.shopper_order_payments,o teyza_registration.commerce_orders,claimed boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT jsonb_build_object('orderId',o.order_id,'registrationId',o.registration_id,'reference',p.reference,
 'environment',p.environment,'email',p.shopper_email,'amountCents',p.amount_cents,'currency','ZAR',
 'subaccount',p.subaccount,'subaccountId',p.subaccount_id,'settlementFingerprint',p.settlement_fingerprint,
 'platformCents',p.platform_cents,'feeBearer',p.fee_bearer,'state',p.state,'checkoutUrl',p.checkout_url,
 'orderStatus',o.status,'stockReserved',o.reserved,'sellerVerified',teyza_registration.shopper_card_seller_ready(o.registration_id),
 'initializationClaimed',claimed)
$fn$;
CREATE FUNCTION teyza_registration.shopper_card_claim(p_uid text,p_email text,p_id uuid,p_reference text,p_env text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE o teyza_registration.commerce_orders%ROWTYPE;p teyza_registration.shopper_order_payments%ROWTYPE;
 s teyza_registration.seller_settlement_reviews%ROWTYPE;t teyza_registration.shopper_card_terms%ROWTYPE;fee integer;
BEGIN
 IF p_uid IS NULL OR p_email IS NULL OR p_email!~'^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
 OR length(p_email)>254 OR coalesce(p_reference,'')!~'^TZO-[a-f0-9]{32}$' OR p_env IS DISTINCT FROM 'live'
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO o FROM teyza_registration.commerce_orders WHERE order_id=p_id FOR UPDATE;
 IF NOT FOUND OR o.shopper_uid<>p_uid OR o.payment_method<>'card' THEN RETURN jsonb_build_object('status',404); END IF;
 IF o.status<>'confirmed' OR NOT o.reserved OR NOT teyza_registration.shopper_card_seller_ready(o.registration_id)
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO p FROM teyza_registration.shopper_order_payments WHERE order_id=p_id;
 IF FOUND THEN
  IF p.environment<>p_env OR lower(p.shopper_email)<>lower(p_email) THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.shopper_card_payment_projection(p,o,false));
 END IF;
 SELECT * INTO s FROM teyza_registration.seller_settlement_reviews WHERE registration_id=o.registration_id FOR SHARE;
 SELECT * INTO t FROM teyza_registration.shopper_card_terms WHERE registration_id=o.registration_id FOR SHARE;
 IF s.registration_id IS NULL OR t.registration_id IS NULL OR s.revoked_at IS NOT NULL OR t.revoked_at IS NOT NULL
 OR t.commission_bps<>s.commission_bps THEN RETURN jsonb_build_object('status',409); END IF;
 fee:=floor(o.total_cents::numeric*t.commission_bps/10000)::integer;
 INSERT INTO teyza_registration.shopper_order_payments(order_id,reference,environment,shopper_email,amount_cents,subaccount,subaccount_id,settlement_fingerprint,platform_cents,fee_bearer)
 VALUES(o.order_id,p_reference,p_env,lower(p_email),o.total_cents,s.provider_subaccount,s.provider_id,s.provider_fingerprint,fee,t.fee_bearer) RETURNING * INTO p;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.shopper_card_payment_projection(p,o,true));
END $fn$;
-- Read-only lookup. NULL UID is permitted only for the trusted signed webhook/reconciliation worker.
CREATE FUNCTION teyza_registration.shopper_card_read(p_uid text,p_reference text,p_env text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE o teyza_registration.commerce_orders%ROWTYPE;p teyza_registration.shopper_order_payments%ROWTYPE;
BEGIN
 SELECT * INTO p FROM teyza_registration.shopper_order_payments WHERE reference=p_reference AND environment=p_env;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 SELECT * INTO o FROM teyza_registration.commerce_orders WHERE order_id=p.order_id;
 IF p_uid IS NOT NULL AND o.shopper_uid<>p_uid THEN RETURN jsonb_build_object('status',404); END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.shopper_card_payment_projection(p,o,false));
END $fn$;
CREATE FUNCTION teyza_registration.shopper_card_save_checkout(p_reference text,p_env text,p_url text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 IF p_url IS NULL OR length(p_url)>300 OR p_url!~'^https://checkout\.paystack\.com/[A-Za-z0-9/_-]+$' THEN RETURN false; END IF;
 UPDATE teyza_registration.shopper_order_payments SET checkout_url=p_url,state=CASE WHEN state='initializing' THEN 'pending' ELSE state END,updated_at=clock_timestamp()
 WHERE reference=p_reference AND environment=p_env AND state IN ('initializing','pending','payment_failed')
 AND (checkout_url IS NULL OR checkout_url=p_url);
 RETURN FOUND;
END $fn$;
CREATE FUNCTION teyza_registration.shopper_card_record(p_reference text,p_env text,p_state text,p_transaction text,p_amount integer,p_paid timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE o teyza_registration.commerce_orders%ROWTYPE;p teyza_registration.shopper_order_payments%ROWTYPE;oid uuid; next_state text;
BEGIN
 SELECT order_id INTO oid FROM teyza_registration.shopper_order_payments WHERE reference=p_reference AND environment=p_env;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 -- Use the same lock order as order cancellation and creation.
 SELECT * INTO o FROM teyza_registration.commerce_orders WHERE order_id=oid FOR UPDATE;
 SELECT * INTO p FROM teyza_registration.shopper_order_payments WHERE order_id=oid FOR UPDATE;
 IF p_state IN ('paid','test_paid','refund_review') THEN
  IF p_transaction IS NULL OR p_transaction!~'^[1-9][0-9]{0,19}$' OR p_amount IS DISTINCT FROM p.amount_cents
   OR p_paid IS NULL OR p_paid>clock_timestamp()+interval '30 seconds' OR p_paid<p.created_at-interval '5 minutes'
   OR (p_state='paid' AND p_env<>'live') OR (p_state='test_paid' AND p_env<>'test')
  THEN RETURN jsonb_build_object('status',409); END IF;
  IF p.provider_transaction_id IS NOT NULL AND (p.provider_transaction_id<>p_transaction OR p.paid_at<>p_paid)
   THEN RETURN jsonb_build_object('status',409); END IF;
  IF p.state='refunded' OR p.state='refund_review' THEN
   RETURN jsonb_build_object('status',200,'result',teyza_registration.shopper_card_payment_projection(p,o,false)); END IF;
  next_state:=CASE WHEN o.status='cancelled' OR p_state='refund_review' THEN 'refund_review' ELSE p_state END;
  UPDATE teyza_registration.shopper_order_payments SET state=next_state,provider_transaction_id=p_transaction,paid_at=p_paid,updated_at=clock_timestamp()
   WHERE order_id=oid RETURNING * INTO p;
 ELSIF p_state IN ('pending','payment_failed','review_required') THEN
  IF p.provider_transaction_id IS NULL AND p.state IN ('initializing','pending','payment_failed','review_required') THEN
   UPDATE teyza_registration.shopper_order_payments SET state=CASE WHEN p.state='review_required' THEN p.state ELSE p_state END,updated_at=clock_timestamp()
    WHERE order_id=oid RETURNING * INTO p;
  END IF;
 ELSE RETURN jsonb_build_object('status',400); END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.shopper_card_payment_projection(p,o,false));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.shopper_card_release_ready(),
 teyza_registration.commerce_card_quote(text,text,text,jsonb,double precision,double precision),
 teyza_registration.commerce_card_order_request(text,text,text,jsonb,double precision,double precision,text,text,text,text,uuid),
 teyza_registration.shopper_card_payment_projection(teyza_registration.shopper_order_payments,teyza_registration.commerce_orders,boolean),
 teyza_registration.shopper_card_claim(text,text,uuid,text,text),
 teyza_registration.shopper_card_read(text,text,text),
 teyza_registration.shopper_card_save_checkout(text,text,text),
 teyza_registration.shopper_card_record(text,text,text,text,integer,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.shopper_card_release_ready(),
 teyza_registration.commerce_card_quote(text,text,text,jsonb,double precision,double precision),
 teyza_registration.commerce_card_order_request(text,text,text,jsonb,double precision,double precision,text,text,text,text,uuid) TO teyza_commerce_api;
GRANT EXECUTE ON FUNCTION teyza_registration.shopper_card_release_ready(),
 teyza_registration.shopper_card_claim(text,text,uuid,text,text),
 teyza_registration.shopper_card_read(text,text,text),
 teyza_registration.shopper_card_save_checkout(text,text,text),
 teyza_registration.shopper_card_record(text,text,text,text,integer,timestamptz) TO teyza_commerce_payment;

COMMIT;
