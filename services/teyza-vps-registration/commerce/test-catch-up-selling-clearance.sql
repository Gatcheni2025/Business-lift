-- Isolated fixture: verifies the precise selling-only catch-up selection.
CREATE SCHEMA teyza_registration;
SET search_path=teyza_registration,public;
CREATE TABLE applications(registration_id text PRIMARY KEY,owner_id text,status text);
CREATE TABLE public_final_submissions(registration_id text,intake_id text,state text);
CREATE TABLE owner_intake(intake_id text,canonical_owner_id text,auth_uid text,provider_id text,provider_subject text,verified_email text,auth_project text,state text);
CREATE TABLE real_location_requests(intake_id text,place_id text);
CREATE TABLE approved_claims(registration_id text);
CREATE TABLE legacy_review_registry(singleton boolean,coverage_accepted boolean,source_freeze_accepted boolean,source_sha256 text,data jsonb);
CREATE TABLE finance_provider_snapshot(singleton boolean,observed_at timestamptz,data jsonb);
CREATE TABLE commerce_growth_clearance(registration_id text,service text,environment text,reconciliation_reference text,revoked_at timestamptz,PRIMARY KEY(registration_id,service,environment));
CREATE TABLE commerce_growth_payments(registration_id text,environment text);
CREATE TABLE legacy_migration_approval_audit(intake_id text,registration_id text);
CREATE TABLE pending_legacy_registration_audit(intake_id text,registration_id text,historical_uid text,source_sha256 text);
CREATE FUNCTION combined_history_ready() RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION commerce_listing_active(p text) RETURNS boolean LANGUAGE sql AS $$SELECT p NOT IN ('inactive','unapproved')$$;
CREATE FUNCTION legacy_registration_verdict(p_uid text,p_provider text,p_subject text,p_email text,p_place text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('complete',p_uid<>'incomplete','hasRegistration',p_uid IN ('historical','pending','subscribed'),'identityConflict',p_uid='conflict')
$$;
INSERT INTO legacy_review_registry VALUES(true,true,true,'fixture',jsonb_build_object('ownerIds',jsonb_build_array('pending'),'emails',jsonb_build_array('pending@example.org'),'subjects',jsonb_build_array('google.com:pending'),'accounts',jsonb_build_array(jsonb_build_object('uid','pending','email','pending@example.org','approvalStatus','pending','authMatched',true,'flags','[]'::jsonb,'disposition','candidate_for_independent_review'))));
INSERT INTO finance_provider_snapshot VALUES(true,clock_timestamp(),jsonb_build_object('subscriptions',jsonb_build_array(jsonb_build_object('email','subscribed@example.org'))));
INSERT INTO applications SELECT v,v,CASE WHEN v='unapproved' THEN 'pending' ELSE 'approved' END FROM unnest(ARRAY['new','missed','historical','pending','subscribed','conflict','incomplete','inactive','unapproved','paid','revoked','migrated','dupe1','dupe2']) v;
INSERT INTO public_final_submissions SELECT registration_id,owner_id,status FROM applications;
INSERT INTO owner_intake SELECT owner_id,owner_id,owner_id,'google.com',owner_id,CASE WHEN owner_id LIKE 'dupe%' THEN 'duplicate@example.org' ELSE owner_id||'@example.org' END,'business-lift-3c19c','ready_to_register' FROM applications;
INSERT INTO real_location_requests SELECT owner_id,NULL FROM applications;
INSERT INTO approved_claims SELECT registration_id FROM applications WHERE status='approved';
INSERT INTO pending_legacy_registration_audit VALUES('pending','pending','pending','fixture');
INSERT INTO legacy_migration_approval_audit VALUES('migrated','migrated');
INSERT INTO commerce_growth_payments VALUES('paid','live');
INSERT INTO commerce_growth_clearance VALUES('revoked','sell','live','previous',clock_timestamp()),('new','advertise','live','preserve',NULL);
BEGIN;
\ir catch-up-selling-clearance.sql
COMMIT;
DO $$BEGIN
 ASSERT (SELECT array_agg(registration_id ORDER BY registration_id) FROM commerce_growth_clearance WHERE service='sell' AND revoked_at IS NULL)=ARRAY['missed','new','pending'];
 ASSERT (SELECT count(*) FROM commerce_growth_clearance WHERE service='advertise')=1;
 ASSERT (SELECT revoked_at IS NOT NULL FROM commerce_growth_clearance WHERE registration_id='revoked');
 ASSERT (SELECT count(*) FROM commerce_growth_payments)=1;
END$$;
BEGIN;
\ir catch-up-selling-clearance.sql
COMMIT;
DO $$BEGIN
 ASSERT (SELECT count(*) FROM commerce_growth_clearance)=5;
END$$;
