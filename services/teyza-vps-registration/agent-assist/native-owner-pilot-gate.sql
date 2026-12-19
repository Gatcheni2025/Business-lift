BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
-- These lookups return only a boolean for an exact private token digest,
-- agent and phone digest. No table grants or identity/payment changes.
CREATE FUNCTION teyza_agent_assist.native_pilot_case_matches(p_token text,p_agent text,p_hash text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM teyza_agent_assist.cases
 WHERE token_hash=p_token AND agent_uid=p_agent AND phone_hash=p_hash
 AND challenge_id IS NOT NULL AND owner_uid IS NULL AND expires_at>statement_timestamp())
$$;
CREATE FUNCTION teyza_agent_assist.native_pilot_otp_matches(p_token text,p_hash text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM teyza_agent_assist.owner_login_challenges
 WHERE token_hash=p_token AND phone_hash=p_hash AND challenge_id IS NOT NULL
 AND uid IS NOT NULL AND consumed_at IS NULL AND expires_at>statement_timestamp())
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_pilot_case_matches(text,text,text),teyza_agent_assist.native_pilot_otp_matches(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_pilot_case_matches(text,text,text),teyza_agent_assist.native_pilot_otp_matches(text,text) TO teyza_agent_native;
COMMIT;
