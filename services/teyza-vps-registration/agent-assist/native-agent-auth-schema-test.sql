\set ON_ERROR_STOP on
-- Run in the disposable fixture database after native-session-schema-test.
\ir native-agent-auth.sql
BEGIN;
DO $$
DECLARE ai uuid:=gen_random_uuid(); uid text; r jsonb; h text:=repeat('d',64); i integer;
BEGIN
 INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by)
 VALUES(ai,'Native Agent Fixture','native-agent@example.invalid',repeat('e',64),'0003','KwaZulu-Natal','Durban','fixture-admin');
 uid:='teyza-native-agent-'||ai::text;
 IF (teyza_agent_assist.admin_issue_native_agent_invite(decode(repeat('00',32),'hex'),ai,h)->>'status') IS DISTINCT FROM '403' THEN RAISE EXCEPTION 'Unauthorised invite accepted'; END IF;
 r:=teyza_agent_assist.admin_issue_native_agent_invite(decode(repeat('ab',32),'hex'),ai,h);
 IF r->>'status' IS DISTINCT FROM '201' OR r->>'email' IS DISTINCT FROM 'native-agent@example.invalid' THEN RAISE EXCEPTION 'Admin invite failed'; END IF;
 IF (teyza_agent_assist.admin_issue_native_agent_invite(decode(repeat('ab',32),'hex'),ai,repeat('f',64))->>'status') IS DISTINCT FROM '429' THEN RAISE EXCEPTION 'Invite resend not limited'; END IF;
 IF teyza_agent_assist.native_agent_redeem(h,'other@example.invalid','scrypt-32768-8-3-v1',repeat('a',32),repeat('b',64)) THEN RAISE EXCEPTION 'Wrong email accepted'; END IF;
 IF teyza_agent_assist.native_agent_redeem(repeat('0',64),'native-agent@example.invalid','scrypt-32768-8-3-v1',repeat('a',32),repeat('b',64)) THEN RAISE EXCEPTION 'Wrong invite accepted'; END IF;
 IF NOT teyza_agent_assist.native_agent_redeem(h,'native-agent@example.invalid','scrypt-32768-8-3-v1',repeat('a',32),repeat('b',64)) THEN RAISE EXCEPTION 'Private invite redemption failed'; END IF;
 IF teyza_agent_assist.native_agent_redeem(h,'native-agent@example.invalid','scrypt-32768-8-3-v1',repeat('c',32),repeat('d',64)) THEN RAISE EXCEPTION 'Replayed invite accepted'; END IF;
 IF NOT teyza_agent_assist.native_agent_eligible(uid) OR (teyza_agent_assist.native_agent_login_lookup('native-agent@example.invalid')->>'uid') IS DISTINCT FROM uid THEN RAISE EXCEPTION 'Native agent not eligible'; END IF;
 IF NOT teyza_agent_assist.native_agent_session_issue(uid,1,repeat('9',64)) OR NOT teyza_agent_assist.native_agent_session_issue(uid,1,repeat('8',64)) THEN RAISE EXCEPTION 'Native agent session issuance failed'; END IF;
 IF (teyza_agent_assist.native_agent_session_find(repeat('9',64))->>'uid') IS DISTINCT FROM uid THEN RAISE EXCEPTION 'Native session lookup failed'; END IF;
 IF NOT teyza_agent_assist.native_agent_session_revoke(repeat('9',64)) THEN RAISE EXCEPTION 'Native session revoke failed'; END IF;
 IF teyza_agent_assist.native_agent_session_find(repeat('9',64)) IS NOT NULL THEN RAISE EXCEPTION 'Revoked session still available'; END IF;
 UPDATE teyza_agent_assist.agent_profiles SET state='suspended' WHERE id=ai;
 IF teyza_agent_assist.native_agent_session_find(repeat('8',64)) IS NOT NULL OR teyza_agent_assist.native_agent_eligible(uid) OR teyza_agent_assist.native_agent_login_lookup('native-agent@example.invalid') IS NOT NULL THEN RAISE EXCEPTION 'Suspended agent still active'; END IF;
 FOR i IN 1..5 LOOP
 IF NOT teyza_agent_assist.native_agent_reserve_attempt('login',repeat('1',64),repeat('2',64)) THEN RAISE EXCEPTION 'Unexpected attempt denial'; END IF;
 END LOOP;
 IF teyza_agent_assist.native_agent_reserve_attempt('login',repeat('1',64),repeat('2',64)) THEN RAISE EXCEPTION 'Unbounded auth attempts'; END IF;
 IF EXISTS(SELECT FROM information_schema.role_table_grants WHERE table_schema='teyza_agent_assist' AND table_name IN ('native_agent_invites','native_agent_auth_attempts') AND grantee='PUBLIC') THEN RAISE EXCEPTION 'Unexpected public grant'; END IF;
 IF has_function_privilege('teyza_staff_app','teyza_agent_assist.native_agent_login_lookup(text)','EXECUTE') THEN RAISE EXCEPTION 'Existing staff role can read password hash'; END IF;
END $$;
ROLLBACK;
SELECT 'Native agent invitation, setup, login eligibility and rate-limit constraints passed' AS result;
