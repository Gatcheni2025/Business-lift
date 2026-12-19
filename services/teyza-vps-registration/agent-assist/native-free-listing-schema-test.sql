\set ON_ERROR_STOP on
-- Standalone disposable database only. Never execute on production.
CREATE SCHEMA teyza;
CREATE SCHEMA teyza_registration;
CREATE SCHEMA teyza_agent_assist;
CREATE TABLE teyza.accounts(id uuid PRIMARY KEY,status text,email_verified boolean,email text);
CREATE TABLE teyza_registration.owner_intake(intake_id uuid PRIMARY KEY,canonical_owner_id uuid,auth_project text,auth_uid text,provider_id text,provider_subject text,verified_email text,state text);
CREATE TABLE teyza_registration.applications(registration_id text PRIMARY KEY,owner_id uuid,status text,record jsonb,evidence_revision integer);
CREATE TABLE teyza_registration.public_final_submissions(intake_id uuid PRIMARY KEY,registration_id text,mode text,state text,reviewer_id uuid);
CREATE TABLE teyza_registration.public_listing_entitlements(
 registration_id text PRIMARY KEY,source text NOT NULL,starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,
 revoked_at timestamptz,voucher_reference text,card_payment_id uuid,
 CONSTRAINT listing_entitlement_source_check CHECK(
 (source='voucher' AND voucher_reference IS NOT NULL AND card_payment_id IS NULL) OR
 (source='card' AND voucher_reference IS NULL AND card_payment_id IS NOT NULL) OR
 (source='membership' AND voucher_reference IS NULL AND card_payment_id IS NULL)));
CREATE TABLE teyza_registration.memberships(intake_id uuid);
CREATE TABLE teyza_registration.membership_attempts(intake_id uuid);
CREATE TABLE teyza_registration.public_card_verifications(intake_id uuid);
CREATE TABLE teyza_registration.public_listing_billing(registration_id text);
CREATE TABLE teyza_agent_assist.cases(id uuid PRIMARY KEY,details jsonb);
CREATE TABLE teyza_agent_assist.owner_bindings(intake_id uuid,uid text,case_id uuid);
CREATE FUNCTION teyza_agent_assist.native_bound_intake(p uuid,u text) RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS(SELECT FROM teyza_registration.owner_intake o JOIN teyza_agent_assist.owner_bindings b USING(intake_id) WHERE o.intake_id=p AND b.uid=u AND o.auth_project='teyza-vps-native-v1')
$$;
CREATE FUNCTION teyza_agent_assist.native_owner_enabled(u text) RETURNS boolean LANGUAGE sql AS $$
 SELECT EXISTS(SELECT FROM teyza_registration.owner_intake o JOIN teyza.accounts a ON a.id=o.canonical_owner_id WHERE o.auth_uid=u AND a.status='active')
$$;
\ir native-free-listing.sql
BEGIN;
DO $$
DECLARE who uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); uid text;
BEGIN
 uid:='teyza-vps-phone-'||c::text;
 INSERT INTO teyza.accounts VALUES(a,'active',false,NULL);
 INSERT INTO teyza_registration.owner_intake VALUES(who,a,'teyza-vps-native-v1',uid,'teyza.phone',uid,NULL,'ready_to_register');
 INSERT INTO teyza_agent_assist.cases VALUES(c,'{"ownerPermission":true}');
 INSERT INTO teyza_agent_assist.owner_bindings VALUES(who,uid,c);
 INSERT INTO teyza_registration.applications VALUES('fixture-reg',a,'approved','{"approval":{"evidenceRevision":1}}',1);
 INSERT INTO teyza_registration.public_final_submissions VALUES(who,'fixture-reg','agent_free','pending_review',staff);
 IF teyza_agent_assist.native_issue_free_listing(who) THEN RAISE EXCEPTION 'Pending final approval issued listing'; END IF;
 UPDATE teyza_registration.public_final_submissions SET state='approved',mode='card' WHERE intake_id=who;
 IF teyza_agent_assist.native_issue_free_listing(who) THEN RAISE EXCEPTION 'Card mode issued free listing'; END IF;
 UPDATE teyza_registration.public_final_submissions SET mode='agent_free',reviewer_id=a WHERE intake_id=who;
 IF teyza_agent_assist.native_issue_free_listing(who) THEN RAISE EXCEPTION 'Self approval issued listing'; END IF;
 UPDATE teyza_registration.public_final_submissions SET reviewer_id=staff WHERE intake_id=who;
 UPDATE teyza_registration.owner_intake SET auth_project='business-lift-3c19c' WHERE intake_id=who;
 IF teyza_agent_assist.native_issue_free_listing(who) THEN RAISE EXCEPTION 'Social owner issued free listing'; END IF;
 UPDATE teyza_registration.owner_intake SET auth_project='teyza-vps-native-v1' WHERE intake_id=who;
 INSERT INTO teyza_registration.memberships VALUES(who);
 IF teyza_agent_assist.native_issue_free_listing(who) THEN RAISE EXCEPTION 'Paid membership mixed with free listing'; END IF;
 DELETE FROM teyza_registration.memberships WHERE intake_id=who;
 INSERT INTO teyza_registration.public_card_verifications VALUES(who);
 IF teyza_agent_assist.native_issue_free_listing(who) THEN RAISE EXCEPTION 'Card verification mixed with free listing'; END IF;
 DELETE FROM teyza_registration.public_card_verifications WHERE intake_id=who;
 IF NOT teyza_agent_assist.native_issue_free_listing(who) OR NOT teyza_agent_assist.native_issue_free_listing(who) THEN RAISE EXCEPTION 'Approved free listing denied or not idempotent'; END IF;
 IF (SELECT count(*) FROM teyza_registration.public_listing_entitlements WHERE registration_id='fixture-reg' AND source='agent_free' AND ends_at='infinity'::timestamptz AND voucher_reference IS NULL AND card_payment_id IS NULL)<>1 THEN RAISE EXCEPTION 'Unexpected entitlement'; END IF;
 IF EXISTS(SELECT FROM teyza_registration.memberships) OR EXISTS(SELECT FROM teyza_registration.membership_attempts) THEN RAISE EXCEPTION 'Free listing created billing'; END IF;
 UPDATE teyza_registration.public_listing_entitlements SET revoked_at=clock_timestamp() WHERE registration_id='fixture-reg';
 IF teyza_agent_assist.native_issue_free_listing(who) THEN RAISE EXCEPTION 'Revoked listing reinstated'; END IF;
 -- Preserve old source rules, and reject free listing with fake payment or expiry.
 INSERT INTO teyza_registration.public_listing_entitlements VALUES('legacy-voucher','voucher',now(),now()+interval '1 year',NULL,'fixture-voucher',NULL);
 INSERT INTO teyza_registration.public_listing_entitlements VALUES('legacy-card','card',now(),now()+interval '1 month',NULL,NULL,gen_random_uuid());
 INSERT INTO teyza_registration.public_listing_entitlements VALUES('legacy-membership','membership',now(),now()+interval '1 month',NULL,NULL,NULL);
 BEGIN
  INSERT INTO teyza_registration.public_listing_entitlements VALUES('bad-free','agent_free',now(),now()+interval '1 month',NULL,NULL,NULL);
  RAISE EXCEPTION 'Invalid finite free entitlement accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO teyza_registration.public_listing_entitlements VALUES('bad-free','agent_free',now(),'infinity',NULL,NULL,gen_random_uuid());
  RAISE EXCEPTION 'Free entitlement attached to card';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'Native free listing candidate fixture passed' AS result;
