-- Candidate only. Dedicated initial-password ticket; no account session in URL.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE teyza_agent_assist.native_password_tickets (
 token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
 uid text NOT NULL,
 proof_id uuid NOT NULL UNIQUE REFERENCES teyza_agent_assist.owner_otp_proofs(id),
 phone_hash text NOT NULL CHECK (phone_hash ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz
);
REVOKE ALL ON teyza_agent_assist.native_password_tickets FROM PUBLIC;
CREATE FUNCTION teyza_agent_assist.native_password_ticket_issue(p_hash text,p_uid text,p_proof uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
 INSERT INTO teyza_agent_assist.native_password_tickets(token_hash,uid,proof_id,phone_hash,expires_at)
 SELECT p_hash,b.uid,p.id,b.phone_hash,least(p.expires_at,clock_timestamp()+interval '5 minutes')
 FROM teyza_agent_assist.owner_bindings b
 JOIN teyza_agent_assist.owner_otp_proofs p ON p.uid=b.uid
 WHERE b.uid=p_uid AND b.state='verified_phone' AND p.id=p_proof
 AND p.purpose='initial_password' AND p.consumed_at IS NULL AND p.expires_at>clock_timestamp()
 AND teyza_agent_assist.native_owner_pending(b.uid)
 AND NOT EXISTS(SELECT FROM teyza_agent_assist.owner_credentials c WHERE c.uid=b.uid)
 ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
-- Pilot restriction: an arbitrary ticket cannot select another owner.
CREATE FUNCTION teyza_agent_assist.native_password_ticket_matches(p_hash text,p_phone text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT EXISTS(SELECT FROM teyza_agent_assist.native_password_tickets t
 JOIN teyza_agent_assist.owner_otp_proofs p ON p.id=t.proof_id AND p.uid=t.uid
 WHERE t.token_hash=p_hash AND t.phone_hash=p_phone AND t.consumed_at IS NULL
 AND t.expires_at>clock_timestamp() AND p.consumed_at IS NULL
 AND p.expires_at>clock_timestamp() AND p.purpose='initial_password'
 AND teyza_agent_assist.native_owner_pending(t.uid))
$$;
-- Reserve the established durable per-phone/source/global attempt budget
-- before expensive hashing; return no UID or phone to the caller.
CREATE FUNCTION teyza_agent_assist.native_password_ticket_reserve(p_hash text,p_source text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE t record;
BEGIN
 SELECT * INTO t FROM teyza_agent_assist.native_password_tickets WHERE token_hash=p_hash;
 IF NOT FOUND OR NOT teyza_agent_assist.native_password_ticket_matches(p_hash,t.phone_hash) THEN RETURN false; END IF;
 RETURN teyza_agent_assist.native_owner_login_attempt(t.phone_hash,p_source);
END $$;
-- Initial password creation and ticket consumption share one transaction.
-- The existing initial-password function locks the owner and consumes the
-- exact OTP proof; simultaneous in-page password setup cannot overwrite it.
CREATE FUNCTION teyza_agent_assist.native_password_ticket_redeem(p_hash text,p_algorithm text,p_salt text,p_password_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE t record;
BEGIN
 SELECT * INTO t FROM teyza_agent_assist.native_password_tickets WHERE token_hash=p_hash FOR UPDATE;
 IF NOT FOUND OR NOT teyza_agent_assist.native_password_ticket_matches(p_hash,t.phone_hash) THEN RETURN false; END IF;
 IF NOT teyza_agent_assist.native_owner_password_initial(t.uid,t.proof_id,t.phone_hash,p_algorithm,p_salt,p_password_hash) THEN RETURN false; END IF;
 UPDATE teyza_agent_assist.native_password_tickets SET consumed_at=clock_timestamp() WHERE token_hash=p_hash;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_password_ticket_issue(text,text,uuid),teyza_agent_assist.native_password_ticket_matches(text,text),teyza_agent_assist.native_password_ticket_reserve(text,text),teyza_agent_assist.native_password_ticket_redeem(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_password_ticket_issue(text,text,uuid),teyza_agent_assist.native_password_ticket_matches(text,text),teyza_agent_assist.native_password_ticket_reserve(text,text),teyza_agent_assist.native_password_ticket_redeem(text,text,text,text) TO teyza_agent_native;
COMMIT;
