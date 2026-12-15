\set ON_ERROR_STOP on
BEGIN;
CREATE SCHEMA teyza_registration;
CREATE SCHEMA teyza;
CREATE ROLE teyza_staff_app;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_staff_app;
SET search_path TO teyza_registration,pg_catalog;
CREATE TABLE applications(registration_id text PRIMARY KEY,owner_id uuid,status text,record jsonb,submitted_at timestamptz DEFAULT now());
CREATE TABLE approved_location_followups(registration_id text,request_id uuid DEFAULT gen_random_uuid(),state text,accuracy_m double precision,latitude double precision DEFAULT -29.85,longitude double precision DEFAULT 31.02,submitted_at timestamptz DEFAULT now());
CREATE TABLE owner_ad_address_confirmations(registration_id text,owner_id uuid,address_snapshot jsonb,confirmed_at timestamptz DEFAULT now());
CREATE FUNCTION active_admin(bytea) RETURNS uuid LANGUAGE sql AS $$SELECT CASE WHEN $1='fixture-admin'::bytea THEN '00000000-0000-4000-a000-000000000001'::uuid END$$;
CREATE FUNCTION ad_address_snapshot(jsonb) RETURNS jsonb LANGUAGE sql AS $$SELECT $1->'location'$$;
INSERT INTO applications(registration_id,owner_id,status,record)
 SELECT i::text,gen_random_uuid(),'approved',jsonb_build_object('business',jsonb_build_object('name','Shop '||i),'claim',jsonb_build_object('kind',CASE WHEN i=3 THEN 'existing' ELSE 'new' END),'location',jsonb_build_object('address','Durban','mapPublicationPending',true),'private','never-publish') FROM generate_series(1,24) i;
INSERT INTO approved_location_followups(registration_id,state,accuracy_m) VALUES ('1','pending_review',18),('2','needs_correction',30),('3','superseded',12);
INSERT INTO owner_ad_address_confirmations(registration_id,owner_id,address_snapshot) SELECT registration_id,owner_id,CASE WHEN registration_id='2' THEN '{}'::jsonb ELSE record->'location' END FROM applications WHERE registration_id IN ('1','2');
UPDATE applications SET record=jsonb_set(record,'{location}',jsonb_build_object('latitude',-29.85,'longitude',31.02,'mapPublicationPending',false)) WHERE registration_id='24';
UPDATE applications SET record=jsonb_set(record,'{location}',jsonb_build_object('address','Missing legacy coordinates')) WHERE registration_id='23';
UPDATE applications SET record=jsonb_set(record,'{location}',jsonb_build_object('latitude',0,'longitude',0)) WHERE registration_id='22';
UPDATE applications SET status='pending_review' WHERE registration_id='21';
\i map-inbox.sql
SET ROLE teyza_staff_app;
DO $$ DECLARE r jsonb;BEGIN
 BEGIN PERFORM staff_business_inbox_v1('wrong','all',0);RAISE EXCEPTION 'invalid token accepted';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM staff_business_inbox_v1('fixture-admin','bad',0);RAISE EXCEPTION 'invalid filter accepted';EXCEPTION WHEN invalid_parameter_value THEN NULL;END;
 SELECT staff_business_inbox_v1('fixture-admin','all',0) INTO r;
 ASSERT r->>'pending'='22' AND r->>'gpsPending'='1' AND r->>'needsCorrection'='1' AND r->>'awaitingCapture'='20' AND r->>'total'='24' AND jsonb_array_length(r->'items')=20;
 ASSERT position('never-publish' IN r::text)=0;
 ASSERT r#>>'{items,0,id}'='1';
 ASSERT jsonb_array_length(staff_business_inbox_v1('fixture-admin','all',20)->'items')=4;
 ASSERT staff_business_inbox_v1('fixture-admin','confirmed',0)->>'total'='1';
 ASSERT staff_business_inbox_v1('fixture-admin','claimed',0)#>>'{items,0,id}'='3';
 ASSERT staff_business_inbox_v1('fixture-admin','correction',0)#>>'{items,0,id}'='2';
 ASSERT staff_business_inbox_v1('fixture-admin','pending',0)->>'total'='22';
 ASSERT staff_business_inbox_v1('fixture-admin','pending',20)->>'total'='22';
 ASSERT staff_business_inbox_v1('fixture-admin','pending',0)#>>'{items,0,latitude}'='-29.85';
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(staff_business_inbox_v1('fixture-admin','pending',0)->'items') e WHERE e->>'id' IN ('21','24'));
 ASSERT NOT EXISTS(SELECT FROM jsonb_array_elements(staff_business_inbox_v1('fixture-admin','pending',20)->'items') e WHERE e->>'id' IN ('21','24'));
 ASSERT NOT has_table_privilege(current_user,'teyza_registration.approved_location_followups','SELECT');
END $$;
ROLLBACK;
