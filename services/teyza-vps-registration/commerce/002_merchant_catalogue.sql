-- Additive merchant storage and owner-bound catalogue functions.
-- Candidate only: run on the disposable CI database before any VPS installation.
BEGIN;
CREATE ROLE teyza_commerce_api NOLOGIN NOINHERIT;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_commerce_api;
CREATE TABLE teyza_registration.commerce_products(
 product_id uuid PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 category text NOT NULL CHECK(length(btrim(category)) BETWEEN 1 AND 80),
 price_cents integer NOT NULL CHECK(price_cents BETWEEN 1 AND 5000000),
 stock integer NOT NULL CHECK(stock BETWEEN 0 AND 1000000),
 published boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 1000000000),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX commerce_products_registration ON teyza_registration.commerce_products(registration_id,product_id);
CREATE FUNCTION teyza_registration.commerce_listing_active(p_reg text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT EXISTS(SELECT 1 FROM teyza_registration.applications a
 JOIN teyza_registration.public_final_submissions f USING(registration_id)
 JOIN teyza_registration.public_listing_entitlements e USING(registration_id)
 JOIN teyza.accounts u ON u.id=a.owner_id
 WHERE a.registration_id=p_reg AND a.status='approved' AND f.state='approved' AND u.status='active'
 AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text
 AND e.revoked_at IS NULL AND e.starts_at<=statement_timestamp() AND e.ends_at>statement_timestamp())
$fn$;
CREATE FUNCTION teyza_registration.commerce_selling_active(p_reg text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT teyza_registration.commerce_listing_active(p_reg) AND EXISTS(
 SELECT 1 FROM teyza_registration.commerce_selling_entitlements e
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE e.registration_id=p_reg AND p.registration_id=p_reg AND p.service='sell'
 AND p.environment='live' AND p.state='paid' AND e.starts_at<=statement_timestamp() AND e.ends_at>statement_timestamp())
$fn$;
CREATE FUNCTION teyza_registration.commerce_owner_registration(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS text LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE r jsonb;
BEGIN
 r:=teyza_registration.public_owner_operations(p_uid,p_provider,p_subject,p_email,NULL,NULL);
 IF r->>'status' IS DISTINCT FROM '200' THEN RETURN NULL; END IF;
 RETURN r#>>'{result,registrationId}';
END $fn$;
CREATE FUNCTION teyza_registration.commerce_owner_catalogue(p_uid text,p_provider text,p_subject text,p_email text,p_id uuid,p_revision integer,p_product jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE reg text; can_sell boolean; p jsonb; n integer; items jsonb;
BEGIN
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL OR NOT teyza_registration.commerce_listing_active(reg) THEN RETURN jsonb_build_object('status',403); END IF;
 can_sell:=teyza_registration.commerce_selling_active(reg);
 IF p_id IS NOT NULL OR p_revision IS NOT NULL OR p_product IS NOT NULL THEN
  IF NOT can_sell THEN RETURN jsonb_build_object('status',403); END IF;
  IF p_id IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 999999999 OR jsonb_typeof(p_product) IS DISTINCT FROM 'object'
   OR (SELECT count(*) FROM jsonb_object_keys(p_product))<>5 THEN RETURN jsonb_build_object('status',400); END IF;
  p:=p_product;
  IF jsonb_typeof(p->'name') IS DISTINCT FROM 'string' OR length(btrim(p->>'name')) NOT BETWEEN 1 AND 120
   OR jsonb_typeof(p->'category') IS DISTINCT FROM 'string' OR length(btrim(p->>'category')) NOT BETWEEN 1 AND 80
   OR p->>'name'~'[[:cntrl:]]' OR p->>'category'~'[[:cntrl:]]'
   OR jsonb_typeof(p->'published') IS DISTINCT FROM 'boolean'
   OR jsonb_typeof(p->'priceCents') IS DISTINCT FROM 'number' OR coalesce(p->>'priceCents','') !~ '^[1-9][0-9]{0,6}$'
   OR jsonb_typeof(p->'stock') IS DISTINCT FROM 'number' OR coalesce(p->>'stock','') !~ '^(0|[1-9][0-9]{0,6})$'
  THEN RETURN jsonb_build_object('status',400); END IF;
  IF (p->>'priceCents')::integer NOT BETWEEN 1 AND 5000000 OR (p->>'stock')::integer NOT BETWEEN 0 AND 1000000 THEN RETURN jsonb_build_object('status',400); END IF;
  -- Serialize per business, including new item limits; owner identity is server-derived.
  PERFORM pg_advisory_xact_lock(hashtextextended('teyza-catalogue:'||reg,0));
  IF p_revision=0 THEN
   IF (SELECT count(*) FROM teyza_registration.commerce_products WHERE registration_id=reg)>=500 THEN RETURN jsonb_build_object('status',409); END IF;
   INSERT INTO teyza_registration.commerce_products(product_id,registration_id,name,category,price_cents,stock,published)
   VALUES(p_id,reg,btrim(p->>'name'),btrim(p->>'category'),(p->>'priceCents')::integer,(p->>'stock')::integer,(p->>'published')::boolean) ON CONFLICT DO NOTHING;
  ELSE
   UPDATE teyza_registration.commerce_products SET name=btrim(p->>'name'),category=btrim(p->>'category'),price_cents=(p->>'priceCents')::integer,
    stock=(p->>'stock')::integer,published=(p->>'published')::boolean,revision=revision+1,updated_at=clock_timestamp()
    WHERE product_id=p_id AND registration_id=reg AND revision=p_revision;
  END IF;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',product_id,'name',name,'category',category,'priceCents',price_cents,'stock',stock,'published',published,'revision',revision)
  ORDER BY name,product_id),'[]'::jsonb) INTO items FROM teyza_registration.commerce_products WHERE registration_id=reg;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'sellingActive',can_sell,'products',items));
