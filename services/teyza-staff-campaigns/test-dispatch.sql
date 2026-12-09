-- Isolated PostgreSQL fixture for the staff authorization and CRM boundaries.
CREATE SCHEMA teyza;
CREATE ROLE teyza_staff_app;
CREATE ROLE teyza_mail_live;
CREATE TABLE teyza.nbc_prospects(place_id text PRIMARY KEY,consultant uuid,province text);
CREATE TABLE teyza.staff_sessions(token_hash bytea PRIMARY KEY,account_id uuid,role text,province text);
CREATE TABLE teyza.nbc_operations_events(place_id text,actor uuid,action text);
CREATE TABLE teyza.mail_v6_suppression(recipient text);
CREATE TABLE teyza.mail_v6_jobs(id uuid PRIMARY KEY,place_id text UNIQUE,actor uuid,province text,session_hash bytea,recipient text UNIQUE,subject text,body text,consent_ref text,artwork boolean,status text,attempted_at timestamptz,accepted_at timestamptz,note text);
CREATE FUNCTION teyza.email_v72_open(bytea,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('status',CASE WHEN EXISTS(SELECT 1 FROM teyza.staff_sessions WHERE token_hash=$1) THEN 200 ELSE 403 END) $$;
\ir voucher-dispatch.sql
DO $test$
DECLARE place text:='ovt_'||repeat('a',64); who uuid:=gen_random_uuid(); tok bytea:=decode('01','hex'); job uuid; r jsonb;
BEGIN
 INSERT INTO teyza.nbc_prospects VALUES(place,who,'KwaZulu-Natal');
 INSERT INTO teyza.staff_sessions VALUES(tok,who,'nbc','Gauteng');
 INSERT INTO teyza.nbc_operations_events VALUES(place,who,'email_consent');
 r:=teyza.voucher_campaign_reserve(tok,place,'shop@example.org','Voucher','Reviewed content','Reply on file');
 ASSERT r->>'status'='403';
 UPDATE teyza.staff_sessions SET province='KwaZulu-Natal';
 INSERT INTO teyza.mail_v6_suppression VALUES('shop@example.org');
 r:=teyza.voucher_campaign_reserve(tok,place,'shop@example.org','Voucher','Reviewed content','Reply on file');
 ASSERT r->>'status'='403';
 DELETE FROM teyza.mail_v6_suppression;
 r:=teyza.voucher_campaign_reserve(tok,place,'shop@example.org','Voucher','Reviewed content','Reply on file');
 ASSERT r->>'status'='200'; job:=(r->>'id')::uuid;
 ASSERT teyza.voucher_campaign_allowed(tok,job);
 ASSERT NOT teyza.voucher_campaign_allowed(decode('02','hex'),job);
 r:=teyza.voucher_campaign_reserve(tok,place,'shop@example.org','Voucher','Reviewed content','Reply on file');
 ASSERT r->>'status'='409';
 INSERT INTO teyza.nbc_operations_events VALUES(place,who,'opt_out');
 ASSERT NOT teyza.voucher_campaign_allowed(tok,job);
 ASSERT teyza.voucher_campaign_finish(tok,job,'blocked');
 ASSERT NOT teyza.voucher_campaign_finish(tok,job,'accepted');
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE action='email_sent');
END $test$;
