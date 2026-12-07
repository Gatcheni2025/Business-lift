-- Public self-service contact admission. No invitation, synthetic proof migration,
-- evidence collection, payment, account creation, final approval or deployment.
-- Dedicated role remains NOLOGIN until independently accepted.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff'
 OR to_regprocedure('teyza_registration.record_owner_intake(uuid,text,text,text,text,text)') IS NULL
 OR to_regprocedure('teyza_registration.twilio_whatsapp_reserve(uuid,text,text,text,text,text)') IS NULL
 OR to_regclass('teyza_registration.pilot_phone_challenges') IS NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_public_contact')
 THEN RAISE EXCEPTION 'Expected existing VPS contact storage and unused public contact role'; END IF;
END $guard$;
CREATE TABLE teyza_registration.public_contact_admissions (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 notice_version text NOT NULL CHECK(notice_version='public-contact-v1'),
 consent_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE teyza_registration.public_contact_admissions FROM PUBLIC;
CREATE INDEX public_contact_admission_time ON teyza_registration.public_contact_admissions(consent_at);

CREATE FUNCTION teyza_registration.public_contact_owner(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS uuid LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT a.intake_id FROM teyza_registration.public_contact_admissions a
 JOIN teyza_registration.owner_intake o ON o.intake_id=a.intake_id
 WHERE o.auth_project='business-lift-3c19c' AND o.auth_uid=p_uid AND o.provider_id=p_provider
 AND o.provider_subject=p_subject AND lower(btrim(o.verified_email))=lower(btrim(p_email))
 AND o.state='pending_identity_review' AND o.declared_intent='new_business'
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_contact_owner(text,text,text,text) FROM PUBLIC;
CREATE FUNCTION teyza_registration.public_contact_admitted(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email) IS NOT NULL
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_contact_admitted(text,text,text,text) FROM PUBLIC;

CREATE FUNCTION teyza_registration.public_contact_admit(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_intent text,p_notice text,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE out_data jsonb; o teyza_registration.owner_intake%ROWTYPE;
BEGIN
 IF p_id IS NULL OR p_uid IS NULL OR p_uid !~ '^[A-Za-z0-9_.:-]{1,128}$'
 OR p_provider IS NULL OR p_provider NOT IN ('google.com','apple.com','facebook.com')
 OR p_subject IS NULL OR p_subject !~ '^[A-Za-z0-9_.:-]{1,128}$'
 OR p_email IS NULL OR length(p_email) NOT BETWEEN 3 AND 254 OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 OR p_intent IS NULL OR p_intent NOT IN ('new_business','existing_business','unsure')
 OR p_notice IS DISTINCT FROM 'public-contact-v1' OR p_consent IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 -- Never adopt a synthetic/pilot intake or merge using email.
 IF p_intent<>'new_business' THEN
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'status','assisted_review','registrationCreated',false,'merchantAccess',false));
 END IF;
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE auth_project='business-lift-3c19c' AND auth_uid=p_uid;
 IF FOUND THEN
  IF teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email) IS NULL THEN
   RETURN jsonb_build_object('status',409);
  END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'status','pending_identity_review','registrationCreated',false,'merchantAccess',false));
 END IF;
 -- Candidate conservative identity admission ceiling; no increase to SMS budget.
 IF (SELECT count(*) FROM teyza_registration.public_contact_admissions WHERE consent_at>clock_timestamp()-interval '24 hours')>=30 THEN
  RETURN jsonb_build_object('status',429);
 END IF;
 out_data:=teyza_registration.record_owner_intake(p_id,p_uid,p_provider,p_subject,p_email,p_intent);
 IF out_data->>'status' IS DISTINCT FROM '200' THEN RETURN out_data; END IF;
 IF out_data->'result'->>'status'='linked_identity' THEN RETURN out_data; END IF;
 -- Exact new intake only. A competing pilot identity is not silently adopted.
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.owner_intake WHERE intake_id=p_id AND auth_uid=p_uid AND provider_id=p_provider AND provider_subject=p_subject AND lower(btrim(verified_email))=lower(btrim(p_email))) THEN
  RETURN jsonb_build_object('status',409);
 END IF;
 INSERT INTO teyza_registration.public_contact_admissions(intake_id,notice_version) VALUES(p_id,p_notice);
 RETURN out_data;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_contact_admit(uuid,text,text,text,text,text,text,boolean) FROM PUBLIC;

