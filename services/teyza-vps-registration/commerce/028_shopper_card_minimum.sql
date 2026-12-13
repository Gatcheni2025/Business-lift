-- R100 minimum applies to the total customer online card payment, including delivery.
-- Cash quotes, existing payment references, subscription and advertising payments unchanged.
BEGIN;
SET LOCAL lock_timeout='8s';
DO $check$ BEGIN
 IF current_user <> 'postgres' OR teyza_registration.shopper_card_release_ready() THEN
 RAISE EXCEPTION 'Expected locked shopper card release and postgres installer'; END IF;
 IF (SELECT prosrc FROM pg_proc WHERE oid='teyza_registration.commerce_card_quote(text,text,text,jsonb,double precision,double precision)'::regprocedure) IS DISTINCT FROM $oldquote$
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
END $oldquote$
 OR (SELECT prosrc FROM pg_proc WHERE oid='teyza_registration.shopper_card_claim(text,text,uuid,text,text)'::regprocedure) IS DISTINCT FROM $oldclaim$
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
END $oldclaim$
 THEN RAISE EXCEPTION 'Installed card functions differ from accepted source'; END IF;
END $check$;
CREATE FUNCTION teyza_registration.shopper_card_minimum_met(p_total bigint)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog AS $min$
 SELECT coalesce(p_total>=10000,false)
$min$;
REVOKE ALL ON FUNCTION teyza_registration.shopper_card_minimum_met(bigint) FROM PUBLIC;
CREATE OR REPLACE FUNCTION teyza_registration.commerce_card_quote(p_uid text,p_reg text,p_mode text,p_items jsonb,p_lat double precision,p_lon double precision)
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
 IF NOT teyza_registration.shopper_card_minimum_met(subtotal+fee) THEN RETURN jsonb_build_object('status',409,'reason','online_payment_minimum','minimumCents',10000); END IF;
 IF subtotal+fee>5000000 THEN RETURN jsonb_build_object('status',400); END IF;
 body:=jsonb_build_object('items',rows,'mode',p_mode,'subtotalCents',subtotal,'deliveryFeeCents',fee,'totalCents',subtotal+fee,'currency','ZAR',
  'paymentMethod','card_online','cashDiscountCents',0,'cardFeeCents',0,'cardPayments',true,
  'commerce',jsonb_build_object('onlineOrdersReady',true,'onlinePaymentsReady',true,'onlinePaymentsEnabled',true,'onlinePaymentsReason','','shopperPaymentEligible',true));
 qid:=encode(sha256(convert_to(jsonb_build_array(p_uid,p_reg,p_lat,p_lon,body)::text,'UTF8')),'hex');
 RETURN jsonb_build_object('status',200,'result',body||jsonb_build_object('quoteId',qid));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.shopper_card_claim(p_uid text,p_email text,p_id uuid,p_reference text,p_env text)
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
 IF NOT teyza_registration.shopper_card_minimum_met(o.total_cents::bigint) THEN RETURN jsonb_build_object('status',409,'reason','online_payment_minimum','minimumCents',10000); END IF;
 SELECT * INTO s FROM teyza_registration.seller_settlement_reviews WHERE registration_id=o.registration_id FOR SHARE;
 SELECT * INTO t FROM teyza_registration.shopper_card_terms WHERE registration_id=o.registration_id FOR SHARE;
 IF s.registration_id IS NULL OR t.registration_id IS NULL OR s.revoked_at IS NOT NULL OR t.revoked_at IS NOT NULL
 OR t.commission_bps<>s.commission_bps THEN RETURN jsonb_build_object('status',409); END IF;
 fee:=floor(o.total_cents::numeric*t.commission_bps/10000)::integer;
 INSERT INTO teyza_registration.shopper_order_payments(order_id,reference,environment,shopper_email,amount_cents,subaccount,subaccount_id,settlement_fingerprint,platform_cents,fee_bearer)
 VALUES(o.order_id,p_reference,p_env,lower(p_email),o.total_cents,s.provider_subaccount,s.provider_id,s.provider_fingerprint,fee,t.fee_bearer) RETURNING * INTO p;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.shopper_card_payment_projection(p,o,true));
END $fn$;
DO $verify$ BEGIN
 IF teyza_registration.shopper_card_minimum_met(9999) OR NOT teyza_registration.shopper_card_minimum_met(10000) OR NOT teyza_registration.shopper_card_minimum_met(10001) OR teyza_registration.shopper_card_minimum_met(NULL)
 OR teyza_registration.shopper_card_release_ready()
 OR NOT has_function_privilege('teyza_commerce_api','teyza_registration.commerce_card_quote(text,text,text,jsonb,double precision,double precision)','EXECUTE')
 OR NOT has_function_privilege('teyza_commerce_payment','teyza_registration.shopper_card_claim(text,text,uuid,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Card minimum boundary or permissions failed'; END IF;
END $verify$;
COMMIT;