END $fn$;
CREATE FUNCTION teyza_registration.commerce_public_products(p_reg text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE items jsonb;
BEGIN
 IF NOT teyza_registration.commerce_selling_active(p_reg) THEN RETURN jsonb_build_object('status',404); END IF;
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.applications a WHERE a.registration_id=p_reg
  AND a.record#>>'{business,locationPublicationConsent}'='true'
  AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
  AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number')
 THEN RETURN jsonb_build_object('status',404); END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',product_id,'name',name,'category',category,'priceCents',price_cents,'stock',stock,'inStock',true)
  ORDER BY category,name,product_id),'[]'::jsonb) INTO items FROM teyza_registration.commerce_products WHERE registration_id=p_reg AND published AND stock>0;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',p_reg,'products',items,'deliveryFeeCents',3700,'collectionFeeCents',0));
END $fn$;
REVOKE ALL ON TABLE teyza_registration.commerce_products FROM PUBLIC,teyza_commerce_api,teyza_public_evidence,teyza_staff_app;
REVOKE ALL ON FUNCTION teyza_registration.commerce_listing_active(text),teyza_registration.commerce_selling_active(text),
 teyza_registration.commerce_owner_registration(text,text,text,text),
 teyza_registration.commerce_owner_catalogue(text,text,text,text,uuid,integer,jsonb),
 teyza_registration.commerce_public_products(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.commerce_owner_catalogue(text,text,text,text,uuid,integer,jsonb),teyza_registration.commerce_public_products(text),
 teyza_registration.commerce_growth_claim(text,text,text,text,text,integer,uuid,text),
 teyza_registration.commerce_growth_lookup(text,text,text,text,text,text),
 teyza_registration.commerce_growth_save_checkout(text,text,text),
 teyza_registration.commerce_growth_record_paid(text,text,text,timestamptz,integer,text) TO teyza_commerce_api;
COMMIT;
