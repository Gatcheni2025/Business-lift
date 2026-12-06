-- Private, additive WhatsApp contact preference and purpose-bound SMS proof.
-- Does not register businesses, send Meta messages, grant marketing consent,
-- change previous proofs or reset the shared SMS budget.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR
 to_regprocedure('teyza_registration.twilio_phone_reserve(uuid,text,text,text,text,text)') IS NULL
 THEN RAISE EXCEPTION 'Installed Twilio pilot required'; END IF;
END $guard$;
ALTER TABLE teyza_registration.pilot_phone_challenges
 ADD COLUMN verification_purpose text NOT NULL DEFAULT 'primary'
 CHECK(verification_purpose IN ('primary','whatsapp')),
 ADD CONSTRAINT whatsapp_twilio_only CHECK(verification_purpose='primary' OR verification_provider='twilio');
CREATE TABLE teyza_registration.pilot_whatsapp_preferences (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 choice text NOT NULL CHECK(choice IN ('same','different','none')),
 primary_proof_id uuid NOT NULL REFERENCES teyza_registration.pilot_phone_challenges(id) ON DELETE RESTRICT,
 secondary_proof_id uuid REFERENCES teyza_registration.pilot_phone_challenges(id) ON DELETE RESTRICT,
 service_contact_consent boolean NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((choice='different')=(secondary_proof_id IS NOT NULL)),
 CHECK(choice<>'none' OR NOT service_contact_consent),
 CHECK(secondary_proof_id IS DISTINCT FROM primary_proof_id)
);
REVOKE ALL ON TABLE teyza_registration.pilot_whatsapp_preferences FROM PUBLIC;
-- A secondary verification must never replace the primary proof in status.
CREATE OR REPLACE FUNCTION teyza_registration.pilot_phone_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; tail text;
BEGIN
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT right(phone,4) INTO tail FROM teyza_registration.pilot_phone_challenges
 WHERE intake_id=who AND state='verified' AND verification_purpose='primary' ORDER BY verified_at DESC LIMIT 1;
 RETURN jsonb_build_object('status',200,'verified',tail IS NOT NULL,'last4',tail);
END $fn$;
-- Existing primary wrappers cannot claim or complete a secondary proof.
CREATE OR REPLACE FUNCTION teyza_registration.twilio_phone_claim(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE id=p_id AND verification_provider='twilio' AND verification_purpose='primary')
 THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN teyza_registration.pilot_phone_claim(p_id,p_uid,p_provider,p_subject,p_email,p_phone);
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.twilio_phone_finish(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text,p_verified boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE id=p_id AND verification_provider='twilio' AND verification_purpose='primary')
 THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN teyza_registration.pilot_phone_finish(p_id,p_uid,p_provider,p_subject,p_email,p_phone,p_verified);
