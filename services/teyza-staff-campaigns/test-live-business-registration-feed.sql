\set ON_ERROR_STOP on
-- Disposable fixture database; never run this file on production.
CREATE SCHEMA teyza_registration;
REVOKE ALL ON SCHEMA teyza_registration FROM PUBLIC;
CREATE TABLE teyza_registration.applications(registration_id text PRIMARY KEY, record jsonb, source text, status text, submitted_at timestamptz);
CREATE TABLE teyza_registration.public_final_submissions(intake_id uuid PRIMARY KEY,registration_id text UNIQUE,snapshot_hash text,review_revision integer,mode text,state text,submitted_at timestamptz);
CREATE TABLE teyza_registration.real_business_attestations(intake_id uuid PRIMARY KEY,business_name text,province text);
CREATE TABLE teyza_registration.real_location_requests(intake_id uuid PRIMARY KEY,location_data jsonb);
CREATE TABLE teyza_registration.public_membership_intents(intake_id uuid PRIMARY KEY,snapshot_hash text,review_revision integer,mode text,welcome_voucher boolean,voucher_consultant uuid);
\ir live-business-registration-feed.sql
DO $test$
DECLARE aid uuid:=gen_random_uuid(); nid uuid:=gen_random_uuid(); tok bytea:=decode('9651','hex'); nt bytea:=decode('9652','hex');
 p uuid:=gen_random_uuid(); q uuid:=gen_random_uuid(); z uuid:=gen_random_uuid(); res jsonb;
BEGIN
 INSERT INTO teyza.accounts VALUES(aid,'active',true,'feed-admin@example.org'),(nid,'active',true,'feed-nbc@example.org');
 INSERT INTO teyza.staff_credentials VALUES(aid,true,'feed-admin@example.org'),(nid,true,'feed-nbc@example.org');
 INSERT INTO teyza.staff_assignments VALUES(aid,'admin',NULL,'active'),(nid,'nbc','Gauteng','active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(tok,aid,'admin',NULL),(nt,nid,'nbc','Gauteng');
 res:=teyza.dashboard_business_feed_v1(tok,'all',0)->'result';
 ASSERT res->>'feed'='connected' AND res->'counts'->>'total'='0';
 INSERT INTO teyza_registration.applications VALUES
 ('draft','{"business":{"name":"Unsubmitted draft"}}','self_registered','draft',NULL),
 ('approved-1','{"business":{"name":"Approved shop","province":"Gauteng"},"location":{"area":"Wendywood","province":"Gauteng"},"private":{"email":"secret@example.org"}}','self_registered','approved','2026-12-09 08:00:00+02');
 INSERT INTO teyza_registration.public_final_submissions VALUES
 (p,'approved-1','first',1,'card','approved','2026-12-09 08:00:00+02'),
 (q,NULL,'second',1,'voucher','pending_review','2026-12-10 09:00:00+02'),
 (z,NULL,'third',1,'card','pending_review','2026-12-10 10:00:00+02');
 INSERT INTO teyza_registration.real_business_attestations VALUES(p,'Old approved duplicate','Gauteng'),(q,'Pending shop','KwaZulu-Natal'),(z,'Another shop','Gauteng');
 INSERT INTO teyza_registration.real_location_requests VALUES(q,'{"area":"Durban","province":"KwaZulu-Natal","latitude":-29.8,"longitude":31}'),(z,'{"area":"Alexandra","province":"Gauteng"}');
 INSERT INTO teyza_registration.public_membership_intents VALUES(q,'second',1,'voucher',false,nid),(z,'wrong-snapshot',1,'card',false,NULL);
 res:=teyza.dashboard_business_feed_v1(tok,'all',0)->'result';
 ASSERT res->'counts' = '{"total":3,"selfRegistered":1,"nbcReferred":1,"unknown":1,"pending":2}'::jsonb;
 ASSERT res->'items'->0->>'area'='Alexandra' AND res->'items'->0->>'business_name'='Another shop';
 ASSERT (res->'items'->0->>'registered_at')::timestamptz='2026-12-10 10:00:00+02'::timestamptz;
 ASSERT res->'items'->1->>'area'='Durban' AND res->'items'->2->>'area'='Wendywood';
 ASSERT res::text NOT LIKE '%secret@example.org%' AND res::text NOT LIKE '%latitude%' AND res::text NOT LIKE '%row_key%';
 ASSERT teyza.dashboard_business_feed_v1(tok,'approved',0)->'result'->>'total'='1';
 ASSERT teyza.dashboard_business_feed_v1(tok,'pending',0)->'result'->>'total'='2';
 ASSERT teyza.dashboard_business_feed_v1(tok,'all',50)->'result'->'items'='[]'::jsonb;
 -- Approval transitions the same submission into an application, not a second record.
 INSERT INTO teyza_registration.applications VALUES('approved-2','{"business":{"name":"Pending shop","province":"KwaZulu-Natal"},"location":{"area":"Durban"}}','nbc_referral','approved','2026-12-10 09:00:00+02');
 UPDATE teyza_registration.public_final_submissions SET registration_id='approved-2',state='approved' WHERE intake_id=q;
 res:=teyza.dashboard_business_feed_v1(tok,'all',0)->'result';
 ASSERT res->'counts'->>'total'='3' AND res->'counts'->>'pending'='1';
 ASSERT teyza.dashboard_business_feed_v1(nt,'all',0)->>'status'='403';
 ASSERT teyza.dashboard_business_feed_v1(decode('ffff','hex'),'all',0)->>'status'='403';
 ASSERT teyza.dashboard_business_feed_v1(tok,'invalid',0)->>'status'='400';
 ASSERT teyza.dashboard_business_feed_v1(tok,'all',-1)->>'status'='400';
 ASSERT has_function_privilege('teyza_staff_app','teyza.dashboard_business_feed_v1(bytea,text,integer)','EXECUTE');
 ASSERT NOT has_table_privilege('teyza_staff_app','teyza_registration.dashboard_business_rows_v1','SELECT');
 UPDATE teyza.staff_credentials SET enabled=false WHERE account_id=aid;
 ASSERT teyza.dashboard_business_feed_v1(tok,'all',0)->>'status'='403';
END $test$;
