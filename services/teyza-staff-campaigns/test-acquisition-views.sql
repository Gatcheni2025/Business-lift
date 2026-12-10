\ir acquisition-contact-views.sql
DO $viewtest$
DECLARE aid uuid:=gen_random_uuid(); nid uuid:=gen_random_uuid(); t bytea:=decode('9253','hex'); nt bytea:=decode('9254','hex');
 p text:='ovt_'||repeat('83',32); q text:='ovt_'||repeat('84',32); e jsonb; r jsonb; prior_events bigint; prior_prospects bigint;
BEGIN
 INSERT INTO teyza.accounts VALUES(aid,'active',true,'view-admin@example.org'),(nid,'active',true,'view-nbc@example.org');
 INSERT INTO teyza.staff_credentials VALUES(aid,true,'view-admin@example.org'),(nid,true,'view-nbc@example.org');
 INSERT INTO teyza.staff_assignments VALUES(aid,'admin',NULL,'active'),(nid,'nbc','Gauteng','active');
 INSERT INTO teyza.staff_sessions(token_hash,account_id,role,province) VALUES(t,aid,'admin',NULL),(nt,nid,'nbc','Gauteng');
 e:=jsonb_build_array(jsonb_build_object('placeId',p,'province','Gauteng'),jsonb_build_object('placeId',q,'province','Gauteng'));
 SELECT count(*) INTO prior_events FROM teyza.nbc_operations_events;
 SELECT count(*) INTO prior_prospects FROM teyza.nbc_prospects;
 ASSERT teyza.acquisition_view_status_v1(t,e)->p->>'viewed'='false';
 ASSERT NOT EXISTS(SELECT 1 FROM teyza.acquisition_contact_views WHERE place_id=p);
 r:=teyza.acquisition_mark_viewed_v1(nt,p,'Gauteng','Alexandra');
 ASSERT r->>'viewed'='true' AND r->>'emailSent'='false' AND r->>'whatsappSent'='false';
 ASSERT teyza.acquisition_view_status_v1(t,e)->p->>'viewed'='true';
 ASSERT teyza.acquisition_view_status_v1(t,e)->q->>'viewed'='false';
 PERFORM teyza.acquisition_mark_viewed_v1(t,p,'Gauteng','Alexandra');
 ASSERT (SELECT count(*) FROM teyza.acquisition_contact_views WHERE place_id=p)=1;
 ASSERT (SELECT first_viewed_by FROM teyza.acquisition_contact_views WHERE place_id=p)=nid;
 ASSERT (SELECT area FROM teyza.acquisition_contact_views WHERE place_id=p)='Alexandra';
 BEGIN PERFORM teyza.acquisition_mark_viewed_v1(nt,q,'KwaZulu-Natal','Durban');RAISE EXCEPTION 'Foreign province allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 BEGIN PERFORM teyza.acquisition_mark_viewed_v1(decode('9999','hex'),q,'Gauteng','Soweto');RAISE EXCEPTION 'Unauthenticated view allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 ASSERT (SELECT count(*) FROM teyza.nbc_operations_events)=prior_events;
 ASSERT (SELECT count(*) FROM teyza.nbc_prospects)=prior_prospects;
 ASSERT NOT has_table_privilege('teyza_staff_app','teyza.acquisition_contact_views','INSERT');
 ASSERT NOT has_table_privilege('teyza_staff_app','teyza.acquisition_contact_views','SELECT');
 PERFORM teyza.acquisition_review_contact_v1(nt,q,'Gauteng',true);
 PERFORM teyza.acquisition_review_contact_v1(nt,q,'Gauteng',false);
 ASSERT teyza.acquisition_view_status_v1(t,e)->q->>'viewed'='true';
END $viewtest$;
