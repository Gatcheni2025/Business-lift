-- Public real-evidence integration. Existing synthetic and private pilot functions remain unchanged.
-- Apply transactionally after 016 and 017. No login or runtime activation in this migration.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff'
 OR to_regclass('teyza_registration.public_contact_admissions') IS NULL
 OR to_regclass('teyza_registration.real_business_attestations') IS NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_public_evidence')
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_real_review' AND NOT rolcanlogin)
 THEN RAISE EXCEPTION 'Expected staged registration roles and genuine declaration storage'; END IF;
END $guard$;
CREATE ROLE teyza_public_evidence NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
ALTER ROLE teyza_public_evidence SET statement_timeout='8s';
GRANT CONNECT ON DATABASE teyza_staff TO teyza_public_evidence;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_public_evidence;
GRANT EXECUTE ON FUNCTION teyza_registration.public_contact_admitted(text,text,text,text) TO teyza_public_evidence;

-- Only owner-bound real documents; never accept a client-chosen intake ID.

CREATE FUNCTION teyza_registration.public_real_attestation_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email) IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.real_attestation_status(p_uid,p_provider,p_subject,p_email);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_real_attestation_status(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_real_attestation_status(text,text,text,text) TO teyza_public_evidence;

CREATE FUNCTION teyza_registration.public_real_attestation_save(p_uid text,p_provider text,p_subject text,p_email text,p_id uuid,p_details jsonb,p_notice text,p_genuine boolean,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email) IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.real_attestation_save(p_uid,p_provider,p_subject,p_email,p_id,p_details,p_notice,p_genuine,p_consent);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_real_attestation_save(text,text,text,text,uuid,jsonb,text,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_real_attestation_save(text,text,text,text,uuid,jsonb,text,boolean,boolean) TO teyza_public_evidence;

CREATE FUNCTION teyza_registration.public_real_capture_withdraw(p_uid text,p_provider text,p_subject text,p_email text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email) IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.real_capture_withdraw(p_uid,p_provider,p_subject,p_email,p_confirm);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_real_capture_withdraw(text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_real_capture_withdraw(text,text,text,text,boolean) TO teyza_public_evidence;

CREATE FUNCTION teyza_registration.public_real_evidence_context(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email) IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_real_evidence_context(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_real_evidence_context(text,text,text,text) TO teyza_public_evidence;

CREATE FUNCTION teyza_registration.public_real_evidence_save(p_uid text,p_provider text,p_subject text,p_email text,p_context text,p_asset uuid,p_slot text,p_kind text,p_iv bytea,p_tag bytea,p_cipher bytea,p_key_version integer,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email) IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.real_evidence_save(p_uid,p_provider,p_subject,p_email,p_context,p_asset,p_slot,p_kind,p_iv,p_tag,p_cipher,p_key_version,p_consent);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_real_evidence_save(text,text,text,text,text,uuid,text,text,bytea,bytea,bytea,integer,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_real_evidence_save(text,text,text,text,text,uuid,text,text,bytea,bytea,bytea,integer,boolean) TO teyza_public_evidence;

CREATE FUNCTION teyza_registration.public_real_location_save(p_uid text,p_provider text,p_subject text,p_email text,p_context text,p_ids uuid[],p_location jsonb,p_kind text,p_place text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email) IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.real_location_save(p_uid,p_provider,p_subject,p_email,p_context,p_ids,p_location,p_kind,p_place);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_real_location_save(text,text,text,text,text,uuid[],jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_real_location_save(text,text,text,text,text,uuid[],jsonb,text,text) TO teyza_public_evidence;

CREATE FUNCTION teyza_registration.public_real_review_submit(p_uid text,p_provider text,p_subject text,p_email text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email) IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.real_review_submit(p_uid,p_provider,p_subject,p_email,p_confirm);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_real_review_submit(text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_real_review_submit(text,text,text,text,boolean) TO teyza_public_evidence;

CREATE FUNCTION teyza_registration.public_real_review_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email) IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.real_review_status(p_uid,p_provider,p_subject,p_email);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_real_review_status(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_real_review_status(text,text,text,text) TO teyza_public_evidence;

-- The isolated review role can use only the session-checked, audited review functions.
-- It stays NOLOGIN and has no direct table access or final business approval grant.
GRANT EXECUTE ON FUNCTION teyza_registration.real_attestation_queue(bytea) TO teyza_real_review;
GRANT EXECUTE ON FUNCTION teyza_registration.real_capture_grant(bytea,uuid,uuid,boolean) TO teyza_real_review;
GRANT EXECUTE ON FUNCTION teyza_registration.real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text) TO teyza_real_review;
