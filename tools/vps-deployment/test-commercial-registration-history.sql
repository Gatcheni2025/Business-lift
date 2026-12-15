\set ON_ERROR_STOP on
BEGIN;
CREATE SCHEMA teyza_registration; CREATE SCHEMA teyza;
SET search_path=teyza_registration,pg_catalog;
CREATE TABLE applications(registration_id text PRIMARY KEY,owner_id uuid,status text,record jsonb DEFAULT '{}',active boolean DEFAULT true);
CREATE TABLE public_final_submissions(registration_id text PRIMARY KEY,intake_id uuid,state text,revision int DEFAULT 1,submitted_at timestamptz DEFAULT now(),mode text DEFAULT 'voucher',reason text,services jsonb DEFAULT '["teyza:listing"]');
CREATE TABLE owner_intake(intake_id uuid,canonical_owner_id uuid,auth_project text DEFAULT 'business-lift-3c19c',state text DEFAULT 'ready_to_register',auth_uid text,provider_id text DEFAULT 'google.com',provider_subject text,verified_email text);
CREATE TABLE commerce_growth_clearance(registration_id text,service text,environment text,reconciliation_reference text,revoked_at timestamptz,PRIMARY KEY(registration_id,service,environment));
CREATE TABLE commerce_growth_payments(registration_id text,service text,environment text);
CREATE TABLE commerce_selling_subscriptions(registration_id text,environment text,email text,owner_uid text,provider_id text,provider_subject text,plan_code text,state text);
CREATE TABLE legacy_review_registry(singleton boolean,data jsonb);
CREATE TABLE finance_provider_snapshot(singleton boolean,data jsonb);
CREATE TABLE legacy_migration_approval_audit(intake_id uuid);
CREATE TABLE real_business_attestations(intake_id uuid,business_name text,province text,expires_at timestamptz);
CREATE TABLE real_review_requests(intake_id uuid,state text);
CREATE FUNCTION commerce_listing_active(text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT FROM applications WHERE registration_id=$1 AND status='approved' AND active) $$;
CREATE FUNCTION commerce_approved_advertising(text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT commerce_listing_active($1) AND NOT EXISTS(SELECT FROM commerce_growth_clearance WHERE registration_id=$1 AND service='advertise' AND environment='live' AND revoked_at IS NOT NULL) $$;
CREATE FUNCTION advertising_address_ready(text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION combined_history_ready() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce((SELECT (data->>'current')::boolean FROM finance_provider_snapshot WHERE singleton),false) $$;
CREATE FUNCTION active_admin(bytea) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT CASE WHEN $1='fixture'::bytea THEN '00000000-0000-4000-8000-000000000001'::uuid END $$;
CREATE FUNCTION final_independent(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION final_owner_projection(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_object('state',state) FROM public_final_submissions WHERE intake_id=$1 $$;
CREATE FUNCTION legacy_migration_review_summary(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"state":"new"}'::jsonb $$;
INSERT INTO applications(registration_id,owner_id,status,record)
 SELECT 'business-'||i,gen_random_uuid(),CASE WHEN i=7 THEN 'pending_review' ELSE 'approved' END,jsonb_build_object('business',jsonb_build_object('name','Business '||i)) FROM generate_series(1,10) i;
UPDATE applications SET active=false WHERE registration_id='business-8';
INSERT INTO public_final_submissions(registration_id,intake_id,state) SELECT registration_id,gen_random_uuid(),status FROM applications;
INSERT INTO owner_intake(intake_id,canonical_owner_id,auth_uid,provider_subject,verified_email)
 SELECT f.intake_id,a.owner_id,a.registration_id,'provider-'||a.registration_id,a.registration_id||'@example.invalid' FROM public_final_submissions f JOIN applications a USING(registration_id);
INSERT INTO legacy_review_registry VALUES(true,'{"accounts":[{"uid":"business-2","name":"Prior listing","approvalStatus":"approved","email":"business-2@example.invalid"}]}');
INSERT INTO finance_provider_snapshot VALUES(true,'{"current":true,"subscriptions":[
 {"email":"business-2@example.invalid","plan":"Old listing","planCode":"PLN_ud5m0sza4kmr31f","status":"active","amount":9900,"currency":"ZAR"},
 {"email":"business-3@example.invalid","plan":"Old selling","planCode":"PLN_jh46mc7utp2v2kh","status":"active","amount":9900,"currency":"ZAR"},
 {"email":"business-4@example.invalid","plan":"Unknown plan","status":"active","amount":9900,"currency":"ZAR"},
 {"email":"business-5@example.invalid","plan":"Weekly advertising","planCode":"PLN_b5od8uoz1vf4u4m","status":"active","amount":2900,"currency":"ZAR"}
 ]}');
INSERT INTO commerce_growth_clearance VALUES('business-6','sell','live','revoked',now()),('business-9','advertise','live','revoked',now());
INSERT INTO commerce_selling_subscriptions VALUES('business-10','live','business-10@example.invalid','business-10','google.com','provider-business-10','PLN_jh46mc7utp2v2kh','scheduled');
INSERT INTO commerce_growth_clearance VALUES('business-10','sell','live','existing',NULL);
\i commercial-history-helpers.sql
\i commercial-history-queue.sql
DO $$ DECLARE r jsonb; p jsonb; n int; BEGIN
 ASSERT commercial_selling_state_v1('business-1')='eligible';
 ASSERT commercial_selling_state_v1('business-2')='eligible';
 ASSERT commercial_selling_state_v1('business-3')='historical_billing_review';
 ASSERT commercial_selling_state_v1('business-4')='historical_billing_review';
 ASSERT commercial_selling_state_v1('business-5')='eligible';
 ASSERT commercial_selling_state_v1('business-6')='selling_revoked';
 ASSERT commercial_selling_state_v1('business-7')='listing_inactive';
 ASSERT commercial_selling_state_v1('business-8')='listing_inactive';
 ASSERT commercial_selling_state_v1('business-10')='existing_selling';
 r:=refresh_approved_commercial_v1('{"schema":1,"sell":["business-10"],"advertise":[]}'::jsonb);p:=r->'policy';
 ASSERT (p->'sell') ?& ARRAY['business-1','business-2','business-5','business-9','business-10'];
 ASSERT jsonb_array_length(p->'sell')=5;
 ASSERT (p->'advertise') ?& ARRAY['business-1','business-2','business-3','business-4','business-5','business-6','business-10'];
 ASSERT jsonb_array_length(p->'advertise')=7;
 ASSERT (SELECT revoked_at IS NOT NULL FROM commerce_growth_clearance WHERE registration_id='business-6' AND service='sell');
 ASSERT NOT EXISTS(SELECT FROM commerce_growth_payments);
 ASSERT (SELECT count(*) FROM commerce_selling_subscriptions)=1;
 r:=refresh_approved_commercial_v1(p);ASSERT r->>'sellingClearancesAdded'='0' AND r->>'advertisingClearancesAdded'='0' AND r->'policy'=p;
 r:=refresh_approved_commercial_v1('{"schema":1,"sell":[],"advertise":[]}'::jsonb);ASSERT r->>'paused'='true' AND r->'policy'='{"schema":1,"sell":[],"advertise":[]}'::jsonb;
 r:=commercial_registration_review_v1('business-2');
 ASSERT r#>>'{businesses,0,name}'='Prior listing' AND r#>>'{subscriptions,0,kind}'='listing';
 ASSERT position('example.invalid' in r::text)=0 AND position('PLN_' in r::text)=0;
 ASSERT public_final_admin_queue('bad',0)->>'status'='403';
 r:=public_final_admin_queue('fixture',0);
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(r#>'{result,items}') v WHERE v->>'name'='Business 2' AND v#>>'{commercialReview,sellingState}'='eligible');
 UPDATE finance_provider_snapshot SET data=jsonb_set(data,'{current}','false');
 ASSERT commercial_selling_state_v1('business-1')='history_refresh_required';
 r:=refresh_approved_commercial_v1(p);ASSERT (r#>'{policy,sell}') ? 'business-2';
END $$;
ROLLBACK;
