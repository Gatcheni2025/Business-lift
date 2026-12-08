-- Order storage and approved paid advertising publication.
-- Cash-only order candidate; online customer settlement remains locked.
BEGIN;
CREATE TABLE teyza_registration.commerce_orders(
 order_id uuid PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 shopper_uid text NOT NULL CHECK(length(shopper_uid) BETWEEN 1 AND 128),
 request_id text NOT NULL CHECK(request_id ~ '^[A-Za-z0-9_-]{1,100}$'),
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 quote_id text NOT NULL CHECK(quote_id ~ '^[a-f0-9]{64}$'),
 mode text NOT NULL CHECK(mode IN ('collection','delivery')),
 address text NOT NULL CHECK(length(address)<=300),
 phone text NOT NULL CHECK(length(phone) BETWEEN 9 AND 25),
 delivery_lat double precision,
 delivery_lon double precision,
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 40),
 subtotal_cents integer NOT NULL CHECK(subtotal_cents BETWEEN 1 AND 5000000),
 delivery_fee_cents integer NOT NULL CHECK(delivery_fee_cents=CASE mode WHEN 'delivery' THEN 3700 ELSE 0 END),
 total_cents integer NOT NULL CHECK(total_cents=subtotal_cents+delivery_fee_cents AND total_cents<=5000000),
 status text NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','confirmed','preparing','ready','out_for_delivery','completed','cancelled')),
 reserved boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(shopper_uid,request_id),
 CHECK((mode='collection' AND address='' AND delivery_lat IS NULL AND delivery_lon IS NULL) OR
  (mode='delivery' AND length(btrim(address))>=8 AND delivery_lat IS NOT NULL AND delivery_lon IS NOT NULL AND delivery_lat BETWEEN -35 AND -22 AND delivery_lon BETWEEN 16 AND 34)),
 CHECK(reserved=(status IN ('confirmed','preparing','ready','out_for_delivery')))
);
CREATE INDEX commerce_orders_owner ON teyza_registration.commerce_orders(registration_id,created_at DESC);
CREATE INDEX commerce_orders_shopper ON teyza_registration.commerce_orders(shopper_uid,created_at DESC);
CREATE TABLE teyza_registration.commerce_order_events(
 order_id uuid NOT NULL REFERENCES teyza_registration.commerce_orders(order_id) ON DELETE RESTRICT,
 status text NOT NULL CHECK(status IN ('requested','confirmed','preparing','ready','out_for_delivery','completed','cancelled')),
 actor_kind text NOT NULL CHECK(actor_kind IN ('shopper','seller')),
 actor_uid text NOT NULL CHECK(length(actor_uid) BETWEEN 1 AND 128),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(order_id,status)
);
CREATE FUNCTION teyza_registration.commerce_distance_m(a double precision,b double precision,c double precision,d double precision)
RETURNS double precision LANGUAGE sql IMMUTABLE STRICT SET search_path TO pg_catalog,pg_temp AS $fn$
 SELECT 12742000*asin(sqrt(least(1.0,greatest(0.0,power(sin(radians(c-a)/2),2)+cos(radians(a))*cos(radians(c))*power(sin(radians(d-b)/2),2)))))
$fn$;
CREATE FUNCTION teyza_registration.commerce_quote_local(p_uid text,p_reg text,p_mode text,p_items jsonb,p_lat double precision,p_lon double precision)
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
 IF NOT FOUND OR prefs->>'cashAccepted' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status',409); END IF;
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
  'paymentMethod','cash','cashDiscountCents',0,'cardFeeCents',0,'cardPayments',false,
  'commerce',jsonb_build_object('onlineOrdersReady',true,'onlinePaymentsReady',false,'onlinePaymentsEnabled',false,'onlinePaymentsReason','settlement_pending','shopperPaymentEligible',true));
 qid:=encode(sha256(convert_to(jsonb_build_array(p_uid,p_reg,p_lat,p_lon,body)::text,'UTF8')),'hex');
 RETURN jsonb_build_object('status',200,'result',body||jsonb_build_object('quoteId',qid));
