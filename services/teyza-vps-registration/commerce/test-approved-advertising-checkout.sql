-- Run only in an isolated CI database. No provider or production data.
CREATE SCHEMA teyza_registration;
SET search_path=teyza_registration,public;
CREATE TABLE applications(registration_id text PRIMARY KEY,status text,active boolean,address_ready boolean);
CREATE TABLE commerce_growth_clearance(registration_id text,service text,environment text,revoked_at timestamptz,PRIMARY KEY(registration_id,service,environment));
CREATE TABLE commerce_growth_payments(payment_id uuid PRIMARY KEY,registration_id text,service text,environment text,reference text,email text,draft_revision int,draft jsonb,blocks int,amount_cents int,state text DEFAULT 'initializing');
CREATE UNIQUE INDEX one_unresolved ON commerce_growth_payments(registration_id,service,environment) WHERE state IN ('initializing','pending','refund_review');
CREATE TABLE commerce_advertising_campaigns(registration_id text,publication_state text,ends_at timestamptz);
CREATE TABLE commerce_selling_entitlements(registration_id text,ends_at timestamptz);
CREATE TABLE ad_creative_assets(registration_id text,creative_id uuid,offer_price text,area text);
CREATE FUNCTION commerce_listing_active(p text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM applications WHERE registration_id=p AND status='approved' AND active)$$;
CREATE FUNCTION advertising_address_ready(p text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM applications WHERE registration_id=p AND address_ready)$$;
CREATE FUNCTION public_owner_growth(u text,p text,s text,e text,r text,d text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT CASE WHEN p='google.com' AND s=u AND e=u||'@example.invalid' AND EXISTS(SELECT 1 FROM applications WHERE registration_id=u)
 THEN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',u,'advertise',jsonb_build_object('revision',1,'details',jsonb_build_object('title','Fresh offer','message','Explore our local offer','mode','once','capped',true,'blocks',1,'creativeId','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa','offerPrice','R15','area','Durban')),'sell',jsonb_build_object('revision',1,'details','{"interested":true}'::jsonb)))
 ELSE jsonb_build_object('status',403) END
$$;
CREATE FUNCTION commerce_growth_projection(p commerce_growth_payments,created boolean) RETURNS jsonb LANGUAGE sql AS $$SELECT jsonb_build_object('paymentId',p.payment_id,'amountCents',p.amount_cents,'created',created)$$;
INSERT INTO applications VALUES('approved','approved',true,true),('future','pending',true,true),('revoked','approved',true,true),('inactive','approved',false,true),('address','approved',true,false),('paid','approved',true,true),('legacy','approved',true,true),('test','approved',true,true),('image','approved',true,true),('refund','approved',true,true);
INSERT INTO ad_creative_assets SELECT registration_id,'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa','R15','Durban' FROM applications WHERE registration_id<>'image';
INSERT INTO commerce_growth_clearance VALUES('revoked','advertise','live',now()),('legacy','sell','live',NULL);
INSERT INTO commerce_advertising_campaigns VALUES('paid','published',now()+interval '1 day');
INSERT INTO commerce_growth_payments(payment_id,registration_id,service,environment,reference,email,draft_revision,draft,blocks,amount_cents,state) VALUES('bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb','refund','advertise','live','existing','refund@example.invalid',1,'{}',1,2900,'refund_review');
\ir 020_approved_advertising_checkout.sql
CREATE FUNCTION trial(u text,svc text DEFAULT 'advertise',env text DEFAULT 'live',rev int DEFAULT 1) RETURNS jsonb LANGUAGE sql AS $$SELECT commerce_growth_claim(u,'google.com',u,u||'@example.invalid',svc,rev,gen_random_uuid(),env)$$;
DO $test$
DECLARE a jsonb;b jsonb;
BEGIN
 ASSERT commerce_approved_advertising('approved');
 ASSERT commerce_approved_advertising('legacy');
 ASSERT NOT commerce_approved_advertising('future');
 ASSERT NOT commerce_approved_advertising('revoked');
 ASSERT NOT commerce_approved_advertising('inactive');
 ASSERT commerce_approved_advertising('address');
 ASSERT trial('future')->>'status'='403';
 ASSERT trial('inactive')->>'status'='403';
 ASSERT trial('revoked')->>'status'='409';
 ASSERT trial('address')->>'status'='409';
 ASSERT trial('paid')->>'status'='409';
 ASSERT trial('image')->>'status'='409';
 ASSERT trial('refund')->>'status'='409';
 ASSERT trial('test','advertise','test')->>'status'='409';
 ASSERT trial('approved','sell','live')->>'status'='503';
 ASSERT trial('approved','sell','test')->>'status'='409';
 ASSERT trial('approved','advertise','live',2)->>'status'='409';
 ASSERT commerce_growth_claim('approved','google.com','other','approved@example.invalid','advertise',1,gen_random_uuid(),'live')->>'status'='403';
 a:=trial('approved');b:=trial('approved');
 ASSERT a->>'status'='200' AND a#>>'{result,amountCents}'='2900';
 ASSERT a#>>'{result,paymentId}'=b#>>'{result,paymentId}';
 ASSERT a#>>'{result,created}'='true' AND b#>>'{result,created}'='false';
 ASSERT trial('legacy')->>'status'='200';
 UPDATE applications SET status='approved' WHERE registration_id='future';
 ASSERT commerce_approved_advertising('future');
 ASSERT trial('future')->>'status'='200';
 ASSERT (SELECT count(*) FROM commerce_growth_clearance)=2;
 ASSERT (SELECT count(*) FROM commerce_growth_payments)=4;
END $test$;
