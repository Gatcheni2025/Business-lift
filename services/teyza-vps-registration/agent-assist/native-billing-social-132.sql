-- Only a password-backed approved native owner can create/consume a billing
-- provider challenge. Provider verification happens in the payment runtime.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE teyza_agent_assist.native_billing_social_challenges(
 nonce_hash text PRIMARY KEY CHECK(nonce_hash~'^[0-9a-f]{64}$'),
 session_hash text NOT NULL CHECK(session_hash~'^[0-9a-f]{64}$'),
 uid text NOT NULL REFERENCES teyza_agent_assist.owner_bindings(uid),
 provider text NOT NULL CHECK(provider IN ('google','apple')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 used_at timestamptz,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '10 minutes')
);
CREATE INDEX native_billing_social_uid_idx ON teyza_agent_assist.native_billing_social_challenges(uid,created_at);
ALTER TABLE teyza_agent_assist.native_billing_challenges ADD COLUMN proof_method text NOT NULL DEFAULT 'email'
 CHECK(proof_method IN ('email','google','apple'));
REVOKE ALL ON teyza_agent_assist.native_billing_social_challenges FROM PUBLIC;
CREATE FUNCTION teyza_registration.native_billing_social_begin_route(p_hash text,p_provider text,p_nonce text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE who text; reg text;
BEGIN
 who:=teyza_agent_assist.native_commerce_owner(p_hash);
 IF who IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 IF p_provider IS NULL OR p_provider NOT IN ('google','apple') OR p_nonce IS NULL OR p_nonce!~'^[0-9a-f]{64}$'
 THEN RETURN jsonb_build_object('status',400); END IF;
 reg:=teyza_agent_assist.native_commerce_registration(who);
 IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-native-billing:'||who,0));
 IF EXISTS(SELECT FROM teyza_agent_assist.native_billing_contacts WHERE uid=who)
 OR EXISTS(SELECT FROM teyza_registration.commerce_selling_subscriptions WHERE registration_id=reg)
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF (SELECT count(*) FROM teyza_agent_assist.native_billing_social_challenges WHERE uid=who AND created_at>clock_timestamp()-interval '1 hour')>=5
 THEN RETURN jsonb_build_object('status',429); END IF;
 INSERT INTO teyza_agent_assist.native_billing_social_challenges(nonce_hash,session_hash,uid,provider,expires_at)
 VALUES(p_nonce,p_hash,who,p_provider,clock_timestamp()+interval '8 minutes');
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $$;
CREATE FUNCTION teyza_registration.native_billing_social_context_route(p_hash text,p_provider text,p_nonce text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE who text; issued bigint;
BEGIN
 who:=teyza_agent_assist.native_commerce_owner(p_hash);
 IF who IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 IF teyza_agent_assist.native_commerce_registration(who) IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT floor(extract(epoch from created_at))::bigint INTO issued FROM teyza_agent_assist.native_billing_social_challenges
 WHERE nonce_hash=p_nonce AND session_hash=p_hash AND uid=who AND provider=p_provider AND used_at IS NULL AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'issuedAt',issued));
END $$;
CREATE FUNCTION teyza_registration.native_billing_social_finish_route(p_hash text,p_provider text,p_nonce text,p_email text,p_proof text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE who text; r jsonb;
BEGIN
 who:=teyza_agent_assist.native_commerce_owner(p_hash);
 IF who IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-native-billing:'||who,0));
 r:=teyza_registration.native_billing_social_context_route(p_hash,p_provider,p_nonce);
 IF (r->>'status') IS DISTINCT FROM '200' THEN RETURN r; END IF;
 -- Reuse existing unique email, eligibility, finance, session and rate limits.
 -- Both calls happen inside a single transaction, and no email is sent.
 r:=teyza_agent_assist.native_billing_begin(p_hash,p_email,p_proof);
 IF (r->>'status') IS DISTINCT FROM '200' THEN RETURN r; END IF;
 r:=teyza_agent_assist.native_billing_confirm(p_hash,p_proof);
 IF (r->>'status') IS DISTINCT FROM '200' THEN
  -- Revoke our unconfirmed proof so it cannot be repurposed as a mail token.
  UPDATE teyza_agent_assist.native_billing_challenges SET revoked_at=clock_timestamp()
  WHERE token_hash=p_proof AND uid=who AND consumed_at IS NULL;
  RETURN r;
 END IF;
 UPDATE teyza_agent_assist.native_billing_challenges SET proof_method=p_provider
 WHERE token_hash=p_proof AND uid=who;
 UPDATE teyza_agent_assist.native_billing_social_challenges SET used_at=clock_timestamp()
 WHERE nonce_hash=p_nonce AND session_hash=p_hash AND uid=who;
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION teyza_registration.native_billing_social_begin_route(text,text,text),
 teyza_registration.native_billing_social_context_route(text,text,text),
 teyza_registration.native_billing_social_finish_route(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.native_billing_social_begin_route(text,text,text),
 teyza_registration.native_billing_social_context_route(text,text,text),
 teyza_registration.native_billing_social_finish_route(text,text,text,text,text) TO teyza_commerce_payment;
DO $$ BEGIN
 IF has_schema_privilege('teyza_commerce_payment','teyza_agent_assist','USAGE')
 OR has_table_privilege('teyza_commerce_payment','teyza_agent_assist.native_billing_social_challenges','SELECT,INSERT,UPDATE,DELETE')
 OR has_function_privilege('teyza_agent_mail_native','teyza_registration.native_billing_social_finish_route(text,text,text,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Native social billing ACL boundary failed'; END IF;
END $$;
SET LOCAL ROLE teyza_commerce_payment;
DO $$ BEGIN
 IF (teyza_registration.native_billing_social_begin_route(repeat('0',64),'google',repeat('1',64))->>'status') IS DISTINCT FROM '401'
 OR (teyza_registration.native_billing_social_context_route(repeat('0',64),'apple',repeat('1',64))->>'status') IS DISTINCT FROM '401'
 OR (teyza_registration.native_billing_social_finish_route(repeat('0',64),'google',repeat('1',64),'fixture@example.invalid',repeat('2',64))->>'status') IS DISTINCT FROM '401'
 THEN RAISE EXCEPTION 'Native social billing anonymous denial failed'; END IF;
END $$;
RESET ROLE;
COMMIT;
