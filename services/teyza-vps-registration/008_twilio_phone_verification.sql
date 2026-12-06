-- Preserve all historical reservations and verified proofs. Do not reset
-- the daily quota, or relabel a Firebase challenge as Twilio.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR
    to_regclass('teyza_registration.pilot_phone_challenges') IS NULL OR
    to_regprocedure('teyza_registration.pilot_phone_reserve(uuid,text,text,text,text,text)') IS NULL OR
    NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_registration_intake')
 THEN RAISE EXCEPTION 'Existing SMS pilot migration required'; END IF;
END $guard$;
ALTER TABLE teyza_registration.pilot_phone_challenges
 ADD COLUMN verification_provider text NOT NULL DEFAULT 'firebase'
   CHECK(verification_provider IN ('firebase','twilio')),
 ADD COLUMN consent_recorded_at timestamptz,
 ADD CONSTRAINT pilot_twilio_consent_required CHECK(
   verification_provider<>'twilio' OR consent_recorded_at IS NOT NULL);
CREATE FUNCTION teyza_registration.twilio_phone_reserve(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE result jsonb;
BEGIN
 result:=teyza_registration.pilot_phone_reserve(p_id,p_uid,p_provider,p_subject,p_email,p_phone);
 IF result->>'status'='200' THEN
   UPDATE teyza_registration.pilot_phone_challenges SET verification_provider='twilio',
     consent_recorded_at=clock_timestamp() WHERE id=p_id;
 END IF;
 RETURN result;
END $fn$;
CREATE FUNCTION teyza_registration.twilio_phone_claim(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE id=p_id AND verification_provider='twilio')
 THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN teyza_registration.pilot_phone_claim(p_id,p_uid,p_provider,p_subject,p_email,p_phone);
END $fn$;
CREATE FUNCTION teyza_registration.twilio_phone_finish(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text,p_verified boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE id=p_id AND verification_provider='twilio')
 THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN teyza_registration.pilot_phone_finish(p_id,p_uid,p_provider,p_subject,p_email,p_phone,p_verified);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.twilio_phone_reserve(uuid,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.twilio_phone_claim(uuid,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.twilio_phone_finish(uuid,text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.twilio_phone_reserve(uuid,text,text,text,text,text) TO teyza_registration_intake;
GRANT EXECUTE ON FUNCTION teyza_registration.twilio_phone_claim(uuid,text,text,text,text,text) TO teyza_registration_intake;
GRANT EXECUTE ON FUNCTION teyza_registration.twilio_phone_finish(uuid,text,text,text,text,text,boolean) TO teyza_registration_intake;
-- Retire direct access to the former provider's write functions. They remain
-- internal implementation helpers. Status can still resume genuine old proofs.
REVOKE EXECUTE ON FUNCTION teyza_registration.pilot_phone_reserve(uuid,text,text,text,text,text) FROM teyza_registration_intake;
REVOKE EXECUTE ON FUNCTION teyza_registration.pilot_phone_claim(uuid,text,text,text,text,text) FROM teyza_registration_intake;
REVOKE EXECUTE ON FUNCTION teyza_registration.pilot_phone_finish(uuid,text,text,text,text,text,boolean) FROM teyza_registration_intake;
