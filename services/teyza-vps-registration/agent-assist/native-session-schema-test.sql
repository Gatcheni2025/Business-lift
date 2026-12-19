\set ON_ERROR_STOP on
-- Disposable CI database only. The base schema test establishes the legacy fixture.
\ir schema-test.sql
\ir native-session.sql
BEGIN;
DO $$
DECLARE ai uuid:=gen_random_uuid(); ci uuid:=gen_random_uuid(); pi uuid:=gen_random_uuid();
BEGIN
 INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by,auth_uid,state)
 VALUES(ai,'Fixture Agent','native@example.invalid',repeat('1',64),'0001','KwaZulu-Natal','Durban','fixture-admin','native-agent-fixture','approved');
 INSERT INTO teyza_agent_assist.cases(id,agent_uid,phone_hash,last4,token_hash,details,expires_at,challenge_id,owner_uid)
 VALUES(ci,'native-agent-fixture',repeat('2',64),'0002',repeat('3',64),'{}',clock_timestamp()+interval '10 minutes','native-fixture','native-owner-fixture');
 INSERT INTO teyza_agent_assist.owner_bindings(uid,phone_hash,case_id,intake_id)
 VALUES('native-owner-fixture',repeat('2',64),ci,'00000000-0000-0000-0000-000000000001');
 INSERT INTO teyza_agent_assist.owner_otp_proofs(id,uid,purpose,expires_at)
 VALUES(pi,'native-owner-fixture','initial_password',clock_timestamp()+interval '4 minutes');
 INSERT INTO teyza_agent_assist.native_sessions(token_hash,owner_uid,proof_id,expires_at)
 VALUES(repeat('4',64),'native-owner-fixture',pi,clock_timestamp()+interval '8 hours');
 BEGIN
  INSERT INTO teyza_agent_assist.native_sessions(token_hash,owner_uid,proof_id,expires_at)
  VALUES(repeat('5',64),'native-owner-fixture',pi,clock_timestamp()+interval '8 hours');
  RAISE EXCEPTION 'Reused proof accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 BEGIN
  INSERT INTO teyza_agent_assist.native_sessions(token_hash,owner_uid,agent_uid,credential_version,expires_at)
  VALUES(repeat('6',64),'native-owner-fixture','native-agent-fixture',1,clock_timestamp()+interval '8 hours');
  RAISE EXCEPTION 'Mixed principal accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO teyza_agent_assist.native_sessions(token_hash,agent_uid,credential_version,expires_at)
  VALUES(repeat('7',64),'native-agent-fixture',1,clock_timestamp()+interval '9 hours');
  RAISE EXCEPTION 'Excess session life accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO teyza_agent_assist.native_agent_credentials(uid,algorithm,salt,hash,email_verified_at)
 VALUES('native-agent-fixture','scrypt-32768-8-3-v1',repeat('a',32),repeat('b',64),clock_timestamp());
 INSERT INTO teyza_agent_assist.native_sessions(token_hash,agent_uid,credential_version,expires_at)
 VALUES(repeat('8',64),'native-agent-fixture',1,clock_timestamp()+interval '8 hours');
 UPDATE teyza_agent_assist.native_sessions SET revoked_at=clock_timestamp() WHERE token_hash=repeat('8',64);
 IF EXISTS(SELECT FROM information_schema.role_table_grants WHERE table_schema='teyza_agent_assist' AND table_name IN ('native_sessions','native_agent_credentials') AND grantee='PUBLIC') THEN RAISE EXCEPTION 'Public native session access'; END IF;
 IF (SELECT count(*) FROM teyza_registration.owner_intake)<>1 THEN RAISE EXCEPTION 'Existing intake count changed'; END IF;
END $$;
ROLLBACK;
SELECT 'VPS-native session constraints and isolation passed' AS result;
