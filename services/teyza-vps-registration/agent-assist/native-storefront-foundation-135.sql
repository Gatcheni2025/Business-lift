-- Public storefront foundation for native owners only; adapted from 034.
-- Do not change social identity, registration or selling flows.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE teyza_registration.public_business_covers(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 revision uuid NOT NULL DEFAULT gen_random_uuid(),
 sha256 text, jpeg bytea,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((sha256 IS NULL AND jpeg IS NULL) OR (sha256 IS NOT NULL AND jpeg IS NOT NULL AND sha256~'^[a-f0-9]{64}$' AND octet_length(jpeg) BETWEEN 128 AND 1048576 AND encode(sha256(jpeg),'hex')=sha256))
);
CREATE TABLE teyza_registration.public_business_owner_about(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 revision uuid NOT NULL DEFAULT gen_random_uuid(),
 about_business text NOT NULL CHECK(length(about_business) BETWEEN 10 AND 1000 AND about_business=btrim(about_business) AND about_business !~ '[[:cntrl:]]'),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON teyza_registration.public_business_covers,teyza_registration.public_business_owner_about FROM PUBLIC,teyza_local_api,teyza_approved_listing_reader,teyza_staff_app,teyza_commerce_api,teyza_real_review,teyza_public_evidence;
DO $patch$
DECLARE existing text;
BEGIN
 SELECT prosrc INTO existing FROM pg_proc WHERE oid=to_regprocedure('teyza_registration.public_business_photo_read(text,text)') AND prosecdef AND pg_get_userbyid(proowner)='postgres';
 IF existing IS DISTINCT FROM $oldread$
 SELECT ph.jpeg FROM teyza_registration.public_business_photos ph JOIN teyza_registration.applications a USING(registration_id)
 WHERE ph.registration_id=p_reg AND ph.sha256=p_sha AND ph.owner_id=a.owner_id
 AND p_reg~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 AND p_sha~'^[a-f0-9]{64}$' AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND teyza_registration.commerce_listing_active(p_reg)
$oldread$ THEN RAISE EXCEPTION 'Public photo reader differs'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION teyza_registration.public_business_photo_read(p_reg text,p_sha text) RETURNS bytea LANGUAGE sql SECURITY DEFINER STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS %L',$newread$
 SELECT coalesce((SELECT ph.jpeg FROM teyza_registration.public_business_photos ph JOIN teyza_registration.applications a USING(registration_id)
 WHERE ph.registration_id=p_reg AND ph.sha256=p_sha AND ph.owner_id=a.owner_id
 AND p_reg~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 AND p_sha~'^[a-f0-9]{64}$' AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND teyza_registration.commerce_listing_active(p_reg)),(
  SELECT c.jpeg FROM teyza_registration.public_business_covers c JOIN teyza_registration.applications a USING(registration_id)
  WHERE c.registration_id=p_reg AND c.sha256=p_sha AND c.owner_id=a.owner_id
  AND p_reg~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  AND p_sha~'^[a-f0-9]{64}$' AND a.record#>>'{business,locationPublicationConsent}'='true'
  AND teyza_registration.commerce_listing_active(p_reg)))
$newread$);
 SELECT prosrc INTO existing FROM pg_proc WHERE oid=to_regprocedure('teyza_registration.listing_card_public_fields(text)') AND pg_get_userbyid(proowner)='postgres';
 IF existing=$oldfields$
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
$oldfields$ THEN
  EXECUTE format('CREATE OR REPLACE FUNCTION teyza_registration.listing_card_public_fields(p_reg text) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS %L',$newfields$
 SELECT base.value || coalesce((
  SELECT jsonb_build_object('aboutBusiness',coalesce(oa.about_business,nullif(base.value->>'aboutBusiness',''),''))
   || CASE WHEN c.jpeg IS NOT NULL THEN jsonb_build_object('coverUrl','https://teyza.co.za/public-business-logos/'||a.registration_id||'-'||c.sha256||'.jpg') ELSE '{}'::jsonb END
  FROM teyza_registration.applications a
  LEFT JOIN teyza_registration.public_business_covers c ON c.registration_id=a.registration_id AND c.owner_id=a.owner_id
  LEFT JOIN teyza_registration.public_business_owner_about oa ON oa.registration_id=a.registration_id AND oa.owner_id=a.owner_id
  WHERE a.registration_id=p_reg AND a.status='approved' AND a.record#>>'{business,locationPublicationConsent}'='true'
   AND teyza_registration.commerce_listing_active(p_reg)), '{}'::jsonb)
 FROM (SELECT (SELECT jsonb_build_object(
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
 WHERE a.registration_id=p_reg) AS value) base
$newfields$);
 ELSIF existing=$laterfields$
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
$laterfields$ THEN
  EXECUTE format('CREATE OR REPLACE FUNCTION teyza_registration.listing_card_public_fields(p_reg text) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS %L',$newlater$
 SELECT base.value || coalesce((
  SELECT jsonb_build_object('aboutBusiness',coalesce(oa.about_business,nullif(base.value->>'aboutBusiness',''),''))
   || CASE WHEN c.jpeg IS NOT NULL THEN jsonb_build_object('coverUrl','https://teyza.co.za/public-business-logos/'||a.registration_id||'-'||c.sha256||'.jpg') ELSE '{}'::jsonb END
  FROM teyza_registration.applications a
  LEFT JOIN teyza_registration.public_business_covers c ON c.registration_id=a.registration_id AND c.owner_id=a.owner_id
  LEFT JOIN teyza_registration.public_business_owner_about oa ON oa.registration_id=a.registration_id AND oa.owner_id=a.owner_id
  WHERE a.registration_id=p_reg AND a.status='approved' AND a.record#>>'{business,locationPublicationConsent}'='true'
   AND teyza_registration.commerce_listing_active(p_reg)), '{}'::jsonb)
 FROM (SELECT (SELECT jsonb_build_object(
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
 WHERE a.registration_id=p_reg) AS value) base
$newlater$);
 ELSE RAISE EXCEPTION 'Public card projection differs'; END IF;
END $patch$;

COMMIT;
