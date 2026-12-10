\ir acquisition-channel-status.sql
DO $test$
DECLARE aid uuid:=gen_random_uuid(); nid uuid:=gen_random_uuid(); t bytea:=decode('8151','hex'); nt bytea:=decode('8152','hex');
 p text:='ovt_'||repeat('17',32); q text:='ovt_'||repeat('18',32); z text:='ovt_'||repeat('19',32);
 ca text:='ovt_'||repeat('1a',32); opt text:='ovt_'||repeat('1b',32); e jsonb; r jsonb; jid uuid:=gen_random_uuid();
BEGIN
 INSERT INTO teyza.accounts VALUES(aid,'active',true,'acquisition-admin@example.org'),(nid,'active',true,'acquisition-nbc@example.org');
 INSERT INTO teyza.staff_credentials VALUES(aid,true,'acquisition-admin@example.org'),(nid,true,'acquisition-nbc@example.org');
 INSERT INTO teyza.staff_assignments VALUES(aid,'admin',NULL,'active'),(nid,'nbc','Gauteng','active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(t,aid,'admin',NULL),(nt,nid,'nbc','Gauteng');
 INSERT INTO teyza.nbc_prospects(place_id,consultant,province) VALUES(p,aid,'Gauteng'),(q,aid,'Gauteng'),(z,aid,'Gauteng'),(ca,aid,'KwaZulu-Natal'),(opt,aid,'Gauteng');
 INSERT INTO teyza.mailbox_correspondence_sent(place_id,recipient,subject,actor) VALUES(p,'acquisition-manual@example.org','Recorded actual sent email',aid);
 INSERT INTO teyza.nbc_operations_events VALUES(p,aid,'whatsapp_sent'),(q,aid,'whatsapp_sent'),(opt,aid,'opt_out');
 INSERT INTO teyza.mail_v6_jobs(id,place_id,actor,province,session_hash,recipient,subject,body,consent_ref,artwork,status,provider_id)
 VALUES(jid,z,aid,'Gauteng',t,'acquisition-provider@example.org','Subject','Body','Fixture',false,'queued',NULL);
 e:=jsonb_build_array(jsonb_build_object('placeId',p,'province','Gauteng'),jsonb_build_object('placeId',q,'province','Gauteng'),jsonb_build_object('placeId',z,'province','Gauteng'),jsonb_build_object('placeId',opt,'province','Gauteng'));
 r:=teyza.acquisition_channel_status_v1(nt,e);
 ASSERT r->p->>'emailSent'='true' AND r->p->>'whatsappSent'='true';
 ASSERT r->q->>'emailSent'='false' AND r->q->>'whatsappSent'='true';
 -- A separate session and fresh status request restore manual email only.
 DELETE FROM teyza.nbc_operations_events WHERE place_id=p AND action='whatsapp_sent';
 ASSERT teyza.acquisition_channel_status_v1(t,e)->p->>'emailSent'='true';
 ASSERT teyza.acquisition_channel_status_v1(nt,e)->p->>'emailSent'='true';
 ASSERT teyza.acquisition_channel_status_v1(nt,e)->p->>'whatsappSent'='false';
 INSERT INTO teyza.nbc_operations_events VALUES(p,aid,'whatsapp_sent');
 ASSERT r->z->>'emailSent'='false' AND r->opt->>'optOut'='true';
 UPDATE teyza.mail_v6_jobs SET status='accepted',provider_id='123456789' WHERE id=jid;
 ASSERT teyza.acquisition_channel_status_v1(t,e)->z->>'emailSent'='true';
 UPDATE teyza.mail_v6_jobs SET provider_id=NULL WHERE id=jid;
 ASSERT teyza.acquisition_channel_status_v1(t,e)->z->>'emailSent'='false';
 INSERT INTO teyza.nbc_operations_events VALUES(z,aid,'email_sent');
 ASSERT teyza.acquisition_channel_status_v1(t,e)->z->>'emailSent'='true';
 BEGIN PERFORM teyza.acquisition_channel_status_v1(nt,jsonb_build_array(jsonb_build_object('placeId',ca,'province','KwaZulu-Natal')));RAISE EXCEPTION 'Cross-province lookup unexpectedly allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM teyza.acquisition_channel_status_v1(decode('ffff','hex'),e);RAISE EXCEPTION 'Unauthenticated lookup unexpectedly allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 ASSERT NOT has_table_privilege('teyza_staff_app','teyza.mailbox_correspondence_sent','SELECT');
 ASSERT has_function_privilege('teyza_staff_app','teyza.acquisition_channel_status_v1(bytea,jsonb)','EXECUTE');
END $test$;
