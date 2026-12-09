-- Run after test-dispatch.sql in the same isolated fixture database.
-- Reproduce the live session columns used by the new permission-aware path.
ALTER TABLE teyza.staff_sessions ADD absolute_expires_at timestamptz DEFAULT statement_timestamp()+interval '1 hour';
ALTER TABLE teyza.staff_sessions ADD last_activity_at timestamptz DEFAULT statement_timestamp();
CREATE TABLE teyza.accounts(id uuid PRIMARY KEY,status text,email_verified boolean,email text);
CREATE TABLE teyza.staff_credentials(account_id uuid PRIMARY KEY,enabled boolean,login_email text);
CREATE TABLE teyza.staff_assignments(account_id uuid PRIMARY KEY,role text,province text,status text);
-- Fixture for the existing, independently authorized CRM event-save operation.
CREATE FUNCTION teyza.nbc_ops_v5(p_token bytea,p_action text,p_place text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE u uuid; prov text;
BEGIN
 SELECT account_id INTO u FROM teyza.staff_sessions WHERE token_hash=p_token;
 prov:=p_data->'entry'->>'province';
 IF u IS NULL OR p_action<>'event' OR p_data->>'action'<>'email_consent'
 OR p_data->'attested' IS DISTINCT FROM 'true'::jsonb OR length(p_data->>'evidence')<3
 THEN RETURN jsonb_build_object('status',403); END IF;
 INSERT INTO teyza.nbc_prospects VALUES(p_place,u,prov) ON CONFLICT DO NOTHING;
 INSERT INTO teyza.nbc_operations_events VALUES(p_place,u,'email_consent');
 RETURN jsonb_build_object('status',200);
END $$;
\ir voucher-save-send.sql
DO $test$
DECLARE admin_id uuid:=gen_random_uuid(); nbc_id uuid:=gen_random_uuid(); admin_token bytea:=decode('11','hex'); nbc_token bytea:=decode('12','hex');
 p text:='ovt_'||repeat('c',64); q text:='ovt_'||repeat('d',64); e text:='new-shop@example.org'; entry jsonb; r jsonb; j uuid;
BEGIN
 INSERT INTO teyza.accounts VALUES(admin_id,'active',true,'admin@example.org'),(nbc_id,'active',true,'nbc@example.org');
 INSERT INTO teyza.staff_credentials VALUES(admin_id,true,'admin@example.org'),(nbc_id,true,'nbc@example.org');
 INSERT INTO teyza.staff_assignments VALUES(admin_id,'admin',NULL,'active'),(nbc_id,'nbc','Gauteng','active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(admin_token,admin_id,'admin',NULL),(nbc_token,nbc_id,'nbc','Gauteng');
 entry:=jsonb_build_object('placeId',p,'name','Fixture shop','area','Fixture area','province','KwaZulu-Natal');
 ASSERT teyza.voucher_campaign_state(admin_token,p,e)->>'state'='permission_required';
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.nbc_prospects WHERE place_id=p);
 ASSERT teyza.voucher_campaign_prepare(admin_token,p,e,entry,NULL)->>'status'='409';
 ASSERT teyza.voucher_campaign_prepare(nbc_token,p,e,entry,'Actual permission')->>'status'='403';
 ASSERT teyza.voucher_campaign_prepare(admin_token,p,e,entry,'Verified permission record')->>'status'='200';
 ASSERT EXISTS(SELECT 1 FROM teyza.nbc_prospects WHERE place_id=p AND consultant=admin_id);
 ASSERT EXISTS(SELECT 1 FROM teyza.voucher_campaign_permission WHERE place_id=p AND recipient=e AND verified_by=admin_id::text);
 ASSERT teyza.voucher_campaign_state(admin_token,p,e)->>'state'='ready';
 ASSERT teyza.voucher_campaign_prepare(admin_token,p,e,entry,NULL)->>'status'='200';
 ASSERT teyza.voucher_campaign_reserve_one_click(admin_token,p,'other@example.org','Offer','Reviewed text')->>'status'='403';
 r:=teyza.voucher_campaign_reserve_one_click(admin_token,p,e,'Offer','Reviewed text');
 ASSERT r->>'status'='200';j:=(r->>'id')::uuid;
 ASSERT teyza.voucher_campaign_state(admin_token,p,e)->>'state'='attempting';
 ASSERT teyza.voucher_campaign_allowed(admin_token,j);
 ASSERT teyza.voucher_campaign_reserve_one_click(admin_token,p,e,'Offer','Duplicate')->>'status'='409';
 ASSERT teyza.voucher_campaign_state(admin_token,q,e)->>'state'='locked';
 ASSERT teyza.voucher_campaign_finish(admin_token,j,'accepted');
 ASSERT teyza.voucher_campaign_state(admin_token,p,e)->>'state'='accepted';
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE place_id=p AND action='email_sent');
 ASSERT teyza.voucher_campaign_state(nbc_token,p,e)->>'state'='unavailable';
 UPDATE teyza.staff_sessions SET last_activity_at=statement_timestamp()-interval '6 minutes' WHERE token_hash=admin_token;
 ASSERT teyza.voucher_campaign_state(admin_token,p,e)->>'state'='unavailable';
 ASSERT NOT has_function_privilege('teyza_staff_app','teyza.voucher_campaign_reserve(bytea,text,text,text,text,text)','EXECUTE');
 ASSERT NOT has_table_privilege('teyza_staff_app','teyza.voucher_campaign_permission','INSERT');
END $test$;
