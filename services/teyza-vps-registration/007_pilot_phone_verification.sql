-- Additive, invitation-only SMS proof storage. No application approval,
-- canonical account creation, business entitlement or billing changes.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR
    to_regclass('teyza_registration.owner_intake') IS NULL OR
    NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_registration_intake')
 THEN RAISE EXCEPTION 'Installed private identity pilot required'; END IF;
END $guard$;
CREATE TABLE teyza_registration.pilot_phone_challenges (
 id uuid PRIMARY KEY,
 intake_id uuid NOT NULL REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 phone text NOT NULL CHECK(phone ~ '^[+]27[1-9][0-9]{8}$'),
 state text NOT NULL CHECK(state IN ('reserved','confirming','verified','failed')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 verified_at timestamptz,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '5 minutes'),
 CHECK((state='verified' AND verified_at IS NOT NULL AND verified_at<expires_at)
    OR (state<>'verified' AND verified_at IS NULL))
);
CREATE INDEX pilot_phone_intake_time ON teyza_registration.pilot_phone_challenges(intake_id,created_at);
CREATE INDEX pilot_phone_number_time ON teyza_registration.pilot_phone_challenges(phone,created_at);
REVOKE ALL ON TABLE teyza_registration.pilot_phone_challenges FROM PUBLIC;
-- No SMS session, OTP, CAPTCHA or provider credential is stored here.
-- The trusted service has only narrow EXECUTE grants, never table access.
CREATE FUNCTION teyza_registration.pilot_phone_intake(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS uuid LANGUAGE sql STABLE
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp
AS $fn$
 SELECT intake_id FROM teyza_registration.owner_intake
 WHERE auth_project='business-lift-3c19c' AND auth_uid=p_uid
 AND provider_id=p_provider AND provider_subject=p_subject
 AND lower(btrim(verified_email))=lower(btrim(p_email))
 AND state='pending_identity_review'
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.pilot_phone_intake(text,text,text,text) FROM PUBLIC;

CREATE FUNCTION teyza_registration.pilot_phone_reserve(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp
AS $fn$
DECLARE who uuid; now_at timestamptz; expiry timestamptz;
BEGIN
 IF p_id IS NULL OR p_phone IS NULL OR p_phone !~ '^[+]27[1-9][0-9]{8}$'
 THEN RETURN jsonb_build_object('status',400); END IF;
 -- Durable pilot-wide quota: even a restart cannot reset the send budget.
 -- Lock serializes all reservations, including concurrent requests.
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 now_at:=clock_timestamp();
 IF EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE intake_id=who AND state='verified')
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF (SELECT count(*) FROM teyza_registration.pilot_phone_challenges WHERE created_at>now_at-interval '24 hours')>=10
 OR (SELECT count(*) FROM teyza_registration.pilot_phone_challenges WHERE (intake_id=who OR phone=p_phone) AND created_at>now_at-interval '24 hours')>=3
 OR EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE (intake_id=who OR phone=p_phone) AND created_at>now_at-interval '60 seconds')
 THEN RETURN jsonb_build_object('status',429); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.pilot_phone_challenges WHERE intake_id=who AND state IN ('reserved','confirming') AND expires_at>now_at)
 THEN RETURN jsonb_build_object('status',409); END IF;
 expiry:=now_at+interval '5 minutes';
 INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at)
 VALUES(p_id,who,p_phone,'reserved',now_at,expiry);
 RETURN jsonb_build_object('status',200,'expiresAt',floor(extract(epoch FROM expiry)*1000)::bigint);
END $fn$;

CREATE FUNCTION teyza_registration.pilot_phone_claim(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp
AS $fn$
DECLARE who uuid; changed integer;
BEGIN
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 UPDATE teyza_registration.pilot_phone_challenges SET state='confirming'
 WHERE id=p_id AND intake_id=who AND phone=p_phone AND state='reserved' AND expires_at>clock_timestamp();
 GET DIAGNOSTICS changed=ROW_COUNT;
 RETURN jsonb_build_object('status',CASE WHEN changed=1 THEN 200 ELSE 409 END);
END $fn$;

CREATE FUNCTION teyza_registration.pilot_phone_finish(p_id uuid,p_uid text,p_provider text,p_subject text,p_email text,p_phone text,p_verified boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp
AS $fn$
DECLARE who uuid; changed integer; now_at timestamptz;
BEGIN
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 now_at:=clock_timestamp();
 IF p_verified IS TRUE THEN
   UPDATE teyza_registration.pilot_phone_challenges SET state='verified',verified_at=now_at
   WHERE id=p_id AND intake_id=who AND phone=p_phone AND state='confirming' AND expires_at>now_at;
 ELSE
   UPDATE teyza_registration.pilot_phone_challenges SET state='failed'
   WHERE id=p_id AND intake_id=who AND phone=p_phone AND state IN ('reserved','confirming');
 END IF;
 GET DIAGNOSTICS changed=ROW_COUNT;
 RETURN jsonb_build_object('status',CASE WHEN changed=1 THEN 200 ELSE 409 END);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.pilot_phone_reserve(uuid,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.pilot_phone_claim(uuid,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.pilot_phone_finish(uuid,text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_phone_reserve(uuid,text,text,text,text,text) TO teyza_registration_intake;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_phone_claim(uuid,text,text,text,text,text) TO teyza_registration_intake;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_phone_finish(uuid,text,text,text,text,text,boolean) TO teyza_registration_intake;
-- The current Admin queue is still read-only. No new staff permissions.

-- Resume a verified phone step without creating another SMS reservation.
CREATE FUNCTION teyza_registration.pilot_phone_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp
AS $fn$
DECLARE who uuid; tail text;
BEGIN
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT right(phone,4) INTO tail FROM teyza_registration.pilot_phone_challenges
 WHERE intake_id=who AND state='verified' ORDER BY verified_at DESC LIMIT 1;
 RETURN jsonb_build_object('status',200,'verified',tail IS NOT NULL,'last4',tail);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.pilot_phone_status(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_phone_status(text,text,text,text) TO teyza_registration_intake;