CREATE ROLE teyza_public_contact NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 4;
ALTER ROLE teyza_public_contact SET statement_timeout='5s';
GRANT CONNECT ON DATABASE teyza_staff TO teyza_public_contact;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_public_contact;
GRANT EXECUTE ON FUNCTION teyza_registration.public_contact_admit(uuid,text,text,text,text,text,text,boolean) TO teyza_public_contact;
GRANT EXECUTE ON FUNCTION teyza_registration.public_contact_admitted(text,text,text,text) TO teyza_public_contact;

CREATE FUNCTION teyza_registration.public_phone_reserve(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges c
 WHERE c.phone=p_phone AND c.intake_id<>who AND
 (c.state='verified' OR (c.state IN ('reserved','confirming') AND c.expires_at>clock_timestamp())))
 THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN teyza_registration.twilio_phone_reserve(p_id,p_uid,p_provider,p_subject,p_email,p_phone);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_phone_reserve(uuid,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_phone_reserve(uuid,text,text,text,text,text) TO teyza_public_contact;

CREATE FUNCTION teyza_registration.public_phone_claim(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.twilio_phone_claim(p_id,p_uid,p_provider,p_subject,p_email,p_phone);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_phone_claim(uuid,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_phone_claim(uuid,text,text,text,text,text) TO teyza_public_contact;

CREATE FUNCTION teyza_registration.public_phone_finish(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text,p_verified boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.twilio_phone_finish(p_id,p_uid,p_provider,p_subject,p_email,p_phone,p_verified);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_phone_finish(uuid,text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_phone_finish(uuid,text,text,text,text,text,boolean) TO teyza_public_contact;

CREATE FUNCTION teyza_registration.public_whatsapp_reserve(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges c
 WHERE c.phone=p_phone AND c.intake_id<>who AND
 (c.state='verified' OR (c.state IN ('reserved','confirming') AND c.expires_at>clock_timestamp())))
 THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN teyza_registration.twilio_whatsapp_reserve(p_id,p_uid,p_provider,p_subject,p_email,p_phone);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_whatsapp_reserve(uuid,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_whatsapp_reserve(uuid,text,text,text,text,text) TO teyza_public_contact;

CREATE FUNCTION teyza_registration.public_whatsapp_claim(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.twilio_whatsapp_claim(p_id,p_uid,p_provider,p_subject,p_email,p_phone);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_whatsapp_claim(uuid,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_whatsapp_claim(uuid,text,text,text,text,text) TO teyza_public_contact;

CREATE FUNCTION teyza_registration.public_whatsapp_finish(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text,p_verified boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.twilio_whatsapp_finish(p_id,p_uid,p_provider,p_subject,p_email,p_phone,p_verified);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_whatsapp_finish(uuid,text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_whatsapp_finish(uuid,text,text,text,text,text,boolean) TO teyza_public_contact;

CREATE FUNCTION teyza_registration.public_phone_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN jsonb_build_object('status',200,'verified',EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE intake_id=who AND state='verified' AND verification_purpose='primary' AND verification_provider='twilio'),
 'last4',(SELECT right(phone,4) FROM teyza_registration.pilot_phone_challenges WHERE intake_id=who AND state='verified' AND verification_purpose='primary' AND verification_provider='twilio' ORDER BY verified_at DESC LIMIT 1));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_phone_status(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_phone_status(text,text,text,text) TO teyza_public_contact;

CREATE FUNCTION teyza_registration.public_whatsapp_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.pilot_whatsapp_status(p_uid,p_provider,p_subject,p_email);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_whatsapp_status(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_whatsapp_status(text,text,text,text) TO teyza_public_contact;

CREATE FUNCTION teyza_registration.public_whatsapp_save(p_uid text,p_provider text,p_subject text,p_email text,p_choice text,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.pilot_whatsapp_save(p_uid,p_provider,p_subject,p_email,p_choice,p_consent);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_whatsapp_save(text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_whatsapp_save(text,text,text,text,text,boolean) TO teyza_public_contact;
