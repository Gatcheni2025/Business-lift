-- Public business profile text, independent of advertising or selling.
-- Only owner-authorized content, recorded by an independently authorized Admin.
-- Never copy identity evidence, selfies, bank proofs or private registration notes.
BEGIN;
SET LOCAL lock_timeout='8s';
DO $guard$ BEGIN
 IF (SELECT prosrc FROM pg_proc WHERE oid='teyza_registration.listing_card_public_fields(text)'::regprocedure) IS DISTINCT FROM $oldfields$
 SELECT jsonb_build_object(
 'cashAccepted',coalesce(p.preferences->>'cashAccepted'='true',false),
 'onlinePaymentsAccepted',false,
 'publicPhone',CASE WHEN p.publish_call AND a.record#>>'{phone,providerConfirmed}'='true'
  AND a.record#>>'{phone,number}'~'^\+27[0-9]{9}$' THEN a.record#>>'{phone,number}' END,
 'publicWhatsApp',CASE WHEN p.publish_whatsapp AND a.record#>>'{whatsapp,serviceConsent}'='true'
  AND a.record#>>'{whatsapp,number}'~'^\+27[0-9]{9}$'
  AND ((a.record#>>'{whatsapp,choice}'='same' AND a.record#>>'{whatsapp,number}'=a.record#>>'{phone,number}' AND a.record#>>'{phone,providerConfirmed}'='true')
   OR (a.record#>>'{whatsapp,choice}'='different' AND a.record#>>'{whatsapp,secondNumberSmsVerified}'='true' AND a.record#>>'{whatsapp,verifiedAt}' IS NOT NULL))
  THEN a.record#>>'{whatsapp,number}' END)||CASE WHEN ph.registration_id IS NOT NULL AND ph.owner_id=a.owner_id
  AND teyza_registration.commerce_listing_active(a.registration_id) THEN jsonb_build_object('logoUrl','https://teyza.co.za/public-business-logos/'||a.registration_id||'-'||ph.sha256||'.jpg') ELSE '{}'::jsonb END
 FROM teyza_registration.applications a LEFT JOIN teyza_registration.owner_operation_preferences p USING(registration_id)
 LEFT JOIN teyza_registration.public_business_photos ph USING(registration_id)
 WHERE a.registration_id=p_reg
$oldfields$
 OR (SELECT prosrc FROM pg_proc WHERE oid='teyza_registration.commerce_local_catalogue_v2(double precision,double precision,integer)'::regprocedure) IS DISTINCT FROM $oldcatalogue$
DECLARE entries jsonb;
BEGIN
 IF p_lat IS NULL OR p_lon IS NULL OR p_radius IS NULL OR p_lat NOT BETWEEN -35 AND -22 OR p_lon NOT BETWEEN 16 AND 34 OR p_radius NOT BETWEEN 1000 AND 20000
 THEN RETURN jsonb_build_object('status',400); END IF;
 WITH eligible AS MATERIALIZED (
  SELECT a.registration_id,a.record,o.preferences,
   teyza_registration.shopper_card_seller_ready(a.registration_id) AS card_ready,
   CASE WHEN jsonb_typeof(a.record#>'{location,latitude}')='number' THEN (a.record#>>'{location,latitude}')::double precision END AS lat,
   CASE WHEN jsonb_typeof(a.record#>'{location,longitude}')='number' THEN (a.record#>>'{location,longitude}')::double precision END AS lon
  FROM teyza_registration.applications a JOIN teyza_registration.owner_operation_preferences o USING(registration_id)
  WHERE a.status='approved' AND a.record#>>'{business,locationPublicationConsent}'='true'
  AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
  AND a.record#>>'{business,category}' IN ('spaza','retail')
  AND (o.preferences->>'cashAccepted'='true' OR teyza_registration.shopper_card_seller_ready(a.registration_id))
  AND (o.preferences->>'pickupEnabled'='true' OR o.preferences->>'deliveryEnabled'='true')
  AND teyza_registration.commerce_selling_active(a.registration_id)
  AND EXISTS(SELECT 1 FROM teyza_registration.commerce_products p WHERE p.registration_id=a.registration_id AND p.published AND p.stock>0)
 ), nearby AS (
  SELECT *,teyza_registration.commerce_distance_m(lat,lon,p_lat,p_lon) AS metres FROM eligible
  WHERE lat BETWEEN -35 AND -22 AND lon BETWEEN 16 AND 34
  AND abs(lat-p_lat)<=p_radius/110000.0 AND abs(lon-p_lon)<=p_radius/89000.0
 ), selected AS (
  SELECT * FROM nearby WHERE metres<=p_radius ORDER BY metres,registration_id LIMIT 50
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
 'id',s.registration_id,'name',s.record#>>'{business,name}','area',s.record#>>'{location,area}',
 'address',s.record#>>'{location,address}','city',s.record#>>'{location,city}',
 'businessType',s.record#>>'{business,businessType}','shopCategory',CASE s.record#>>'{business,category}' WHEN 'spaza' THEN 'spaza' ELSE 'variety' END,
 'latitude',s.lat,'longitude',s.lon,'identityVerified',true,'source','vps_commerce_v1',
 'pickupEnabled',s.preferences->>'pickupEnabled'='true','deliveryEnabled',s.preferences->>'deliveryEnabled'='true',
 'deliveryFeeCents',3700,'collectionFeeCents',0,'cashAccepted',coalesce(s.preferences->>'cashAccepted'='true',false),'nationalDeliveryReady',false,'products',(SELECT coalesce(jsonb_agg(p.item ORDER BY p.item->>'name',p.item->>'id'),'[]'::jsonb) FROM (
 SELECT jsonb_build_object('id',product_id,'name',name,'category',category,'priceCents',price_cents,'stock',stock,'inStock',true) AS item
 FROM teyza_registration.commerce_products WHERE registration_id=s.registration_id AND published AND stock>0 ORDER BY name,product_id LIMIT 100) p),
 'services',jsonb_build_object('cardPayments',false,'liveChat',false,'onlinePaymentsEnabled',s.card_ready),
 'commerce',jsonb_build_object('onlineOrdersEnabled',true,'onlineOrdersReady',true,'onlinePaymentsReady',s.card_ready,'onlinePaymentsEnabled',s.card_ready,'onlinePaymentsReason',CASE WHEN s.card_ready THEN '' ELSE 'settlement_pending' END)
 ) ORDER BY s.metres,s.registration_id),'[]'::jsonb) INTO entries FROM selected s;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('entries',entries));
END $oldcatalogue$
 THEN RAISE EXCEPTION 'Installed public projection differs; review required'; END IF;
END $guard$;
CREATE TABLE teyza_registration.public_business_about(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id),
 about_business text NOT NULL CHECK(length(btrim(about_business))<=1000 AND about_business !~ '[[:cntrl:]]'),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE teyza_registration.public_business_about_audit(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id),
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id),
 about_business text NOT NULL CHECK(length(btrim(about_business))<=1000 AND about_business !~ '[[:cntrl:]]'),
 authorization_note text NOT NULL CHECK(length(btrim(authorization_note)) BETWEEN 12 AND 500 AND authorization_note !~ '[[:cntrl:]]'),
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(owner_id<>reviewer_id)
);
REVOKE ALL ON TABLE teyza_registration.public_business_about,teyza_registration.public_business_about_audit
 FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app,teyza_real_review,teyza_approved_listing_reader;
CREATE FUNCTION teyza_registration.admin_public_about(p_token bytea,p_reg text,p_about text,p_note text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; a teyza_registration.applications%ROWTYPE;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_reg IS NULL OR p_confirm IS DISTINCT FROM true OR p_about IS NULL OR length(btrim(p_about))>1000 OR p_about~'[[:cntrl:]]'
 OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]'
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=p_reg FOR UPDATE;
 IF NOT FOUND OR a.owner_id=who OR a.status<>'approved' OR NOT teyza_registration.commerce_listing_active(p_reg)
 OR a.record#>>'{business,locationPublicationConsent}' IS DISTINCT FROM 'true'
 OR EXISTS(SELECT 1 FROM teyza_registration.owner_intake i JOIN teyza_registration.public_final_submissions f USING(intake_id)
 JOIN teyza.accounts u ON u.id=who WHERE f.registration_id=p_reg AND lower(btrim(i.verified_email))=lower(btrim(u.email)))
 THEN RETURN jsonb_build_object('status',403); END IF;
 INSERT INTO teyza_registration.public_business_about(registration_id,owner_id,about_business)
 VALUES(p_reg,a.owner_id,btrim(p_about)) ON CONFLICT(registration_id) DO UPDATE
 SET owner_id=excluded.owner_id,about_business=excluded.about_business,updated_at=clock_timestamp();
 INSERT INTO teyza_registration.public_business_about_audit(registration_id,owner_id,reviewer_id,about_business,authorization_note)
 VALUES(p_reg,a.owner_id,who,btrim(p_about),btrim(p_note));
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','published','aboutBusiness',btrim(p_about)));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.admin_public_about(bytea,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.admin_public_about(bytea,text,text,text,boolean) TO teyza_real_review;
CREATE OR REPLACE FUNCTION teyza_registration.listing_card_public_fields(p_reg text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT jsonb_build_object(
 'cashAccepted',coalesce(p.preferences->>'cashAccepted'='true',false),
 'onlinePaymentsAccepted',teyza_registration.shopper_card_seller_ready(a.registration_id),
 'aboutBusiness',CASE WHEN t.owner_id=a.owner_id AND a.status='approved' AND teyza_registration.commerce_listing_active(a.registration_id) THEN t.about_business ELSE '' END,
 'publicPhone',CASE WHEN p.publish_call AND a.record#>>'{phone,providerConfirmed}'='true'
  AND a.record#>>'{phone,number}'~'^\+27[0-9]{9}$' THEN a.record#>>'{phone,number}' END,
 'publicWhatsApp',CASE WHEN p.publish_whatsapp AND a.record#>>'{whatsapp,serviceConsent}'='true'
  AND a.record#>>'{whatsapp,number}'~'^\+27[0-9]{9}$'
  AND ((a.record#>>'{whatsapp,choice}'='same' AND a.record#>>'{whatsapp,number}'=a.record#>>'{phone,number}' AND a.record#>>'{phone,providerConfirmed}'='true')
   OR (a.record#>>'{whatsapp,choice}'='different' AND a.record#>>'{whatsapp,secondNumberSmsVerified}'='true' AND a.record#>>'{whatsapp,verifiedAt}' IS NOT NULL))
  THEN a.record#>>'{whatsapp,number}' END)||CASE WHEN ph.registration_id IS NOT NULL AND ph.owner_id=a.owner_id
  AND teyza_registration.commerce_listing_active(a.registration_id) THEN jsonb_build_object('logoUrl','https://teyza.co.za/public-business-logos/'||a.registration_id||'-'||ph.sha256||'.jpg') ELSE '{}'::jsonb END
 FROM teyza_registration.applications a LEFT JOIN teyza_registration.owner_operation_preferences p USING(registration_id)
 LEFT JOIN teyza_registration.public_business_photos ph USING(registration_id)
 LEFT JOIN teyza_registration.public_business_about t USING(registration_id)
 WHERE a.registration_id=p_reg
$fn$;
CREATE OR REPLACE FUNCTION teyza_registration.commerce_local_catalogue_v2(p_lat double precision,p_lon double precision,p_radius integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE entries jsonb;
BEGIN
 IF p_lat IS NULL OR p_lon IS NULL OR p_radius IS NULL OR p_lat NOT BETWEEN -35 AND -22 OR p_lon NOT BETWEEN 16 AND 34 OR p_radius NOT BETWEEN 1000 AND 20000
 THEN RETURN jsonb_build_object('status',400); END IF;
 WITH eligible AS MATERIALIZED (
  SELECT a.registration_id,a.record,o.preferences,
   teyza_registration.shopper_card_seller_ready(a.registration_id) AS card_ready,
   CASE WHEN jsonb_typeof(a.record#>'{location,latitude}')='number' THEN (a.record#>>'{location,latitude}')::double precision END AS lat,
   CASE WHEN jsonb_typeof(a.record#>'{location,longitude}')='number' THEN (a.record#>>'{location,longitude}')::double precision END AS lon
  FROM teyza_registration.applications a JOIN teyza_registration.owner_operation_preferences o USING(registration_id)
  WHERE a.status='approved' AND a.record#>>'{business,locationPublicationConsent}'='true'
  AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
  AND a.record#>>'{business,category}' IN ('spaza','retail')
  AND (o.preferences->>'cashAccepted'='true' OR teyza_registration.shopper_card_seller_ready(a.registration_id))
  AND (o.preferences->>'pickupEnabled'='true' OR o.preferences->>'deliveryEnabled'='true')
  AND teyza_registration.commerce_selling_active(a.registration_id)
  AND EXISTS(SELECT 1 FROM teyza_registration.commerce_products p WHERE p.registration_id=a.registration_id AND p.published AND p.stock>0)
 ), nearby AS (
  SELECT *,teyza_registration.commerce_distance_m(lat,lon,p_lat,p_lon) AS metres FROM eligible
  WHERE lat BETWEEN -35 AND -22 AND lon BETWEEN 16 AND 34
  AND abs(lat-p_lat)<=p_radius/110000.0 AND abs(lon-p_lon)<=p_radius/89000.0
 ), selected AS (
  SELECT * FROM nearby WHERE metres<=p_radius ORDER BY metres,registration_id LIMIT 50
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
 'id',s.registration_id,'name',s.record#>>'{business,name}','area',s.record#>>'{location,area}',
 'address',s.record#>>'{location,address}','city',s.record#>>'{location,city}',
 'businessType',s.record#>>'{business,businessType}','shopCategory',CASE s.record#>>'{business,category}' WHEN 'spaza' THEN 'spaza' ELSE 'variety' END,
 'latitude',s.lat,'longitude',s.lon,'identityVerified',true,'source','vps_commerce_v1',
 'pickupEnabled',s.preferences->>'pickupEnabled'='true','deliveryEnabled',s.preferences->>'deliveryEnabled'='true',
 'deliveryFeeCents',3700,'collectionFeeCents',0,'cashAccepted',coalesce(s.preferences->>'cashAccepted'='true',false),'nationalDeliveryReady',false,'products',(SELECT coalesce(jsonb_agg(p.item ORDER BY p.item->>'name',p.item->>'id'),'[]'::jsonb) FROM (
 SELECT jsonb_build_object('id',product_id,'name',name,'category',category,'priceCents',price_cents,'stock',stock,'inStock',true) AS item
 FROM teyza_registration.commerce_products WHERE registration_id=s.registration_id AND published AND stock>0 ORDER BY name,product_id LIMIT 100) p),
 'services',jsonb_build_object('cardPayments',s.card_ready,'liveChat',true,'onlinePaymentsEnabled',s.card_ready),
 'commerce',jsonb_build_object('onlineOrdersEnabled',true,'onlineOrdersReady',true,'onlinePaymentsReady',s.card_ready,'onlinePaymentsEnabled',s.card_ready,'onlinePaymentsReason',CASE WHEN s.card_ready THEN '' ELSE 'settlement_pending' END)
 ) || (teyza_registration.listing_card_public_fields(s.registration_id) - ARRAY['cashAccepted','onlinePaymentsAccepted']) ORDER BY s.metres,s.registration_id),'[]'::jsonb) INTO entries FROM selected s;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('entries',entries));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.listing_card_public_fields(text) FROM PUBLIC,teyza_public_evidence,teyza_real_review,teyza_staff_app,teyza_approved_listing_reader;
COMMIT;
