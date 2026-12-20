\set ON_ERROR_STOP on
-- Run only after the disposable native session and agent fixtures.
-- CI's synthetic role lacks schema USAGE, unlike the deployed service role.
GRANT USAGE ON SCHEMA teyza_agent_assist TO teyza_agent_native;
\ir native-manual-sms-fallback.sql
BEGIN;
DO $$
DECLARE ai uuid:=gen_random_uuid(); ci uuid:=gen_random_uuid(); ag text;
 h text:=repeat('b',64); t text:=repeat('c',64);
 oldsid text:='VE'||repeat('a',32); newsid text:='VE'||repeat('b',32); r jsonb; cl uuid;
BEGIN
 ag:='teyza-native-agent-'||ai::text;
 INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by,auth_uid,state)
 VALUES(ai,'SMS fixture agent','sms-fixture@example.invalid',repeat('a',64),'0001','KwaZulu-Natal','Durban','fixture',ag,'approved');
 INSERT INTO teyza_agent_assist.native_agent_credentials(uid,algorithm,salt,hash,email_verified_at)
 VALUES(ag,'scrypt-32768-8-3-v1',repeat('a',32),repeat('a',64),clock_timestamp());
 IF NOT teyza_agent_assist.native_case_create(ci,ag,h,'0002',t,'{"name":"Fixture shop","ownerPermission":true}') THEN RAISE EXCEPTION 'Fixture case failed'; END IF;
 IF NOT teyza_agent_assist.native_case_sent(ci,oldsid) THEN RAISE EXCEPTION 'Fixture challenge failed'; END IF;
 IF teyza_agent_assist.native_case_sms_reserve(t,h) IS NOT NULL THEN RAISE EXCEPTION 'Cooldown bypass'; END IF;
 UPDATE teyza_agent_assist.cases SET created_at=created_at-interval '90 seconds', expires_at=expires_at-interval '90 seconds' WHERE id=ci;
 IF teyza_agent_assist.native_case_sms_reserve(t,repeat('d',64)) IS NOT NULL THEN RAISE EXCEPTION 'Wrong phone accepted'; END IF;
 IF teyza_agent_assist.native_case_sms_reserve(repeat('e',64),h) IS NOT NULL THEN RAISE EXCEPTION 'Wrong invitation accepted'; END IF;
 r:=teyza_agent_assist.native_case_sms_reserve(t,h);
 cl:=(r->>'claimId')::uuid;
 IF cl IS NULL OR (r->>'id')::uuid<>ci THEN RAISE EXCEPTION 'Valid request denied'; END IF;
 IF teyza_agent_assist.native_case_sms_reserve(t,h) IS NOT NULL OR teyza_agent_assist.native_case_claim(t) IS NOT NULL THEN RAISE EXCEPTION 'Concurrent resend or OTP check accepted'; END IF;
 IF teyza_agent_assist.native_case_sms_finish(ci,gen_random_uuid(),newsid) THEN RAISE EXCEPTION 'Wrong claim accepted'; END IF;
 IF NOT teyza_agent_assist.native_case_sms_finish(ci,cl,newsid) THEN RAISE EXCEPTION 'Verified challenge update denied'; END IF;
 IF teyza_agent_assist.native_case_sms_reserve(t,h) IS NOT NULL THEN RAISE EXCEPTION 'Second resend accepted'; END IF;
 r:=teyza_agent_assist.native_case_claim(t);
 IF r->>'challengeId' IS DISTINCT FROM newsid THEN RAISE EXCEPTION 'New challenge not bound'; END IF;
 IF has_function_privilege('teyza_staff_app','teyza_agent_assist.native_case_sms_reserve(text,text)','EXECUTE') THEN RAISE EXCEPTION 'Public resend grant'; END IF;
END $$;
ROLLBACK;

REVOKE USAGE ON SCHEMA teyza_agent_assist FROM teyza_agent_native;
