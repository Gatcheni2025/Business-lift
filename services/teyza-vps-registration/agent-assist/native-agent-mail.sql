-- One delivery reservation per hashed setup invitation. No clear-text URL,
-- email body or credential is stored here. Existing Zoho outreach queue,
-- sender account and provider credentials are untouched.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_agent_assist,pg_temp;
CREATE TABLE teyza_agent_assist.native_agent_invite_deliveries(
 token_hash text PRIMARY KEY REFERENCES teyza_agent_assist.native_agent_invites(token_hash),
 state text NOT NULL DEFAULT 'submitting' CHECK(state IN ('submitting','accepted','unconfirmed')),
 attempted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 CHECK((state='submitting')=(finished_at IS NULL))
);
REVOKE ALL ON teyza_agent_assist.native_agent_invite_deliveries FROM PUBLIC;
CREATE FUNCTION teyza_agent_assist.native_agent_invite_claim_delivery(p_hash text,p_email text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_email IS NULL OR length(p_email)>254 THEN RETURN false; END IF;
 -- Lock the profile before the invitation to match issuance/redeem order.
 PERFORM 1 FROM teyza_agent_assist.agent_profiles a JOIN teyza_agent_assist.native_agent_invites i ON i.agent_id=a.id
 WHERE i.token_hash=p_hash AND a.email=p_email AND a.state='awaiting_password_setup' AND a.auth_uid IS NULL FOR UPDATE OF a;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM teyza_agent_assist.native_agent_invites i
 WHERE i.token_hash=p_hash AND i.email=p_email AND i.revoked_at IS NULL AND i.consumed_at IS NULL
 AND i.expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO teyza_agent_assist.native_agent_invite_deliveries(token_hash) VALUES(p_hash) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
CREATE FUNCTION teyza_agent_assist.native_agent_invite_finish_delivery(p_hash text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('accepted','unconfirmed') THEN RETURN false; END IF;
 UPDATE teyza_agent_assist.native_agent_invite_deliveries SET state=p_state,finished_at=clock_timestamp()
 WHERE token_hash=p_hash AND state='submitting';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_agent_invite_claim_delivery(text,text),teyza_agent_assist.native_agent_invite_finish_delivery(text,text) FROM PUBLIC;
COMMIT;
