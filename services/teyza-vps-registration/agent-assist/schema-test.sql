\set ON_ERROR_STOP on
CREATE SCHEMA teyza_registration;
CREATE TABLE teyza_registration.owner_intake(intake_id uuid PRIMARY KEY,verified_email text NOT NULL);
INSERT INTO teyza_registration.owner_intake VALUES ('00000000-0000-0000-0000-000000000001','fixture@example.invalid');
\ir schema.sql
\ir owner-login-storage.sql
BEGIN;
DO $$
BEGIN
 IF (SELECT count(*) FROM teyza_registration.owner_intake)<>1 THEN RAISE EXCEPTION 'Existing registration changed'; END IF;
 IF EXISTS(SELECT FROM information_schema.role_table_grants WHERE table_schema='teyza_agent_assist' AND grantee='PUBLIC') THEN RAISE EXCEPTION 'Public grants'; END IF;
 INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by)
 VALUES ('00000000-0000-0000-0000-000000000002','Fixture Agent','agent@example.invalid',repeat('a',64),'0000','KwaZulu-Natal','Durban','admin');
 BEGIN
 UPDATE teyza_agent_assist.agent_profiles SET state='approved';
 RAISE EXCEPTION 'Agent without UID accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 UPDATE teyza_agent_assist.agent_profiles SET auth_uid='agent-fixture',state='approved';
 INSERT INTO teyza_agent_assist.cases(id,agent_uid,phone_hash,last4,token_hash,details,expires_at)
 VALUES ('00000000-0000-0000-0000-000000000003','agent-fixture',repeat('b',64),'0001',repeat('c',64),'{}',clock_timestamp()+interval '10 minutes');
 BEGIN
 UPDATE teyza_agent_assist.cases SET attempts=6;
 RAISE EXCEPTION 'Unbounded attempts';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 UPDATE teyza_agent_assist.cases SET owner_uid='agent-fixture',challenge_id='fixture';
 RAISE EXCEPTION 'Agent owner accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 UPDATE teyza_agent_assist.cases SET owner_uid='owner-fixture',challenge_id='fixture';
 INSERT INTO teyza_agent_assist.owner_bindings(uid,phone_hash,case_id) VALUES ('owner-fixture',repeat('b',64),'00000000-0000-0000-0000-000000000003');
 BEGIN
 INSERT INTO teyza_agent_assist.owner_credentials(uid,phone_hash,algorithm,salt,hash)
 VALUES ('owner-fixture',repeat('d',64),'scrypt-32768-8-3-v1',repeat('e',32),repeat('f',64));
 RAISE EXCEPTION 'Credential attached to different phone';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'Agent schema constraints passed; existing intake unchanged' AS result;

-- Minimal session verifier fixture. Only the real PostgreSQL administration
-- functions are exercised here; live session policy is independently used.
CREATE ROLE teyza_staff_app NOLOGIN;
CREATE FUNCTION teyza_registration.active_admin(bytea) RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN $1=decode(repeat('ab',32),'hex') THEN '00000000-0000-0000-0000-000000000042'::uuid END
$$;
\ir admin-agent-directory.sql
BEGIN;
SET LOCAL ROLE teyza_staff_app;
DO $$
DECLARE a jsonb; b jsonb;
BEGIN
 IF (teyza_agent_assist.admin_agent_list(decode(repeat('00',32),'hex'))->>'status') IS DISTINCT FROM '403'
 OR (teyza_agent_assist.admin_create_agent(decode(repeat('00',32),'hex'),gen_random_uuid(),'Fixture','agent@example.invalid',repeat('b',64),'0000','Gauteng','Fixture')->>'status') IS DISTINCT FROM '403'
 OR has_table_privilege(current_user,'teyza_agent_assist.agent_profiles','SELECT')
 OR has_table_privilege(current_user,'teyza_agent_assist.agent_profiles','INSERT') THEN RAISE EXCEPTION 'Staff access not isolated'; END IF;
 a:=teyza_agent_assist.admin_create_agent(decode(repeat('ab',32),'hex'),gen_random_uuid(),'Fixture','agent@example.invalid',repeat('b',64),'0000','Gauteng','Fixture');
 IF a->>'status' IS DISTINCT FROM '201' OR a#>>'{result,state}' IS DISTINCT FROM 'awaiting_password_setup' OR a#>>'{result,schema}' IS DISTINCT FROM '1'
 THEN RAISE EXCEPTION 'Expected pending profile'; END IF;
 b:=teyza_agent_assist.admin_create_agent(decode(repeat('ab',32),'hex'),gen_random_uuid(),'Fixture','agent@example.invalid',repeat('b',64),'0000','Gauteng','Fixture');
 IF b->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'Duplicate profile accepted'; END IF;
 b:=teyza_agent_assist.admin_agent_list(decode(repeat('ab',32),'hex'));
 IF jsonb_array_length(b#>'{result,agents}')<>1 OR (b#>'{result,agents,0}') ? 'phone_hash' THEN RAISE EXCEPTION 'Unexpected agent directory disclosure'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
SELECT 'Admin agent directory access, duplicate prevention and pending state passed' AS result;
