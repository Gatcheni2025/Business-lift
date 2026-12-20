BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
ALTER TABLE teyza_agent_assist.cases ADD COLUMN IF NOT EXISTS sms_fallback_requested_at timestamptz;
CREATE OR REPLACE FUNCTION teyza_agent_assist.native_case_sms_reserve(p_token text,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE c teyza_agent_assist.cases%ROWTYPE; q uuid:=gen_random_uuid();
BEGIN
 IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 -- Atomic single resend; share the existing OTP verification claim lock.
 UPDATE teyza_agent_assist.cases SET sms_fallback_requested_at=clock_timestamp(),claim_id=q,claimed_at=clock_timestamp()
 WHERE token_hash=p_token AND phone_hash=p_hash AND owner_uid IS NULL
 AND challenge_id IS NOT NULL AND attempts<5 AND sms_fallback_requested_at IS NULL
 AND details->>'ownerPermission'='true' AND created_at<=clock_timestamp()-interval '60 seconds'
 AND expires_at>clock_timestamp()+interval '45 seconds'
 AND (claim_id IS NULL OR claimed_at<clock_timestamp()-interval '45 seconds')
 AND teyza_agent_assist.native_agent_eligible(agent_uid)
 RETURNING * INTO c;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('id',c.id,'claimId',q);
END $$;
CREATE OR REPLACE FUNCTION teyza_agent_assist.native_case_sms_finish(p_id uuid,p_claim uuid,p_challenge text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF p_challenge IS NULL OR p_challenge !~ '^VE[0-9a-fA-F]{32}$' THEN RETURN false; END IF;
 UPDATE teyza_agent_assist.cases SET challenge_id=p_challenge,claim_id=NULL,claimed_at=NULL
 WHERE id=p_id AND claim_id=p_claim AND owner_uid IS NULL AND sms_fallback_requested_at IS NOT NULL
 AND claimed_at>clock_timestamp()-interval '45 seconds' AND expires_at>clock_timestamp()
 AND teyza_agent_assist.native_agent_eligible(agent_uid);
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_case_sms_reserve(text,text),teyza_agent_assist.native_case_sms_finish(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_case_sms_reserve(text,text),teyza_agent_assist.native_case_sms_finish(uuid,uuid,text) TO teyza_agent_native;
-- Live preflight may run this entire transaction with ROLLBACK instead of COMMIT.
SET LOCAL ROLE teyza_agent_native;
DO $$ BEGIN
 IF teyza_agent_assist.native_case_sms_reserve('invalid','invalid') IS NOT NULL
 OR teyza_agent_assist.native_case_sms_finish(NULL,NULL,'invalid') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'Manual SMS denial failed'; END IF;
END $$;
RESET ROLE;
COMMIT;
