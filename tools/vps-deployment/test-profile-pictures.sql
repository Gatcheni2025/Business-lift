\set ON_ERROR_STOP on
BEGIN;
CREATE ROLE teyza_staff_app;CREATE ROLE teyza_approved_listing_reader;CREATE ROLE teyza_real_review;
CREATE ROLE teyza_commerce_api;CREATE ROLE teyza_commerce_payment;CREATE ROLE teyza_commerce_moderator;CREATE ROLE teyza_public_evidence;CREATE ROLE teyza_local_api;
CREATE SCHEMA teyza_registration;
CREATE SCHEMA tz_local;
CREATE SCHEMA teyza;
GRANT USAGE ON SCHEMA tz_local TO teyza_local_api;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_staff_app;
CREATE TABLE teyza.accounts(id uuid PRIMARY KEY,email text,status text,email_verified boolean);
INSERT INTO teyza.accounts VALUES('00000000-0000-4000-a000-000000000001','admin@example.test','active',true),('00000000-0000-4000-a000-000000000002','shop@example.test','active',true);
CREATE TABLE teyza.staff_credentials AS SELECT id account_id,email login_email,true enabled FROM teyza.accounts;
CREATE TABLE teyza.staff_assignments AS SELECT id account_id,'admin' role,'active' status FROM teyza.accounts;
CREATE TABLE teyza_registration.applications(registration_id text PRIMARY KEY,owner_id uuid,status text,record jsonb);
INSERT INTO teyza_registration.applications VALUES('00000000-0000-4000-a000-000000000003','00000000-0000-4000-a000-000000000002','approved','{"business":{"name":"Fixture","locationPublicationConsent":true}}');
CREATE TABLE teyza_registration.owner_intake(intake_id text,verified_email text);
CREATE TABLE teyza_registration.public_final_submissions(intake_id text,registration_id text);
CREATE TABLE teyza_registration.owner_operation_preferences(registration_id text,preferences jsonb,publish_call boolean,publish_whatsapp boolean);
CREATE FUNCTION teyza_registration.active_admin(bytea) RETURNS uuid LANGUAGE sql AS $$SELECT CASE WHEN $1='review'::bytea THEN '00000000-0000-4000-a000-000000000001'::uuid WHEN $1='self'::bytea THEN '00000000-0000-4000-a000-000000000002'::uuid END$$;
CREATE FUNCTION teyza_registration.commerce_listing_active(text) RETURNS boolean LANGUAGE sql AS $$SELECT EXISTS(SELECT FROM teyza_registration.applications WHERE registration_id=$1 AND status='approved')$$;
CREATE FUNCTION tz_local.owner_id(text,text,text,text) RETURNS text LANGUAGE sql AS $$SELECT registration_id FROM teyza_registration.applications WHERE $1='owner' AND $2='google.com' AND $3='verified' AND $4='shop@example.test'$$;
\i test-existing-photos.sql
\i pictures.sql
DO $$
DECLARE
 reg text:='00000000-0000-4000-a000-000000000003';
 png bytea:=decode('ffd8ff'||repeat('01',153)||'ffd9','hex');
 newer bytea:=decode('ffd8ff'||repeat('02',155)||'ffd9','hex');
 ans jsonb; prior uuid; submitted uuid; digest text;
BEGIN
 ASSERT NOT has_table_privilege('teyza_local_api','tz_local.logo_proposals','SELECT');
 ASSERT NOT has_table_privilege('teyza_staff_app','tz_local.account_pictures','SELECT');
 ASSERT NOT has_function_privilege('teyza_local_api','teyza_registration.staff_logo_v1(bytea,text,uuid,integer)','EXECUTE');
 ASSERT NOT has_function_privilege('teyza_staff_app','tz_local.edit_picture_v1(text,text,text,text,text,text,text,bytea)','EXECUTE');
 ASSERT teyza_registration.staff_logo_v1('wrong','list',NULL,0)->>'code'='403';
 ans:=tz_local.edit_picture_v1('shopper','','','',NULL,'save','empty',png);
 ASSERT decode(ans->>'photo','base64')=png;
 ASSERT tz_local.edit_picture_v1('other','','','',NULL,'read',null,NULL)->>'photo' IS NULL;
 ASSERT tz_local.edit_picture_v1('shopper','','','',NULL,'save','empty',png)->>'code'='409';
 ans:=tz_local.edit_picture_v1('shopper','','','',NULL,'save',ans->>'revision',newer);
 ASSERT decode(ans->>'photo','base64')=newer;
 ASSERT tz_local.edit_picture_v1('shopper','','','',NULL,'remove',ans->>'revision',NULL)->>'photo' IS NULL;
 ASSERT teyza_registration.staff_logo_v1('review','list',NULL,0)->>'total'='0';
 ASSERT tz_local.edit_picture_v1('other','google.com','verified','shop@example.test',reg,'save','empty:',png)->>'code'='403';
 ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'save','empty:',png);
 ASSERT ans->>'photo' IS NULL AND decode(ans->>'pending','base64')=png;
 prior:=(teyza_registration.staff_logo_v1('review','list',NULL,0)#>>'{items,0,revision}')::uuid;
 ASSERT prior IS NOT NULL;
 ASSERT teyza_registration.staff_logo_v1('self','approve',prior,0)->>'code'='403';
 ASSERT decode(teyza_registration.staff_logo_v1('review','preview',prior,0)->>'image','base64')=png;
 ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'save',ans->>'revision',newer);
 submitted:=split_part(ans->>'revision',':',1)::uuid;
 ASSERT teyza_registration.staff_logo_v1('review','approve',prior,0)->>'code'='409';
 ASSERT teyza_registration.staff_logo_v1('review','approve',submitted,0)->>'state'='approve';
 digest:=encode(sha256(newer),'hex');
 ASSERT teyza_registration.public_business_photo_read(reg,digest)=newer;
 ASSERT teyza_registration.listing_card_public_fields(reg)->>'logoUrl'='https://teyza.co.za/public-business-logos/'||reg||'-'||digest||'.jpg';
 ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'read',NULL,NULL);
 ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'save',ans->>'revision',png);
 ASSERT decode(ans->>'photo','base64')=newer AND decode(ans->>'pending','base64')=png;
 ASSERT teyza_registration.staff_logo_v1('review','decline',split_part(ans->>'revision',':',1)::uuid,0)->>'state'='decline';
 ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'read',NULL,NULL);
 ASSERT ans->>'declined'='true' AND ans->>'pending' IS NULL;
 ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'save',ans->>'revision',png);
 ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'cancel',ans->>'revision',NULL);
 ASSERT decode(ans->>'photo','base64')=newer AND ans->>'pending' IS NULL;
 ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'remove',ans->>'revision',NULL);
 ASSERT ans->>'photo' IS NULL AND ans->>'pending' IS NULL;
 ASSERT teyza_registration.public_business_photo_read(reg,digest) IS NULL;
 ASSERT teyza_registration.listing_card_public_fields(reg)->>'logoUrl' IS NULL;
