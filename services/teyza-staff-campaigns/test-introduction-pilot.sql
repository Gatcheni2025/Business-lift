-- Isolated fixture using the legacy queue contract, not a live send.
ALTER TABLE teyza.mail_v6_jobs ADD provider_id text;
ALTER TABLE teyza.mail_v6_jobs ALTER COLUMN status SET DEFAULT 'queued';
CREATE TABLE teyza.mail_v6_policy(singleton boolean PRIMARY KEY,enabled boolean NOT NULL,recipient text NOT NULL);
CREATE FUNCTION teyza.mail_v6_staff(p_token bytea,p_action text,p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE u record; j uuid:=gen_random_uuid(); p teyza.nbc_prospects%ROWTYPE;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 SELECT * INTO p FROM teyza.nbc_prospects WHERE place_id=p_data->>'placeId';
 IF u.actor IS NULL OR p_action<>'queue' OR p.consultant IS DISTINCT FROM u.actor
 OR NOT EXISTS(SELECT 1 FROM teyza.mail_v6_policy WHERE singleton AND enabled AND recipient=p_data->>'recipient')
 OR NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE place_id=p.place_id AND action='email_consent' AND actor=u.actor)
 OR p_data->'attested' IS DISTINCT FROM 'true'::jsonb
 OR p_data->>'evidence' NOT LIKE 'Internal test only:%'
 OR p_data->>'subject'='Reject fixture'
 THEN RETURN jsonb_build_object('status',403,'error','Legacy queue rejected test'); END IF;
 INSERT INTO teyza.mail_v6_jobs(id,place_id,actor,province,session_hash,recipient,subject,body,consent_ref,artwork)
 VALUES(j,p.place_id,u.actor,p.province,p_token,p_data->>'recipient',p_data->>'subject',p_data->>'body',p_data->>'evidence',false);
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',j,'status','queued'));
END $$;
\ir introduction-pilot.sql
DO $test$
DECLARE aid uuid:=gen_random_uuid(); nid uuid:=gen_random_uuid(); t bytea:=decode('61','hex'); nt bytea:=decode('62','hex');
 p text:='ovt_'||repeat('1',64); q text:='ovt_'||repeat('2',64); e text:='pilot@example.org'; entry jsonb; r jsonb; j uuid;
BEGIN
 INSERT INTO teyza.accounts VALUES(aid,'active',true,'intro-admin@example.org'),(nid,'active',true,'intro-nbc@example.org');
 INSERT INTO teyza.staff_credentials VALUES(aid,true,'intro-admin@example.org'),(nid,true,'intro-nbc@example.org');
 INSERT INTO teyza.staff_assignments VALUES(aid,'admin',NULL,'active'),(nid,'nbc','Gauteng','active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(t,aid,'admin',NULL),(nt,nid,'nbc','Gauteng');
 INSERT INTO teyza.mail_v6_policy VALUES(true,true,e);
 entry:=jsonb_build_object('placeId',p,'name','Fixture shop','area','Fixture area','province','KwaZulu-Natal');
 ASSERT teyza.introduction_pilot_state(t,p,e)->>'state'='ready';
 ASSERT teyza.introduction_pilot_state(t,p,'other@example.org')->>'state'='pilot_only';
 ASSERT teyza.introduction_pilot_state(nt,p,e)->>'state'='pilot_admin';
 ASSERT teyza.introduction_pilot_state(t,'ovt_'||repeat('e',64),'correspondence@example.org')->>'state'='manual_review';
 ASSERT teyza.introduction_pilot_queue(t,p,e,entry,'Test','Reviewed introduction',false)->>'status'='403';
 ASSERT teyza.introduction_pilot_queue(nt,p,e,entry,'Test','Reviewed introduction',true)->>'status'='403';
 ASSERT teyza.introduction_pilot_queue(t,p,'other@example.org',entry,'Test','Reviewed introduction',true)->>'status'='409';
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.nbc_prospects WHERE place_id=p);
 ASSERT teyza.introduction_pilot_queue(t,p,e,entry,'Reject fixture','Reviewed introduction',true)->>'status'='403';
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.nbc_prospects WHERE place_id=p);
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE place_id=p);
 INSERT INTO teyza.mail_v6_suppression VALUES(e);
 ASSERT teyza.introduction_pilot_state(t,p,e)->>'state'='blocked';
 DELETE FROM teyza.mail_v6_suppression WHERE recipient=e;
 UPDATE teyza.mail_v6_policy SET enabled=false;
 ASSERT teyza.introduction_pilot_state(t,p,e)->>'state'='pilot_only';
 UPDATE teyza.mail_v6_policy SET enabled=true;
 r:=teyza.introduction_pilot_queue(t,p,e,entry,'Test','Reviewed introduction',true);
 ASSERT r->>'status'='200' AND r->'result'->>'status'='queued';
 j:=(r->'result'->>'id')::uuid;
 ASSERT teyza.introduction_pilot_state(t,p,e)->>'state'='queued';
 ASSERT teyza.introduction_pilot_state(t,q,e)->>'state'='locked';
 ASSERT teyza.introduction_pilot_queue(t,p,e,entry,'Test','Duplicate',true)->>'status'='409';
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_permission WHERE place_id=p);
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_attempt WHERE job_id=j);
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE place_id=p AND action='email_sent');
 UPDATE teyza.mail_v6_jobs SET status='attempting' WHERE id=j;
 ASSERT teyza.introduction_pilot_state(t,p,e)->>'state'='attempting';
 UPDATE teyza.mail_v6_jobs SET status='accepted' WHERE id=j;
 ASSERT teyza.introduction_pilot_state(t,p,e)->>'state'='unconfirmed';
 UPDATE teyza.mail_v6_jobs SET provider_id='123456789' WHERE id=j;
 ASSERT teyza.introduction_pilot_state(t,p,e)->>'state'='confirmed_sent';
 ASSERT teyza.introduction_pilot_queue(t,p,e,entry,'Test','Duplicate',true)->>'status'='409';
 UPDATE teyza.staff_sessions SET last_activity_at=statement_timestamp()-interval '6 minutes' WHERE token_hash=t;
 ASSERT teyza.introduction_pilot_state(t,p,e)->>'state'='unavailable';
 ASSERT EXISTS(SELECT 1 FROM teyza.mail_v6_policy WHERE singleton AND enabled AND recipient=e);
END $test$;
