\set ON_ERROR_STOP on
-- Separate disposable DB: build on the earlier fixture's schema, not production.
\ir native-free-listing-schema-test.sql
ALTER TABLE teyza_registration.public_final_submissions
 ADD COLUMN revision integer, ADD COLUMN review_revision integer,
 ADD COLUMN snapshot_hash text, ADD COLUMN services jsonb, ADD COLUMN terms_version text,
 ADD COLUMN submitted_at timestamptz DEFAULT clock_timestamp(), ADD COLUMN reason text,
 ADD CONSTRAINT public_final_submissions_mode_check CHECK(mode IN ('voucher','card'));
CREATE TABLE teyza_registration.public_membership_intents(
 intake_id uuid PRIMARY KEY,review_revision integer NOT NULL,snapshot_hash text NOT NULL,mode text NOT NULL,
 welcome_voucher boolean NOT NULL DEFAULT false,voucher_reference text,voucher_place_id text,voucher_consultant uuid,
 selected_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,terms_version text NOT NULL,
 CONSTRAINT public_membership_intents_mode_check CHECK(mode IN ('voucher','card')),
 CONSTRAINT membership_terms_check CHECK(terms_version='enhanced-listing-card-verification-v1-20261203' OR (terms_version='za-membership-59-v1' AND mode='card')),
 CONSTRAINT membership_voucher_origin_check CHECK(
 (mode='card' AND NOT welcome_voucher AND voucher_reference IS NULL AND voucher_place_id IS NULL AND voucher_consultant IS NULL)
 OR (mode='voucher' AND NOT welcome_voucher AND voucher_reference IS NOT NULL AND voucher_place_id IS NOT NULL AND voucher_consultant IS NOT NULL)
 OR (mode='voucher' AND welcome_voucher AND voucher_reference~'^TZ-WELCOME-[a-f0-9]{32}$' AND voucher_consultant IS NULL AND voucher_reference IS NOT NULL)));
