-- The Courier Guy only. Private quote admission, not a public route or booking.
-- Requires 029. Existing local orders and shopper payment gate are unchanged.
BEGIN;
SET LOCAL lock_timeout='8s';
ALTER TABLE teyza_registration.courier_quotes
 ADD CONSTRAINT courier_quotes_active_carrier CHECK(carrier='courier_guy');
CREATE TABLE teyza_registration.courier_quote_details(
 quote_id uuid PRIMARY KEY REFERENCES teyza_registration.courier_quotes(quote_id) ON DELETE RESTRICT,
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 40 AND octet_length(items::text)<=20000),
 fulfilment jsonb NOT NULL CHECK(jsonb_typeof(fulfilment)='object' AND octet_length(fulfilment::text)<=12000)
);
REVOKE ALL ON TABLE teyza_registration.courier_quote_details
 FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app;
-- Only the future private carrier service may call this function once its
-- identity, owner packing confirmation and API response have been checked.
-- Until then it is restricted to the migration owner (postgres).
CREATE FUNCTION teyza_registration.courier_quote_store_tcg(
 p_quote uuid,p_reg text,p_uid text,p_items jsonb,p_fulfilment jsonb,
 p_service text,p_fee integer,p_observed_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE item jsonb;prod teyza_registration.commerce_products%ROWTYPE;
 ids uuid[]:=ARRAY[]::uuid[]; pid uuid; qty integer; subtotal bigint:=0;
 rows jsonb:='[]'::jsonb; fingerprint text; now_at timestamptz:=clock_timestamp();
BEGIN
 IF p_quote IS NULL OR p_reg IS NULL OR p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128
 OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
 OR jsonb_typeof(p_fulfilment) IS DISTINCT FROM 'object'
 OR p_service IS NULL OR p_service !~ '^[A-Za-z0-9 _-]{1,60}$'
 OR p_fee IS NULL OR p_fee NOT BETWEEN 1 AND 5000000
 OR p_observed_at IS NULL OR p_observed_at>now_at OR p_observed_at<=now_at-interval '5 minutes'
 THEN RETURN jsonb_build_object('status',400); END IF;
 IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 40 OR octet_length(p_items::text)>10000
 OR octet_length(p_fulfilment::text)>12000
 OR jsonb_typeof(p_fulfilment->'collection_address') IS DISTINCT FROM 'object'
 OR jsonb_typeof(p_fulfilment->'delivery_address') IS DISTINCT FROM 'object'
 OR jsonb_typeof(p_fulfilment->'parcels') IS DISTINCT FROM 'array'
 THEN RETURN jsonb_build_object('status',400); END IF;
 IF jsonb_array_length(p_fulfilment->'parcels') NOT BETWEEN 1 AND 20
 OR (SELECT count(*) FROM jsonb_object_keys(p_fulfilment))<>3
 OR p_fulfilment#>>'{collection_address,country}' IS DISTINCT FROM 'ZA'
 OR p_fulfilment#>>'{delivery_address,country}' IS DISTINCT FROM 'ZA'
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-catalogue:'||p_reg,0));
 IF NOT teyza_registration.commerce_selling_active(p_reg) OR NOT EXISTS(
 SELECT 1 FROM teyza_registration.seller_settlement_reviews s
 JOIN teyza_registration.shopper_card_terms t USING(registration_id)
 JOIN teyza_registration.applications a USING(registration_id)
 WHERE a.registration_id=p_reg AND a.status='approved' AND s.owner_id=a.owner_id
 AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND a.record#>>'{business,category}' IN ('spaza','retail')
 AND s.revoked_at IS NULL AND t.revoked_at IS NULL
 AND t.commission_bps=0 AND s.commission_bps=0 AND t.fee_bearer='subaccount')
 THEN RETURN jsonb_build_object('status',409); END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status',400); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(item))<>2 OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string'
   OR coalesce(item->>'id','') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
   OR jsonb_typeof(item->'quantity') IS DISTINCT FROM 'number'
   OR coalesce(item->>'quantity','') !~ '^[1-9][0-9]?$'
  THEN RETURN jsonb_build_object('status',400); END IF;
  pid:=(item->>'id')::uuid; qty:=(item->>'quantity')::integer;
  IF pid=ANY(ids) THEN RETURN jsonb_build_object('status',400); END IF;
  ids:=array_append(ids,pid);
  SELECT * INTO prod FROM teyza_registration.commerce_products
   WHERE product_id=pid AND registration_id=p_reg AND published AND stock>=qty FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
  subtotal:=subtotal+prod.price_cents::bigint*qty;
  rows:=rows||jsonb_build_array(jsonb_build_object('id',pid,'name',prod.name,'quantity',qty,'priceCents',prod.price_cents));
 END LOOP;
 IF subtotal<1 OR subtotal+p_fee>5000000 OR NOT teyza_registration.shopper_card_minimum_met(subtotal+p_fee)
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF clock_timestamp()>=p_observed_at+interval '5 minutes' THEN RETURN jsonb_build_object('status',409); END IF;
 fingerprint:=encode(sha256(convert_to(jsonb_build_object('items',rows,'fulfilment',p_fulfilment)::text,'UTF8')),'hex');
 INSERT INTO teyza_registration.courier_quotes(quote_id,carrier,registration_id,shopper_uid,fulfilment_fingerprint,service_code,subtotal_cents,delivery_fee_cents,issued_at,expires_at)
 VALUES(p_quote,'courier_guy',p_reg,p_uid,fingerprint,p_service,subtotal::integer,p_fee,p_observed_at,p_observed_at+interval '5 minutes');
 INSERT INTO teyza_registration.courier_quote_details(quote_id,items,fulfilment) VALUES(p_quote,rows,p_fulfilment);
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('quoteId',p_quote,'carrier','courier_guy','serviceCode',p_service,
 'items',rows,'currency','ZAR','subtotalCents',subtotal,'deliveryFeeCents',p_fee,'totalCents',subtotal+p_fee,'expiresAt',p_observed_at+interval '5 minutes'));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.courier_quote_store_tcg(uuid,text,text,jsonb,jsonb,text,integer,timestamptz) FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app;
DO $check$ BEGIN
 IF has_function_privilege('teyza_commerce_api','teyza_registration.courier_quote_store_tcg(uuid,text,text,jsonb,jsonb,text,integer,timestamptz)','EXECUTE')
 OR has_function_privilege('teyza_commerce_payment','teyza_registration.courier_quote_store_tcg(uuid,text,text,jsonb,jsonb,text,integer,timestamptz)','EXECUTE')
 OR has_function_privilege('teyza_staff_app','teyza_registration.courier_quote_store_tcg(uuid,text,text,jsonb,jsonb,text,integer,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'Private rate admission is not isolated'; END IF;
END $check$;
COMMIT;
