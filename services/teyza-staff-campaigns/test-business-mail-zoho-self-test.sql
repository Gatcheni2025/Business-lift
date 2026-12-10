-- Apply the narrow migration to the previous Zoho fixture.
DO $before$
BEGIN
 ASSERT teyza.zoho_dashboard_test_queue(decode('bd01','hex'),'support@teyza.co.za')->>'status'='403';
END $before$;
\ir business-mail-zoho-self-test-migration.sql
DO $test$
DECLARE aid uuid:=gen_random_uuid(); t bytea:=decode('bd03','hex'); nt bytea:=decode('bd02','hex'); r jsonb; j uuid; old_events bigint; old_jobs bigint;
BEGIN
 INSERT INTO teyza.accounts VALUES(aid,'active',true,'selftest-admin@example.org');
 INSERT INTO teyza.staff_credentials VALUES(aid,true,'selftest-admin@example.org');
 INSERT INTO teyza.staff_assignments VALUES(aid,'admin',NULL,'active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(t,aid,'admin',NULL);
 SELECT count(*) INTO old_events FROM teyza.nbc_operations_events;
 SELECT count(*) INTO old_jobs FROM teyza.mail_v6_jobs;
 ASSERT teyza.zoho_dashboard_test_queue(nt,'support@teyza.co.za')->>'status'='403';
 ASSERT teyza.zoho_dashboard_test_queue(t,'external@example.org')->>'status'='403';
 r:=teyza.zoho_dashboard_test_queue(t,'support@teyza.co.za');
 ASSERT r->>'status'='200';j:=(r->>'reference')::uuid;
 ASSERT teyza.zoho_dashboard_test_queue(t,'support@teyza.co.za')->>'status'='409';
 ASSERT teyza.zoho_dashboard_test_claim()->>'id'=j::text;
 ASSERT teyza.zoho_dashboard_test_allowed(j);
 ASSERT teyza.zoho_dashboard_test_finish(j,'accepted','123456789','<selftest@teyza.co.za>');
 ASSERT teyza.zoho_dashboard_test_status(t,j)->>'messageId'='123456789';
 ASSERT (SELECT count(*) FROM teyza.nbc_operations_events)=old_events;
 ASSERT (SELECT count(*) FROM teyza.mail_v6_jobs)=old_jobs;
 ASSERT NOT has_table_privilege('teyza_staff_app','teyza.zoho_dashboard_test_jobs','INSERT');
 ASSERT NOT has_function_privilege('teyza_staff_app','teyza.zoho_dashboard_test_finish(uuid,text,text,text)','EXECUTE');
END $test$;