ALTER TABLE teyza_registration.memberships ADD COLUMN approved_at timestamptz;
CREATE TABLE teyza_registration.real_review_requests(intake_id uuid PRIMARY KEY,state text,reviewer_id uuid,revision integer,snapshot_hash text);
CREATE TABLE teyza_agent_assist.test_owner_sessions(hash text PRIMARY KEY,response jsonb);
CREATE FUNCTION teyza_agent_assist.native_owner_session_find(p_hash text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT response FROM teyza_agent_assist.test_owner_sessions WHERE hash=p_hash
$$;
CREATE FUNCTION teyza_registration.public_membership_context(p_intake uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('reviewState',state,'revision',revision,'hash',snapshot_hash,'expiresAt',clock_timestamp()+interval '1 day')
 FROM teyza_registration.real_review_requests WHERE intake_id=p_intake
$$;
CREATE FUNCTION teyza_registration.public_membership_projection(uuid,jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{"state":"voucher_reserved"}'::jsonb $$;
CREATE FUNCTION teyza_registration.card_approval_ready(uuid,text,integer) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION teyza_registration.final_current_membership(p_intake uuid,p_context jsonb) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE m teyza_registration.public_membership_intents%ROWTYPE;
BEGIN
 IF p_context IS NULL THEN RETURN false; END IF;
 SELECT * INTO m FROM teyza_registration.public_membership_intents WHERE intake_id=p_intake;
 IF NOT FOUND OR m.expires_at<=clock_timestamp() OR m.snapshot_hash IS DISTINCT FROM p_context->>'hash'
 OR m.review_revision::text IS DISTINCT FROM p_context->>'revision' THEN RETURN false; END IF;
 IF m.mode='voucher' THEN
  RETURN teyza_registration.public_membership_projection(p_intake,p_context)->>'state'='voucher_reserved';
 END IF;
 IF m.terms_version='za-membership-59-v1' THEN
  RETURN EXISTS(SELECT FROM teyza_registration.memberships WHERE intake_id=p_intake AND approved_at IS NULL);
 END IF;
 IF p_context->>'reviewState'='pending_review' THEN RETURN false; END IF;
 RETURN teyza_registration.card_approval_ready(p_intake,m.snapshot_hash,m.review_revision);
END $$;
\ir native-free-final-mode.sql
BEGIN;
DO $$
DECLARE who uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
 u text; h text:=repeat('a',64); v text:=repeat('b',64); g jsonb; result jsonb;
BEGIN
 u:='teyza-vps-phone-'||c::text;
 INSERT INTO teyza_registration.owner_intake VALUES(who,NULL,'teyza-vps-native-v1',u,'teyza.phone',u,NULL,'pending_identity_review');
 INSERT INTO teyza_agent_assist.cases VALUES(c,'{"ownerPermission":true}');
 INSERT INTO teyza_agent_assist.owner_bindings VALUES(who,u,c);
 INSERT INTO teyza_agent_assist.test_owner_sessions VALUES(h,jsonb_build_object('kind','owner','uid',u,'credentialVersion',1,'proofId',NULL));
 INSERT INTO teyza_agent_assist.test_owner_sessions VALUES(v,jsonb_build_object('kind','owner','uid',u,'credentialVersion',NULL,'proofId',gen_random_uuid()));
 IF (teyza_agent_assist.native_free_final_submit(v,1,'agent-free-listing-v1',true)->>'status')<>'401' THEN RAISE EXCEPTION 'OTP-only session accepted'; END IF;
 IF (teyza_agent_assist.native_free_final_submit(h,1,'agent-free-listing-v1',true)->>'status')<>'409' THEN RAISE EXCEPTION 'No genuine evidence accepted'; END IF;
 INSERT INTO teyza_registration.real_review_requests VALUES(who,'pending_review',NULL,1,repeat('c',64));
 IF (teyza_agent_assist.native_free_final_submit(h,1,'agent-free-listing-v1',true)->>'status')<>'409' THEN RAISE EXCEPTION 'Pending evidence accepted'; END IF;
 UPDATE teyza_registration.real_review_requests SET state='evidence_accepted',reviewer_id=staff WHERE intake_id=who;
 INSERT INTO teyza_registration.memberships(intake_id) VALUES(who);
 IF (teyza_agent_assist.native_free_final_submit(h,1,'agent-free-listing-v1',true)->>'status')<>'409' THEN RAISE EXCEPTION 'Mixed billing accepted'; END IF;
 DELETE FROM teyza_registration.memberships WHERE intake_id=who;
 IF (teyza_agent_assist.native_free_final_submit(h,1,'agent-free-listing-v1',false)->>'status')<>'400' THEN RAISE EXCEPTION 'Missing consent accepted'; END IF;
 result:=teyza_agent_assist.native_free_final_submit(h,1,'agent-free-listing-v1',true);
 IF result->>'status' IS DISTINCT FROM '200' OR result#>>'{result,businessApproved}' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Native submit failed'; END IF;
 IF (teyza_agent_assist.native_free_final_submit(h,1,'agent-free-listing-v1',true)->>'status')<>'200' THEN RAISE EXCEPTION 'Replay not idempotent'; END IF;
 g:=teyza_registration.public_membership_context(who);
 IF NOT teyza_registration.final_current_membership(who,g) THEN RAISE EXCEPTION 'Native free review gate denied'; END IF;
 IF EXISTS(SELECT FROM teyza_registration.public_listing_entitlements) OR EXISTS(SELECT FROM teyza_registration.memberships) OR EXISTS(SELECT FROM teyza_registration.membership_attempts) THEN RAISE EXCEPTION 'Submission granted listing or billing'; END IF;
 IF NOT EXISTS(SELECT FROM teyza_registration.public_final_submissions WHERE intake_id=who AND mode='agent_free' AND revision=1 AND state='pending_review' AND registration_id IS NULL AND services='["teyza:listing"]'::jsonb) THEN RAISE EXCEPTION 'Invalid final row'; END IF;
 UPDATE teyza_registration.real_review_requests SET revision=2 WHERE intake_id=who;
 IF teyza_registration.final_current_membership(who,teyza_registration.public_membership_context(who)) THEN RAISE EXCEPTION 'Stale evidence accepted'; END IF;
 -- Existing card branch unchanged; legacy voucher/card checks not relaxed.
 INSERT INTO teyza_registration.public_membership_intents(intake_id,review_revision,snapshot_hash,mode,selected_at,expires_at,terms_version)
 VALUES(other,1,repeat('d',64),'card',now(),now()+interval '1 day','enhanced-listing-card-verification-v1-20261203');
 IF NOT teyza_registration.final_current_membership(other,jsonb_build_object('hash',repeat('d',64),'revision',1,'reviewState','evidence_accepted')) THEN RAISE EXCEPTION 'Legacy card gate changed'; END IF;
END $$;
ROLLBACK;
SELECT 'Native free final submission fixture passed' AS result;
