-- Run after test-dispatch.sql and test-save-send.sql in the isolated fixture.
ALTER TABLE teyza.nbc_prospects ADD name text;
ALTER TABLE teyza.nbc_prospects ADD area text;
ALTER TABLE teyza.nbc_prospects ADD location_basis text;
\ir mailbox-correspondence.sql
DO $test$
DECLARE uid uuid:=gen_random_uuid(); nid uuid:=gen_random_uuid(); tok bytea:=decode('51','hex'); ntok bytea:=decode('52','hex');
 p text:='ovt_'||repeat('e',64); q text:='ovt_'||repeat('f',64); e text:='correspondence@example.org'; entry jsonb; r jsonb;
BEGIN
 INSERT INTO teyza.accounts VALUES(uid,'active',true,'mailbox-admin@example.org'),(nid,'active',true,'mailbox-nbc@example.org');
 INSERT INTO teyza.staff_credentials VALUES(uid,true,'mailbox-admin@example.org'),(nid,true,'mailbox-nbc@example.org');
 INSERT INTO teyza.staff_assignments VALUES(uid,'admin',NULL,'active'),(nid,'nbc','Gauteng','active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(tok,uid,'admin',NULL),(ntok,nid,'nbc','Gauteng');
 entry:=jsonb_build_object('placeId',p,'name','Fixture business','area','Fixture area','province','KwaZulu-Natal');
 ASSERT teyza.mailbox_correspondence_state(tok,p,e)->>'state'='ready';
 ASSERT teyza.mailbox_correspondence_record(tok,p,e,entry,'Actual support reply',false)->>'status'='403';
 ASSERT teyza.mailbox_correspondence_record(ntok,p,e,entry,'Actual support reply',true)->>'status'='403';
 ASSERT teyza.mailbox_correspondence_record(tok,p,e,entry,'Actual support reply',true)->>'status'='200';
 ASSERT teyza.mailbox_correspondence_state(tok,p,e)->>'state'='recorded';
 ASSERT teyza.mailbox_correspondence_state(tok,q,e)->>'state'='locked';
 ASSERT teyza.mailbox_correspondence_state(tok,p,'other@example.org')->>'state'='locked';
 ASSERT teyza.mailbox_correspondence_record(tok,p,e,entry,'Duplicate',true)->>'status'='409';
 ASSERT EXISTS(SELECT 1 FROM teyza.nbc_prospects WHERE place_id=p AND consultant=uid);
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_permission WHERE place_id=p);
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE place_id=p AND action IN ('email_consent','email_sent'));
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.mail_v6_jobs WHERE place_id=p);
 ASSERT NOT has_table_privilege('teyza_staff_app','teyza.mailbox_correspondence_sent','INSERT');
 UPDATE teyza.staff_sessions SET last_activity_at=statement_timestamp()-interval '6 minutes' WHERE token_hash=tok;
 ASSERT teyza.mailbox_correspondence_state(tok,p,e)->>'state'='unavailable';
END $test$;
