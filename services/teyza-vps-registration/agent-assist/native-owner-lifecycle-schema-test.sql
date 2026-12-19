\set ON_ERROR_STOP on
-- Disposable canonical lifecycle fixture based on observed live columns.
CREATE TABLE teyza.accounts(id uuid PRIMARY KEY,email text,email_verified boolean NOT NULL,status text NOT NULL CHECK(status IN ('pending','active','disabled')));
CREATE FUNCTION teyza_registration.final_owner_projection(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"schema":1,"state":"not_submitted","revision":0,"businessApproved":false,"membershipActive":false}'::jsonb $$;
\ir native-owner-lifecycle.sql
BEGIN;
DO $$
DECLARE ai uuid:=gen_random_uuid(); ci uuid:=gen_random_uuid(); ag text; own text; p uuid; who uuid; cl uuid; canonical uuid:=gen_random_uuid(); r jsonb; h text:=repeat('b',64); sid text:='VE'||repeat('a',32); sess text:=repeat('6',64);
BEGIN
 ag:='teyza-native-agent-'||ai::text;own:='teyza-vps-phone-'||ci::text;
 INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by,auth_uid,state)
 VALUES(ai,'Lifecycle fixture agent','lifecycle-agent@example.invalid',repeat('a',64),'0001','KwaZulu-Natal','Durban','fixture',ag,'approved');
 INSERT INTO teyza_agent_assist.native_agent_credentials(uid,algorithm,salt,hash,email_verified_at) VALUES(ag,'scrypt-32768-8-3-v1',repeat('a',32),repeat('a',64),clock_timestamp());
 IF NOT teyza_agent_assist.native_case_create(ci,ag,h,'0002',repeat('c',64),'{"name":"Fixture shop","ownerPermission":true}') THEN RAISE EXCEPTION 'Fixture case failed'; END IF;
 IF NOT teyza_agent_assist.native_case_sent(ci,sid) THEN RAISE EXCEPTION 'Fixture OTP reserve failed'; END IF;
 r:=teyza_agent_assist.native_case_claim(repeat('c',64));cl:=(r->>'claimId')::uuid;
 r:=teyza_agent_assist.native_admit_verified_phone(ci,cl,own,'+27710000002',h,sid);who:=(r->>'intakeId')::uuid;p:=(r->>'proofId')::uuid;
 IF who IS NULL OR p IS NULL THEN RAISE EXCEPTION 'Fixture admission failed'; END IF;
 IF NOT teyza_agent_assist.native_owner_enabled(own) OR NOT teyza_agent_assist.native_owner_session_issue(own,p,NULL,sess) THEN RAISE EXCEPTION 'Pending native session denied'; END IF;
 IF teyza_agent_assist.native_owner_evidence_principal(sess)->>'intakeId' IS DISTINCT FROM who::text THEN RAISE EXCEPTION 'Evidence principal misbound'; END IF;
 INSERT INTO teyza.accounts(id,email,email_verified,status) VALUES(canonical,NULL,false,'active');
 UPDATE teyza_registration.owner_intake SET state='ready_to_register',canonical_owner_id=canonical WHERE intake_id=who;
 IF teyza_agent_assist.native_owner_enabled(own) THEN RAISE EXCEPTION 'Missing canonical identity accepted'; END IF;
 INSERT INTO teyza.identity_links(issuer,subject,account_id) VALUES('firebase:teyza-vps-native-v1:teyza.phone',own,canonical);
 IF teyza_agent_assist.native_owner_enabled(own) THEN RAISE EXCEPTION 'Wrong canonical issuer accepted'; END IF;
 INSERT INTO teyza.identity_links(issuer,subject,account_id) VALUES('vps:teyza-vps-native-v1:teyza.phone',own,canonical);
 IF NOT teyza_agent_assist.native_owner_enabled(own) OR teyza_agent_assist.native_owner_session_find(sess)->>'uid' IS DISTINCT FROM own THEN RAISE EXCEPTION 'Active canonical native owner denied'; END IF;
 UPDATE teyza.accounts SET status='disabled' WHERE id=canonical;
 IF teyza_agent_assist.native_owner_enabled(own) OR teyza_agent_assist.native_owner_session_find(sess) IS NOT NULL OR teyza_agent_assist.native_owner_evidence_principal(sess) IS NOT NULL THEN RAISE EXCEPTION 'Disabled canonical owner accepted'; END IF;
 IF has_function_privilege('teyza_staff_app','teyza_agent_assist.native_owner_evidence_principal(text)','EXECUTE') THEN RAISE EXCEPTION 'Evidence verifier granted to staff'; END IF;
END $$;
ROLLBACK;
SELECT 'Native pending and canonical owner session lifecycle fixtures passed' AS result;
