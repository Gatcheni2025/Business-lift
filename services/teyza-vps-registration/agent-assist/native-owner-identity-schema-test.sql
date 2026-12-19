\set ON_ERROR_STOP on
-- Extend the prior disposable CI fixture to mirror the observed production
-- constraints. Never execute this file on the live database.
CREATE SCHEMA teyza;
CREATE TABLE teyza.identity_links(issuer text NOT NULL,subject text NOT NULL);
ALTER TABLE teyza_registration.owner_intake
 ALTER COLUMN verified_email DROP NOT NULL,
 ADD COLUMN auth_project text NOT NULL DEFAULT 'business-lift-3c19c',
 ADD COLUMN auth_uid text NOT NULL DEFAULT 'fixture-social',
 ADD COLUMN provider_id text NOT NULL DEFAULT 'google.com',
 ADD COLUMN provider_subject text NOT NULL DEFAULT 'fixture-social',
 ADD COLUMN declared_intent text NOT NULL DEFAULT 'new_business',
 ADD COLUMN state text NOT NULL DEFAULT 'pending_identity_review',
 ADD COLUMN canonical_owner_id uuid,
 ADD COLUMN created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 ADD CONSTRAINT owner_intake_auth_project_check CHECK(auth_project='business-lift-3c19c'),
 ADD CONSTRAINT owner_intake_auth_project_auth_uid_key UNIQUE(auth_project,auth_uid),
 ADD CONSTRAINT agent_phone_identity_shape CHECK((provider_id='teyza.phone' AND verified_email IS NULL AND provider_subject=auth_uid) OR (provider_id IN ('google.com','apple.com','facebook.com') AND verified_email IS NOT NULL));
CREATE TABLE teyza_registration.public_contact_admissions(intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake,notice_version text NOT NULL,consent_at timestamptz NOT NULL);
CREATE TABLE teyza_registration.pilot_phone_challenges(id uuid PRIMARY KEY,intake_id uuid NOT NULL REFERENCES teyza_registration.owner_intake,phone text NOT NULL,state text NOT NULL,created_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,verified_at timestamptz,verification_provider text,consent_recorded_at timestamptz,verification_purpose text);
\ir native-owner-identity.sql
BEGIN;
DO $$
DECLARE ai uuid:=gen_random_uuid(); ci uuid:=gen_random_uuid(); cl uuid:=gen_random_uuid(); ci2 uuid:=gen_random_uuid(); au text; owner_uid_value text; who uuid; r jsonb; h text:=repeat('b',64); mobile text:='+27710000002';
BEGIN
 -- Existing social sign-ins still work. New native identities cannot be social.
 INSERT INTO teyza_registration.owner_intake(intake_id,auth_uid,provider_id,provider_subject,verified_email) VALUES(gen_random_uuid(),'fixture-apple','apple.com','fixture-apple','apple@example.invalid');
 BEGIN
 INSERT INTO teyza_registration.owner_intake(intake_id,auth_project,auth_uid,provider_id,provider_subject,verified_email) VALUES(gen_random_uuid(),'teyza-vps-native-v1','fixture-google','google.com','fixture-google','google@example.invalid');
 RAISE EXCEPTION 'Native social identity accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 au:='teyza-native-agent-'||ai::text;
 owner_uid_value:='teyza-vps-phone-'||ci::text;
 INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by,auth_uid,state)
 VALUES(ai,'Native fixture agent','native-owner-agent@example.invalid',repeat('a',64),'0001','KwaZulu-Natal','Durban','fixture',au,'approved');
 INSERT INTO teyza_agent_assist.native_agent_credentials(uid,algorithm,salt,hash,email_verified_at)
 VALUES(au,'scrypt-32768-8-3-v1',repeat('a',32),repeat('a',64),clock_timestamp());
 INSERT INTO teyza_agent_assist.cases(id,agent_uid,phone_hash,last4,token_hash,details,expires_at,challenge_id,claim_id,claimed_at)
 VALUES(ci,au,h,'0002',repeat('c',64),'{}',clock_timestamp()+interval '9 minutes','fixture-challenge',cl,clock_timestamp());
 IF (teyza_agent_assist.native_admit_verified_phone(ci,gen_random_uuid(),owner_uid_value,mobile,h,'fixture-challenge')->>'status') IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'Wrong claim accepted'; END IF;
 IF (teyza_agent_assist.native_admit_verified_phone(ci,cl,'teyza-phone-'||ci::text,mobile,h,'fixture-challenge')->>'status') IS DISTINCT FROM '400' THEN RAISE EXCEPTION 'Legacy namespace accepted'; END IF;
 r:=teyza_agent_assist.native_admit_verified_phone(ci,cl,owner_uid_value,mobile,h,'fixture-challenge');
 IF r->>'status' IS DISTINCT FROM '200' THEN RAISE EXCEPTION 'Native admission failed: %',r; END IF;
 who:=(r->>'intakeId')::uuid;
 IF NOT teyza_agent_assist.native_bound_intake(who,owner_uid_value) OR teyza_agent_assist.native_bound_intake(who,'fixture-social') THEN RAISE EXCEPTION 'Wrong binding'; END IF;
 IF NOT EXISTS(SELECT FROM teyza_registration.owner_intake WHERE intake_id=who AND auth_project='teyza-vps-native-v1' AND provider_id='teyza.phone' AND verified_email IS NULL AND state='pending_identity_review') THEN RAISE EXCEPTION 'Native intake invalid'; END IF;
 IF NOT EXISTS(SELECT FROM teyza_agent_assist.owner_otp_proofs WHERE owner_otp_proofs.uid=owner_uid_value AND id=(r->>'proofId')::uuid AND purpose='initial_password') THEN RAISE EXCEPTION 'Missing OTP proof'; END IF;
 IF (teyza_agent_assist.native_admit_verified_phone(ci,cl,owner_uid_value,mobile,h,'fixture-challenge')->>'status') IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'Replay accepted'; END IF;
 INSERT INTO teyza_agent_assist.cases(id,agent_uid,phone_hash,last4,token_hash,details,expires_at,challenge_id,claim_id,claimed_at)
 VALUES(ci2,au,h,'0002',repeat('d',64),'{}',clock_timestamp()+interval '9 minutes','fixture-challenge-2',cl,clock_timestamp());
 IF (teyza_agent_assist.native_admit_verified_phone(ci2,cl,'teyza-vps-phone-'||ci2::text,mobile,h,'fixture-challenge-2')->>'reason') IS DISTINCT FROM 'assisted_review' THEN RAISE EXCEPTION 'Duplicate owner accepted'; END IF;
 UPDATE teyza_agent_assist.owner_bindings SET state='disabled' WHERE owner_bindings.uid=owner_uid_value;
 IF teyza_agent_assist.native_bound_intake(who,owner_uid_value) THEN RAISE EXCEPTION 'Disabled owner accepted'; END IF;
 IF has_function_privilege('teyza_staff_app','teyza_agent_assist.native_admit_verified_phone(uuid,uuid,text,text,text,text)','EXECUTE') THEN RAISE EXCEPTION 'Staff granted native admission'; END IF;
END $$;
ROLLBACK;
SELECT 'Native phone namespace, admission and isolation fixtures passed' AS result;
