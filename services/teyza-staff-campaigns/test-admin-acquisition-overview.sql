CREATE TABLE IF NOT EXISTS teyza.mail_v6_replies(job_id uuid);
\ir admin-acquisition-overview.sql
DO $test$
DECLARE aid uuid:=gen_random_uuid(); nid uuid:=gen_random_uuid(); tok bytea:=decode('9351','hex'); nt bytea:=decode('9352','hex');
 p text:='ovt_'||repeat('37',32); q text:='ovt_'||repeat('38',32); z text:='ovt_'||repeat('39',32); j uuid:=gen_random_uuid(); initial jsonb; result jsonb;
BEGIN
 INSERT INTO teyza.accounts VALUES(aid,'active',true,'overview-admin@example.org'),(nid,'active',true,'overview-nbc@example.org');
 INSERT INTO teyza.staff_credentials VALUES(aid,true,'overview-admin@example.org'),(nid,true,'overview-nbc@example.org');
 INSERT INTO teyza.staff_assignments VALUES(aid,'admin',NULL,'active'),(nid,'nbc','Gauteng','active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(tok,aid,'admin',NULL),(nt,nid,'nbc','Gauteng');
 initial:=teyza.acquisition_overview_v1(tok);
 INSERT INTO teyza.nbc_prospects(place_id,consultant,province,area) VALUES(p,aid,'Gauteng','Unique overview area'),(q,aid,'Gauteng','unique overview area'),(z,aid,'KwaZulu-Natal','Unique overview area');
 INSERT INTO teyza.nbc_operations_events VALUES(p,aid,'email_sent'),(p,aid,'whatsapp_sent'),(p,aid,'email_reply'),(p,aid,'whatsapp_reply'),(p,aid,'email_positive'),(q,aid,'email_sent'),(q,aid,'email_reply');
 INSERT INTO teyza.mailbox_correspondence_sent(place_id,recipient,subject,actor) VALUES(p,'overview@example.org','Recorded actual sent email',aid);
 INSERT INTO teyza.mail_v6_jobs(id,place_id,actor,province,session_hash,recipient,subject,body,consent_ref,artwork,status,provider_id)
 VALUES(j,z,aid,'KwaZulu-Natal',tok,'overview-queue@example.org','Subject','Body','Fixture',false,'queued',NULL);
 result:=teyza.acquisition_overview_v1(tok);
 ASSERT (result->>'emailsSent')::int=(initial->>'emailsSent')::int+2;
 ASSERT (result->>'whatsappSent')::int=(initial->>'whatsappSent')::int+1;
 ASSERT (result->>'respondingBusinesses')::int=(initial->>'respondingBusinesses')::int+2;
 ASSERT (result->>'areasAdded')::int=(initial->>'areasAdded')::int+2;
 UPDATE teyza.mail_v6_jobs SET status='accepted',provider_id='3456789' WHERE id=j;
 result:=teyza.acquisition_overview_v1(tok);
 ASSERT (result->>'emailsSent')::int=(initial->>'emailsSent')::int+3;
 BEGIN PERFORM teyza.acquisition_overview_v1(nt);RAISE EXCEPTION 'NBC saw national overview';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM teyza.acquisition_overview_v1(decode('ffff','hex'));RAISE EXCEPTION 'Unauthenticated overview';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 ASSERT has_function_privilege('teyza_staff_app','teyza.acquisition_overview_v1(bytea)','EXECUTE');
END $test$;
