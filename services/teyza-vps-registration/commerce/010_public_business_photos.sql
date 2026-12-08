-- Separate, explicitly authorized PUBLIC photographs. Never use registration
-- verification evidence. No payment, location or entitlement mutation.
BEGIN;
CREATE TABLE teyza_registration.public_business_photo_audit(
 review_reference uuid PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 action text NOT NULL CHECK(action IN ('publish','withdraw')),
 sha256 text NOT NULL CHECK(sha256~'^[a-f0-9]{64}$'),
 note text NOT NULL CHECK(length(btrim(note)) BETWEEN 12 AND 500),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE teyza_registration.public_business_photos(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 review_reference uuid NOT NULL UNIQUE REFERENCES teyza_registration.public_business_photo_audit(review_reference) ON DELETE RESTRICT,
 sha256 text NOT NULL CHECK(sha256~'^[a-f0-9]{64}$'),
 jpeg bytea NOT NULL CHECK(octet_length(jpeg) BETWEEN 128 AND 1048576 AND encode(sha256(jpeg),'hex')=sha256),
 published_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE teyza_registration.public_business_photo_audit,teyza_registration.public_business_photos FROM PUBLIC,teyza_approved_listing_reader,teyza_real_review,teyza_staff_app,teyza_commerce_api,teyza_commerce_payment,teyza_commerce_moderator;

CREATE FUNCTION teyza_registration.public_business_photo_manage(p_reg text,p_action text,p_jpeg bytea,p_ref uuid,p_admin_email text,p_note text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE a teyza_registration.applications%ROWTYPE; who uuid; prior teyza_registration.public_business_photo_audit%ROWTYPE; photo teyza_registration.public_business_photos%ROWTYPE; digest text;
BEGIN
 IF current_user<>'postgres' THEN RETURN jsonb_build_object('status',403); END IF;
 IF coalesce(p_reg,'')!~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' OR p_action IS NULL OR p_action NOT IN ('publish','withdraw')
 OR p_ref IS NULL OR p_confirm IS DISTINCT FROM true OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]'
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT u.id INTO who FROM teyza.accounts u JOIN teyza.staff_credentials c ON c.account_id=u.id
 WHERE lower(btrim(c.login_email))=lower(btrim(p_admin_email)) AND c.enabled AND u.status='active' AND u.email_verified
 AND EXISTS(SELECT 1 FROM teyza.staff_assignments f WHERE f.account_id=u.id AND f.role='admin' AND f.status='active');
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=p_reg FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 SELECT * INTO photo FROM teyza_registration.public_business_photos WHERE registration_id=p_reg;
 IF p_action='publish' THEN
  IF NOT teyza_registration.commerce_listing_active(p_reg) OR a.owner_id=who OR a.record#>>'{business,locationPublicationConsent}' IS DISTINCT FROM 'true'
   OR EXISTS(SELECT 1 FROM teyza_registration.owner_intake o JOIN teyza_registration.public_final_submissions f USING(intake_id) JOIN teyza.accounts u ON u.id=who WHERE f.registration_id=p_reg AND lower(btrim(o.verified_email))=lower(btrim(u.email)))
  THEN RETURN jsonb_build_object('status',403); END IF;
  IF p_jpeg IS NULL OR octet_length(p_jpeg) NOT BETWEEN 128 AND 1048576 OR substring(p_jpeg from 1 for 3)<>decode('ffd8ff','hex') OR substring(p_jpeg from octet_length(p_jpeg)-1 for 2)<>decode('ffd9','hex')
  THEN RETURN jsonb_build_object('status',400); END IF;
  digest:=encode(sha256(p_jpeg),'hex');
 ELSE
  IF p_jpeg IS NOT NULL THEN RETURN jsonb_build_object('status',400); END IF;
  digest:=photo.sha256;
 END IF;
 SELECT * INTO prior FROM teyza_registration.public_business_photo_audit WHERE review_reference=p_ref;
 IF FOUND THEN
  IF prior.registration_id<>p_reg OR prior.owner_id<>a.owner_id OR prior.action<>p_action OR prior.reviewer_id<>who OR prior.note<>btrim(p_note) OR (p_action='publish' AND prior.sha256<>digest)
  THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',CASE WHEN p_action='publish' AND photo.review_reference=p_ref THEN 'published' WHEN p_action='withdraw' AND photo.registration_id IS NULL THEN 'withdrawn' ELSE 'superseded' END,'created',false));
 END IF;
 IF p_action='withdraw' AND photo.registration_id IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.public_business_photo_audit(review_reference,registration_id,owner_id,reviewer_id,action,sha256,note)
 VALUES(p_ref,p_reg,a.owner_id,who,p_action,digest,btrim(p_note));
 IF p_action='publish' THEN
  INSERT INTO teyza_registration.public_business_photos(registration_id,owner_id,review_reference,sha256,jpeg)
  VALUES(p_reg,a.owner_id,p_ref,digest,p_jpeg) ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,review_reference=excluded.review_reference,sha256=excluded.sha256,jpeg=excluded.jpeg,published_at=clock_timestamp();
 ELSE DELETE FROM teyza_registration.public_business_photos WHERE registration_id=p_reg; END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',CASE WHEN p_action='publish' THEN 'published' ELSE 'withdrawn' END,'created',true));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_business_photo_manage(text,text,bytea,uuid,text,text,boolean) FROM PUBLIC,teyza_approved_listing_reader,teyza_real_review,teyza_staff_app,teyza_commerce_api,teyza_commerce_payment,teyza_commerce_moderator;

CREATE FUNCTION teyza_registration.public_business_photo_read(p_reg text,p_sha text)
RETURNS bytea LANGUAGE sql SECURITY DEFINER STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT ph.jpeg FROM teyza_registration.public_business_photos ph JOIN teyza_registration.applications a USING(registration_id)
 WHERE ph.registration_id=p_reg AND ph.sha256=p_sha AND ph.owner_id=a.owner_id
 AND p_reg~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 AND p_sha~'^[a-f0-9]{64}$' AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND teyza_registration.commerce_listing_active(p_reg)
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_business_photo_read(text,text) FROM PUBLIC,teyza_real_review,teyza_staff_app,teyza_commerce_api,teyza_commerce_payment,teyza_commerce_moderator;
GRANT EXECUTE ON FUNCTION teyza_registration.public_business_photo_read(text,text) TO teyza_approved_listing_reader;

CREATE OR REPLACE FUNCTION teyza_registration.listing_card_public_fields(p_reg text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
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
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.listing_card_public_fields(text) FROM PUBLIC,teyza_public_evidence,teyza_real_review,teyza_staff_app,teyza_approved_listing_reader;
COMMIT;