END $$;
-- Start with an existing upload from the old review-only client.
DO $$
DECLARE reg text:='00000000-0000-4000-a000-000000000003';
  img bytea:=decode('ffd8ff'||repeat('05',153)||'ffd9','hex'); ans jsonb;
BEGIN
  ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'read',NULL,NULL);
  ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'save',ans->>'revision',img);
  ASSERT decode(ans->>'pending','base64')=img;
END $$;
\i instant-pictures.sql
-- Re-running the same migration must be safe.
\i instant-pictures.sql
DO $$
DECLARE reg text:='00000000-0000-4000-a000-000000000003';
  img bytea:=decode('ffd8ff'||repeat('05',153)||'ffd9','hex');
  newer bytea:=decode('ffd8ff'||repeat('06',155)||'ffd9','hex');
  ans jsonb; oldrev text; digest text;
BEGIN
  ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'read',NULL,NULL);
  ASSERT ans->>'instant'='true' AND decode(ans->>'pending','base64')=img;
  oldrev:=ans->>'revision';
  ASSERT tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'save',oldrev,img)->>'code'='409';
  ASSERT tz_local.edit_picture_v1('other','google.com','verified','shop@example.test',reg,'save','live:'||oldrev,img)->>'code'='403';
  ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'save','live:'||oldrev,img);
  ASSERT decode(ans->>'photo','base64')=img AND ans->>'pending' IS NULL AND ans->>'instant'='true';
  digest:=encode(sha256(img),'hex');
  ASSERT teyza_registration.public_business_photo_read(reg,digest)=img;
  ASSERT teyza_registration.listing_card_public_fields(reg)->>'logoUrl'='https://teyza.co.za/public-business-logos/'||reg||'-'||digest||'.jpg';
  ASSERT teyza_registration.staff_logo_v1('review','list',NULL,0)->>'total'='0';
  ASSERT EXISTS(SELECT FROM teyza_registration.public_business_photo_audit a WHERE a.registration_id=reg AND a.sha256=digest AND a.actor_kind='owner' AND a.owner_id=a.reviewer_id);
  ASSERT tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'save','live:'||oldrev,newer)->>'code'='409';
  ans:=tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'save','live:'||(ans->>'revision'),newer);
  ASSERT decode(ans->>'photo','base64')=newer AND ans->>'pending' IS NULL;
  ASSERT teyza_registration.public_business_photo_read(reg,digest) IS NULL;
  ASSERT (SELECT status FROM teyza_registration.applications WHERE registration_id=reg)='approved';
  UPDATE teyza_registration.applications SET record=jsonb_set(record,'{business,locationPublicationConsent}','false') WHERE registration_id=reg;
  ASSERT tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'read',NULL,NULL)->>'instant'='false';
  ASSERT tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'save','live:'||(ans->>'revision'),img)->>'code'='403';
  UPDATE teyza_registration.applications SET status='pending' WHERE registration_id=reg;
  ASSERT tz_local.edit_picture_v1('owner','google.com','verified','shop@example.test',reg,'save','live:'||(ans->>'revision'),img)->>'code'='403';
  ans:=tz_local.edit_picture_v1('shopper2','','','',NULL,'save','empty',img);
  ASSERT decode(ans->>'photo','base64')=img AND ans->>'pending' IS NULL;
  ASSERT tz_local.edit_picture_v1('different','','','',NULL,'read',NULL,NULL)->>'photo' IS NULL;
END $$;
ROLLBACK;