END $fn$;
CREATE FUNCTION teyza_registration.twilio_whatsapp_reserve(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; main_phone text; now_at timestamptz; expiry timestamptz;
BEGIN
 IF p_id IS NULL OR p_phone IS NULL OR p_phone !~ '^[+]27[1-9][0-9]{8}$' THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT phone INTO main_phone FROM teyza_registration.pilot_phone_challenges
 WHERE intake_id=who AND state='verified' AND verification_purpose='primary' AND verification_provider='twilio'
 ORDER BY verified_at DESC LIMIT 1;
 IF main_phone IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF main_phone=p_phone OR EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges
 WHERE intake_id=who AND state='verified' AND verification_purpose='whatsapp')
 THEN RETURN jsonb_build_object('status',409); END IF;
 now_at:=clock_timestamp();
 IF (SELECT count(*) FROM teyza_registration.pilot_phone_challenges WHERE created_at>now_at-interval '24 hours')>=10
 OR (SELECT count(*) FROM teyza_registration.pilot_phone_challenges WHERE (intake_id=who OR phone=p_phone) AND created_at>now_at-interval '24 hours')>=3
 OR EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE (intake_id=who OR phone=p_phone) AND created_at>now_at-interval '60 seconds')
 THEN RETURN jsonb_build_object('status',429); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE intake_id=who AND state IN ('reserved','confirming') AND expires_at>now_at)
 THEN RETURN jsonb_build_object('status',409); END IF;
 expiry:=now_at+interval '5 minutes';
 INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at,verification_provider,consent_recorded_at,verification_purpose)
 VALUES(p_id,who,p_phone,'reserved',now_at,expiry,'twilio',now_at,'whatsapp');
 RETURN jsonb_build_object('status',200,'expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint);
END $fn$;
CREATE FUNCTION teyza_registration.twilio_whatsapp_claim(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE id=p_id AND verification_provider='twilio' AND verification_purpose='whatsapp')
 THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN teyza_registration.pilot_phone_claim(p_id,p_uid,p_provider,p_subject,p_email,p_phone);
END $fn$;
CREATE FUNCTION teyza_registration.twilio_whatsapp_finish(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text,p_verified boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE id=p_id AND verification_provider='twilio' AND verification_purpose='whatsapp')
 THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN teyza_registration.pilot_phone_finish(p_id,p_uid,p_provider,p_subject,p_email,p_phone,p_verified);
END $fn$;
CREATE FUNCTION teyza_registration.pilot_whatsapp_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; main_row teyza_registration.pilot_phone_challenges%ROWTYPE; second_row teyza_registration.pilot_phone_challenges%ROWTYPE; pref teyza_registration.pilot_whatsapp_preferences%ROWTYPE;
BEGIN
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO main_row FROM teyza_registration.pilot_phone_challenges
 WHERE intake_id=who AND state='verified' AND verification_purpose='primary' AND verification_provider='twilio' ORDER BY verified_at DESC LIMIT 1;
 IF main_row.id IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO second_row FROM teyza_registration.pilot_phone_challenges
 WHERE intake_id=who AND state='verified' AND verification_purpose='whatsapp' AND verification_provider='twilio' AND phone<>main_row.phone ORDER BY verified_at DESC LIMIT 1;
 SELECT * INTO pref FROM teyza_registration.pilot_whatsapp_preferences WHERE intake_id=who;
 IF pref.intake_id IS NOT NULL AND (pref.primary_proof_id IS DISTINCT FROM main_row.id OR
 (pref.choice='different' AND pref.secondary_proof_id IS DISTINCT FROM second_row.id)) THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'primaryLast4',right(main_row.phone,4),'secondaryLast4',right(second_row.phone,4),
 'choice',pref.choice,'serviceContactConsent',coalesce(pref.service_contact_consent,false));
END $fn$;
CREATE FUNCTION teyza_registration.pilot_whatsapp_save(p_uid text,p_provider text,p_subject text,p_email text,p_choice text,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; main_row teyza_registration.pilot_phone_challenges%ROWTYPE; second_id uuid;
BEGIN
 IF p_choice IS NULL OR p_choice NOT IN ('same','different','none') OR p_consent IS NULL OR (p_choice='none' AND p_consent)
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO main_row FROM teyza_registration.pilot_phone_challenges
 WHERE intake_id=who AND state='verified' AND verification_purpose='primary' AND verification_provider='twilio' ORDER BY verified_at DESC LIMIT 1;
 IF main_row.id IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_choice='different' THEN
 SELECT id INTO second_id FROM teyza_registration.pilot_phone_challenges WHERE intake_id=who AND state='verified' AND verification_provider='twilio'
 AND verification_purpose='whatsapp' AND phone<>main_row.phone ORDER BY verified_at DESC LIMIT 1;
 IF second_id IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 INSERT INTO teyza_registration.pilot_whatsapp_preferences(intake_id,choice,primary_proof_id,secondary_proof_id,service_contact_consent)
 VALUES(who,p_choice,main_row.id,second_id,p_consent)
 ON CONFLICT(intake_id) DO UPDATE SET choice=EXCLUDED.choice,primary_proof_id=EXCLUDED.primary_proof_id,secondary_proof_id=EXCLUDED.secondary_proof_id,
 service_contact_consent=EXCLUDED.service_contact_consent,recorded_at=clock_timestamp();
 RETURN teyza_registration.pilot_whatsapp_status(p_uid,p_provider,p_subject,p_email);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.twilio_whatsapp_reserve(uuid,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.twilio_whatsapp_claim(uuid,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.twilio_whatsapp_finish(uuid,text,text,text,text,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.pilot_whatsapp_status(text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.pilot_whatsapp_save(text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.twilio_whatsapp_reserve(uuid,text,text,text,text,text) TO teyza_registration_intake;
GRANT EXECUTE ON FUNCTION teyza_registration.twilio_whatsapp_claim(uuid,text,text,text,text,text) TO teyza_registration_intake;
GRANT EXECUTE ON FUNCTION teyza_registration.twilio_whatsapp_finish(uuid,text,text,text,text,text,boolean) TO teyza_registration_intake;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_whatsapp_status(text,text,text,text) TO teyza_registration_intake;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_whatsapp_save(text,text,text,text,text,boolean) TO teyza_registration_intake;
