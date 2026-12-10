\set ON_ERROR_STOP on
ALTER TABLE teyza.mail_v6_jobs ADD COLUMN internet_id text;
ALTER TABLE teyza.nbc_operations_events ADD COLUMN consultant uuid,ADD COLUMN province text,ADD COLUMN evidence_ref text;
\ir brevo-requested-mail.sql
\ir brevo-introduction-status.sql
-- Fixture for exact provider completion; old production-style schema and
-- request guards are exercised by the preceding business mail tests.
DO $test$
DECLARE aid uuid:=gen_random_uuid(); t bytea:=decode('bf01','hex'); p text:='ovt_'||repeat('b3',32); q text:='ovt_'||repeat('b4',32); e text:='brevo-authorized@example.org'; j uuid; other uuid; r jsonb; mid text:='<202612101410.26699226567@smtp-relay.mailin.fr>';
BEGIN
 INSERT INTO teyza.accounts VALUES(aid,'active',true,'brevo-fixture@example.org');
 INSERT INTO teyza.staff_credentials VALUES(aid,true,'brevo-fixture@example.org');
 INSERT INTO teyza.staff_assignments VALUES(aid,'admin',NULL,'active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(t,aid,'admin',NULL);
 r:=teyza.business_mail_queue(t,p,e,jsonb_build_object('placeId',p,'name','Authorized fixture','area','Alexandra','province','Gauteng'),'Requested information','Fixture body','Actual request evidence',true);
 ASSERT r->>'status'='200';j:=(r->'result'->>'id')::uuid;
 ASSERT NOT teyza.mail_v6_brevo_finish(j,'accepted',mid,mid);
 UPDATE teyza.mail_v6_jobs SET status='attempting' WHERE id=j;
 ASSERT NOT teyza.mail_v6_brevo_finish(j,'accepted','123','123');
 ASSERT NOT teyza.mail_v6_brevo_finish(j,'accepted',mid,'<different@example.org>');
 ASSERT teyza.mail_v6_brevo_finish(j,'accepted',mid,mid);
 ASSERT NOT teyza.mail_v6_brevo_finish(j,'accepted',mid,mid);
 ASSERT EXISTS(SELECT 1 FROM teyza.mail_v6_jobs WHERE id=j AND status='accepted' AND provider_id=mid AND internet_id=mid);
 ASSERT (SELECT count(*) FROM teyza.nbc_operations_events WHERE place_id=p AND action='email_sent')=1;
 ASSERT teyza.business_mail_state(t,p,e)->>'state'='confirmed_sent';
 ASSERT teyza.business_mail_queue(t,p,e,jsonb_build_object('placeId',p,'name','Authorized fixture','area','Alexandra','province','Gauteng'),'Requested information','Fixture body','Actual request evidence',true)->>'status'='409';
 ASSERT NOT has_function_privilege('teyza_staff_app','teyza.mail_v6_brevo_finish(uuid,text,text,text)','EXECUTE');
 ASSERT has_function_privilege('teyza_mail_live','teyza.mail_v6_brevo_finish(uuid,text,text,text)','EXECUTE');
 r:=teyza.business_mail_queue(t,q,'brevo-uncertain@example.org',jsonb_build_object('placeId',q,'name','Another fixture','area','Durban','province','KwaZulu-Natal'),'Requested information','Fixture body','Actual request evidence',true);
 ASSERT r->>'status'='200';other:=(r->'result'->>'id')::uuid;
 UPDATE teyza.mail_v6_jobs SET status='attempting' WHERE id=other;
 ASSERT teyza.mail_v6_brevo_finish(other,'unconfirmed',NULL,NULL);
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE place_id=q AND action='email_sent');
 ASSERT NOT teyza.mail_v6_brevo_finish(other,'accepted',mid,mid);
 ASSERT teyza.business_mail_state(t,q,'brevo-uncertain@example.org')->>'state'='unconfirmed';
 ASSERT EXISTS(SELECT 1 FROM teyza.mail_v6_jobs j WHERE j.provider_id='123456789' AND j.status='accepted');
END $test$;

\ir test-business-mail-one-click.sql

\ir test-business-mail-zoho-dashboard.sql
