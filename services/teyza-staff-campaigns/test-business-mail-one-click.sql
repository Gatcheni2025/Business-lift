\ir business-mail-one-click.sql
DO $test$
DECLARE aid uuid:=gen_random_uuid(); t bytea:=decode('bc01','hex'); p text:='ovt_'||repeat('bc',32); e text:='one-click-authorized@example.org'; entry jsonb; r jsonb; j uuid;
BEGIN
 INSERT INTO teyza.accounts VALUES(aid,'active',true,'one-click-admin@example.org');
 INSERT INTO teyza.staff_credentials VALUES(aid,true,'one-click-admin@example.org');
 INSERT INTO teyza.staff_assignments VALUES(aid,'admin',NULL,'active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(t,aid,'admin',NULL);
 entry:=jsonb_build_object('placeId',p,'name','Authorized fixture','area','Alexandra','province','Gauteng');
 ASSERT teyza.business_mail_offer_queue(t,p,e,entry,'Offer','Fixture body')->>'status'='403';
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.mail_v6_jobs WHERE place_id=p);
 INSERT INTO teyza.voucher_campaign_permission(place_id,recipient,evidence_ref,verified_by) VALUES(p,e,'Verified fixture consent',aid::text);
 ASSERT teyza.business_mail_offer_queue(t,p,'wrong@example.org',entry,'Offer','Fixture body')->>'status'='403';
 r:=teyza.business_mail_offer_queue(t,p,e,entry,'Offer','Fixture body');ASSERT r->>'status'='200';j:=(r->'result'->>'id')::uuid;
 ASSERT EXISTS(SELECT 1 FROM teyza.business_mail_offer_authorization WHERE job_id=j AND recipient=e AND evidence_ref='Verified fixture consent');
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.business_mail_request WHERE job_id=j);
 ASSERT teyza.mail_v6_allowed(j);
 ASSERT teyza.business_mail_offer_queue(t,p,e,entry,'Offer','Fixture body')->>'status'='409';
 UPDATE teyza.voucher_campaign_permission SET revoked_at=statement_timestamp() WHERE place_id=p AND recipient=e;ASSERT NOT teyza.mail_v6_allowed(j);
 UPDATE teyza.voucher_campaign_permission SET revoked_at=NULL,evidence_ref='Changed permission evidence' WHERE place_id=p AND recipient=e;ASSERT NOT teyza.mail_v6_allowed(j);
 ASSERT NOT has_table_privilege('teyza_staff_app','teyza.business_mail_offer_authorization','INSERT');
 ASSERT has_function_privilege('teyza_staff_app','teyza.business_mail_offer_queue(bytea,text,text,jsonb,text,text)','EXECUTE');
 UPDATE teyza.mail_v6_jobs SET status='blocked' WHERE id=j;
END $test$;