END $fn$;
CREATE FUNCTION teyza_registration.commerce_order_projection(o teyza_registration.commerce_orders)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT jsonb_build_object('id',o.order_id,'shopId',o.registration_id,'ownerUid',o.registration_id,
  'shopName',a.record#>>'{business,name}','shopperName','Customer','mode',o.mode,'address',o.address,'phone',o.phone,
  'items',o.items,'subtotalCents',o.subtotal_cents,'deliveryFeeCents',o.delivery_fee_cents,'totalCents',o.total_cents,
  'currency','ZAR','paymentMethod','cash','paymentStatus','arrange_with_shop','orderType','retail','status',o.status,
  'createdAt',floor(extract(epoch from o.created_at)*1000)::bigint,'updatedAt',floor(extract(epoch from o.updated_at)*1000)::bigint)
 FROM teyza_registration.applications a WHERE a.registration_id=o.registration_id
$fn$;
CREATE FUNCTION teyza_registration.commerce_order_request(p_uid text,p_reg text,p_mode text,p_items jsonb,p_lat double precision,p_lon double precision,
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
 h:=encode(sha256(convert_to(jsonb_build_array(p_reg,p_mode,p_items,p_lat,p_lon,p_quote,p_phone,p_address)::text,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-order-request:'||p_uid||':'||p_request,0));
 SELECT * INTO old FROM teyza_registration.commerce_orders WHERE shopper_uid=p_uid AND request_id=p_request;
 IF FOUND THEN
  IF old.request_hash<>h THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_order_projection(old));
 END IF;
 IF p_reg IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-catalogue:'||p_reg,0));
 x:=teyza_registration.commerce_quote_local(p_uid,p_reg,p_mode,p_items,p_lat,p_lon);
 IF x->>'status' IS DISTINCT FROM '200' THEN RETURN x; END IF;
 result:=x->'result';
 IF result->>'quoteId' IS DISTINCT FROM p_quote THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.commerce_orders(order_id,registration_id,shopper_uid,request_id,request_hash,quote_id,mode,address,phone,delivery_lat,delivery_lon,items,subtotal_cents,delivery_fee_cents,total_cents)
 VALUES(p_id,p_reg,p_uid,p_request,h,p_quote,p_mode,p_address,p_phone,p_lat,p_lon,result->'items',(result->>'subtotalCents')::int,(result->>'deliveryFeeCents')::int,(result->>'totalCents')::int)
 RETURNING * INTO created;
 INSERT INTO teyza_registration.commerce_order_events(order_id,status,actor_kind,actor_uid) VALUES(p_id,'requested','shopper',p_uid);
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_order_projection(created));
END $fn$;
CREATE FUNCTION teyza_registration.commerce_order_list(p_uid text,p_provider text,p_subject text,p_email text,p_owner boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE reg text; items jsonb;
BEGIN
 IF p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 OR p_owner IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 IF p_owner THEN reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
  IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 END IF;
 SELECT coalesce(jsonb_agg(teyza_registration.commerce_order_projection(o) ORDER BY o.created_at DESC),'[]'::jsonb) INTO items
 FROM (SELECT * FROM teyza_registration.commerce_orders WHERE CASE WHEN p_owner THEN registration_id=reg ELSE shopper_uid=p_uid END ORDER BY created_at DESC LIMIT 100) o;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('orders',items));
END $fn$;
CREATE FUNCTION teyza_registration.commerce_order_update(p_uid text,p_provider text,p_subject text,p_email text,p_id uuid,p_next text)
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
 IF p_next='confirmed' OR (p_next='cancelled' AND o.reserved) THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('teyza-catalogue:'||o.registration_id,0));
  IF p_next='confirmed' THEN
   SELECT jsonb_agg(jsonb_build_object('id',i.value->>'id','quantity',i.value->'quantity') ORDER BY i.ord) INTO req
    FROM jsonb_array_elements(o.items) WITH ORDINALITY i(value,ord);
   x:=teyza_registration.commerce_quote_local(o.shopper_uid,o.registration_id,o.mode,req,o.delivery_lat,o.delivery_lon);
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
-- Only an independently authorized moderator can publish an already-verified live campaign.
CREATE ROLE teyza_commerce_moderator NOLOGIN NOINHERIT;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_commerce_moderator;
CREATE FUNCTION teyza_registration.commerce_publish_ad(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE now_at timestamptz:=clock_timestamp();
BEGIN
 UPDATE teyza_registration.commerce_advertising_campaigns c SET publication_state='published',starts_at=now_at,ends_at=now_at+make_interval(days=>7*p.blocks)
 FROM teyza_registration.commerce_growth_payments p,teyza_registration.applications a
 WHERE c.payment_id=p_id AND c.payment_id=p.payment_id AND a.registration_id=c.registration_id AND p.registration_id=c.registration_id
 AND c.publication_state='paid_pending_publication' AND p.service='advertise' AND p.state='paid' AND p.environment='live'
 AND teyza_registration.commerce_listing_active(c.registration_id) AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
 AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number';
 RETURN FOUND;
END $fn$;
CREATE FUNCTION teyza_registration.commerce_public_ads(p_lat double precision,p_lon double precision,p_radius integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE ads jsonb;
BEGIN
 IF p_lat IS NULL OR p_lon IS NULL OR p_radius IS NULL OR p_lat NOT BETWEEN -35 AND -22 OR p_lon NOT BETWEEN 16 AND 34 OR p_radius NOT BETWEEN 1000 AND 20000
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO ads FROM (
 SELECT jsonb_build_object('id',c.payment_id,'shopId',c.registration_id,'shopName',a.record#>>'{business,name}',
 'title',c.title,'message',c.message,'sponsored',true,'source','vps_verified','endsAt',floor(extract(epoch from c.ends_at)*1000)::bigint) AS row
 FROM teyza_registration.commerce_advertising_campaigns c
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_registration.applications a ON a.registration_id=c.registration_id
 WHERE c.publication_state='published' AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp()
 AND p.environment='live' AND p.state='paid' AND p.service='advertise' AND p.registration_id=c.registration_id
 AND teyza_registration.commerce_listing_active(c.registration_id) AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
 AND CASE WHEN jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number'
 THEN (a.record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22 AND (a.record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34
  AND teyza_registration.commerce_distance_m(p_lat,p_lon,(a.record#>>'{location,latitude}')::double precision,(a.record#>>'{location,longitude}')::double precision)<=p_radius
 ELSE false END
 ORDER BY c.starts_at DESC,c.payment_id LIMIT 8
 ) selected;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('ads',ads));
END $fn$;
REVOKE ALL ON TABLE teyza_registration.commerce_orders,teyza_registration.commerce_order_events FROM PUBLIC,teyza_commerce_api,teyza_commerce_moderator,teyza_public_evidence,teyza_staff_app;
REVOKE ALL ON FUNCTION teyza_registration.commerce_distance_m(double precision,double precision,double precision,double precision),
 teyza_registration.commerce_quote_local(text,text,text,jsonb,double precision,double precision),
 teyza_registration.commerce_order_projection(teyza_registration.commerce_orders),
 teyza_registration.commerce_order_request(text,text,text,jsonb,double precision,double precision,text,text,text,text,uuid),
 teyza_registration.commerce_order_list(text,text,text,text,boolean),
 teyza_registration.commerce_order_update(text,text,text,text,uuid,text),
 teyza_registration.commerce_publish_ad(uuid),teyza_registration.commerce_public_ads(double precision,double precision,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.commerce_quote_local(text,text,text,jsonb,double precision,double precision),
 teyza_registration.commerce_order_request(text,text,text,jsonb,double precision,double precision,text,text,text,text,uuid),
 teyza_registration.commerce_order_list(text,text,text,text,boolean),
 teyza_registration.commerce_order_update(text,text,text,text,uuid,text),
 teyza_registration.commerce_public_ads(double precision,double precision,integer) TO teyza_commerce_api;
GRANT EXECUTE ON FUNCTION teyza_registration.commerce_publish_ad(uuid) TO teyza_commerce_moderator;
COMMIT;
