\ir business-mail-zoho-dashboard.sql
DO $test$
DECLARE aid uuid:=gen_random_uuid(); nid uuid:=gen_random_uuid(); t bytea:=decode('bd01','hex'); nt bytea:=decode('bd02','hex');
 p text:='ovt_'||repeat('bd',32); q text:='ovt_'||repeat('be',32); e text:='zoho-reply@example.org'; offer text:='brevo-offer@example.org';
 j uuid; k uuid; test_id uuid; r jsonb; entry jsonb; mid text:='<dashboard-test@teyza.co.za>';
BEGIN
 INSERT INTO teyza.accounts VALUES(aid,'active',true,'zoho-admin@example.org'),(nid,'active',true,'zoho-nbc@example.org');
 INSERT INTO teyza.staff_credentials VALUES(aid,true,'zoho-admin@example.org'),(nid,true,'zoho-nbc@example.org');
 INSERT INTO teyza.staff_assignments VALUES(aid,'admin',NULL,'active'),(nid,'nbc','Gauteng','active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(t,aid,'admin',NULL),(nt,nid,'nbc','Gauteng');
 entry:=jsonb_build_object('placeId',p,'name','Fixture','area','Alexandra','province','Gauteng');
 r:=teyza.business_mail_queue(t,p,e,entry,'Requested reply','Fixture response','Genuine individual request',true);ASSERT r->>'status'='200';j:=(r->'result'->>'id')::uuid;
 UPDATE teyza.mail_v6_jobs SET status='attempting' WHERE id=j;
 ASSERT teyza.mail_v6_dashboard_transport(j)='zoho';ASSERT NOT teyza.mail_v6_dashboard_finish(j,'accepted',mid,mid);
 ASSERT teyza.mail_v6_dashboard_finish(j,'accepted','1726208416259127700',mid);
 ASSERT teyza.business_mail_state(t,p,e)->>'state'='confirmed_sent';
 ASSERT (SELECT count(*) FROM teyza.nbc_operations_events WHERE place_id=p AND action='email_sent')=1;
 ASSERT NOT teyza.mail_v6_dashboard_finish(j,'accepted','1726208416259127700',mid);
 entry:=jsonb_set(entry,'{placeId}',to_jsonb(q));
 INSERT INTO teyza.voucher_campaign_permission(place_id,recipient,evidence_ref,verified_by) VALUES(q,offer,'Verified consent',aid::text);
 r:=teyza.business_mail_offer_queue(t,q,offer,entry,'Offer','Fixture offer');ASSERT r->>'status'='200';k:=(r->'result'->>'id')::uuid;
 UPDATE teyza.mail_v6_jobs SET status='attempting' WHERE id=k;
 ASSERT teyza.mail_v6_dashboard_transport(k)='brevo';ASSERT NOT teyza.mail_v6_dashboard_finish(k,'accepted','123',mid);
 ASSERT teyza.mail_v6_dashboard_finish(k,'accepted',mid,mid);
 ASSERT teyza.business_mail_state(t,q,offer)->>'state'='confirmed_sent';
 ASSERT NOT teyza.zoho_dashboard_test_access(nt);
 ASSERT teyza.zoho_dashboard_test_queue(nt,'admin@teyza.co.za')->>'status'='403';
 ASSERT teyza.zoho_dashboard_test_queue(t,'other@example.org')->>'status'='403';
 r:=teyza.zoho_dashboard_test_queue(t,'admin@teyza.co.za');ASSERT r->>'status'='200';test_id:=(r->>'reference')::uuid;
 ASSERT teyza.zoho_dashboard_test_queue(t,'admin@teyza.co.za')->>'status'='409';
 ASSERT teyza.zoho_dashboard_test_claim()->>'id'=test_id::text;
 ASSERT teyza.zoho_dashboard_test_claim() IS NULL;
 ASSERT teyza.zoho_dashboard_test_allowed(test_id);
 ASSERT teyza.zoho_dashboard_test_finish(test_id,'accepted','123456789',mid);
 ASSERT teyza.zoho_dashboard_test_status(t,test_id)->>'messageId'='123456789';
 ASSERT teyza.zoho_dashboard_test_status(nt,test_id)->>'state'='unavailable';
 ASSERT NOT has_table_privilege('teyza_staff_app','teyza.zoho_dashboard_test_jobs','INSERT');
 ASSERT NOT has_function_privilege('teyza_staff_app','teyza.zoho_dashboard_test_finish(uuid,text,text,text)','EXECUTE');
 ASSERT NOT has_function_privilege('teyza_staff_app','teyza.mail_v6_dashboard_finish(uuid,text,text,text)','EXECUTE');
END $test$;

\ir test-business-mail-zoho-self-test.sql
