\ir acquisition-contact-review.sql
DO $test$
DECLARE aid uuid:=gen_random_uuid(); nid uuid:=gen_random_uuid(); t bytea:=decode('9251','hex'); nt bytea:=decode('9252','hex');
 p text:='ovt_'||repeat('27',32); q text:='ovt_'||repeat('28',32); foreign_place text:='ovt_'||repeat('29',32); e jsonb; r jsonb;
BEGIN
 INSERT INTO teyza.accounts VALUES(aid,'active',true,'review-admin@example.org'),(nid,'active',true,'review-nbc@example.org');
 INSERT INTO teyza.staff_credentials VALUES(aid,true,'review-admin@example.org'),(nid,true,'review-nbc@example.org');
 INSERT INTO teyza.staff_assignments VALUES(aid,'admin',NULL,'active'),(nid,'nbc','Gauteng','active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(t,aid,'admin',NULL),(nt,nid,'nbc','Gauteng');
 e:=jsonb_build_array(jsonb_build_object('placeId',p,'province','Gauteng'),jsonb_build_object('placeId',q,'province','Gauteng'));
 ASSERT teyza.acquisition_channel_review_v1(t,e)->p->>'noContact'='false';
 r:=teyza.acquisition_review_contact_v1(nt,p,'Gauteng',true);
 ASSERT r->>'noContact'='true' AND r->>'emailSent'='false' AND r->>'whatsappSent'='false' AND r->>'optOut'='false';
 ASSERT teyza.acquisition_channel_review_v1(t,e)->p->>'noContact'='true';
 ASSERT teyza.acquisition_channel_review_v1(t,e)->q->>'noContact'='false';
 ASSERT teyza.acquisition_review_contact_v1(nt,p,'Gauteng',false)->>'noContact'='false';
 PERFORM teyza.acquisition_review_contact_v1(nt,p,'Gauteng',true);
 BEGIN PERFORM teyza.acquisition_review_contact_v1(nt,foreign_place,'KwaZulu-Natal',true);RAISE EXCEPTION 'Foreign province allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM teyza.acquisition_review_contact_v1(decode('9999','hex'),q,'Gauteng',true);RAISE EXCEPTION 'Unauthenticated review allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 INSERT INTO teyza.nbc_prospects(place_id,consultant,province) VALUES(p,nid,'Gauteng'),(q,aid,'Gauteng');
 BEGIN PERFORM teyza.acquisition_review_contact_v1(nt,q,'Gauteng',true);RAISE EXCEPTION 'Foreign owner allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 INSERT INTO teyza.nbc_operations_events VALUES(p,nid,'whatsapp_sent');
 ASSERT teyza.acquisition_channel_review_v1(nt,e)->p->>'noContact'='false';
 BEGIN PERFORM teyza.acquisition_review_contact_v1(nt,p,'Gauteng',true);RAISE EXCEPTION 'Sent status overwritten';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 ASSERT NOT has_table_privilege('teyza_staff_app','teyza.acquisition_contact_review','INSERT');
 ASSERT NOT has_table_privilege('teyza_staff_app','teyza.acquisition_contact_review','SELECT');
 ASSERT has_function_privilege('teyza_staff_app','teyza.acquisition_review_contact_v1(bytea,text,text,boolean)','EXECUTE');
END $test$;
