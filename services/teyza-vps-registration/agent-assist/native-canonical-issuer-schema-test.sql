\set ON_ERROR_STOP on
-- Disposable fixture only, mirroring the two observed issuer expressions
-- and pre-existing review anchors. Live function is independently checked
-- by exact-anchor migration; do not execute this fixture on production.
ALTER TABLE teyza.identity_links ADD COLUMN account_id uuid;
CREATE UNIQUE INDEX fixture_identity_issuer_subject ON teyza.identity_links(issuer,subject);
CREATE FUNCTION teyza_agent_assist.bound_intake(uuid,text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION teyza_agent_assist.phone_history_verdict(text,text,text,text) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"complete":true}'::jsonb $$;
CREATE FUNCTION teyza_registration.admin_release_new_owner(p_token bytea,p_intake uuid,p_snapshot text,p_confirm boolean,p_other boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
DECLARE r teyza_registration.owner_intake%ROWTYPE; owner uuid;
BEGIN
 SELECT * INTO r FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 IF r.provider_id='teyza.phone' AND (NOT teyza_agent_assist.bound_intake(r.intake_id,r.auth_uid)
 OR teyza_agent_assist.phone_history_verdict(r.auth_uid,r.provider_subject,r.verified_email,NULL)->>'complete' IS DISTINCT FROM 'true')
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF EXISTS(SELECT 1 FROM teyza.identity_links l WHERE l.issuer='firebase:'||r.auth_project||':'||r.provider_id AND l.subject=r.provider_subject)
 THEN RETURN jsonb_build_object('status',409); END IF;
 owner:=gen_random_uuid();
 INSERT INTO teyza.identity_links(issuer,subject,account_id)
 VALUES('firebase:'||r.auth_project||':'||r.provider_id,r.provider_subject,owner);
 RETURN jsonb_build_object('status',200);
END $$;
REVOKE ALL ON FUNCTION teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean) FROM PUBLIC;
\ir native-canonical-issuer.sql
BEGIN;
DO $$
DECLARE ai uuid:=gen_random_uuid(); ci uuid:=gen_random_uuid(); ag text; own text; who uuid; cl uuid; r jsonb; invalid uuid:=gen_random_uuid(); social uuid:=gen_random_uuid(); h text:=repeat('b',64); sid text:='VE'||repeat('a',32);
BEGIN
 ag:='teyza-native-agent-'||ai::text; own:='teyza-vps-phone-'||ci::text;
 INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by,auth_uid,state)
 VALUES(ai,'Fixture approval agent','approval-agent@example.invalid',repeat('a',64),'0001','KwaZulu-Natal','Durban','fixture',ag,'approved');
 INSERT INTO teyza_agent_assist.native_agent_credentials(uid,algorithm,salt,hash,email_verified_at)
 VALUES(ag,'scrypt-32768-8-3-v1',repeat('a',32),repeat('a',64),clock_timestamp());
 IF NOT teyza_agent_assist.native_case_create(ci,ag,h,'0002',repeat('c',64),'{"name":"Fixture shop","ownerPermission":true}') THEN RAISE EXCEPTION 'Fixture case failed'; END IF;
 IF NOT teyza_agent_assist.native_case_sent(ci,sid) THEN RAISE EXCEPTION 'Fixture SMS recording failed'; END IF;
 r:=teyza_agent_assist.native_case_claim(repeat('c',64));cl:=(r->>'claimId')::uuid;
 r:=teyza_agent_assist.native_admit_verified_phone(ci,cl,own,'+27710000002',h,sid);who:=(r->>'intakeId')::uuid;
 IF who IS NULL THEN RAISE EXCEPTION 'Fixture admission failed'; END IF;
 r:=teyza_registration.admin_release_new_owner(NULL,who,NULL,true,true);
 IF r->>'status' IS DISTINCT FROM '200' OR NOT EXISTS(SELECT FROM teyza.identity_links WHERE issuer='vps:teyza-vps-native-v1:teyza.phone' AND subject=own)
 OR EXISTS(SELECT FROM teyza.identity_links WHERE issuer LIKE 'firebase:%' AND subject=own) THEN RAISE EXCEPTION 'Native issuer incorrectly recorded'; END IF;
 IF (teyza_registration.admin_release_new_owner(NULL,who,NULL,true,true)->>'status') IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'Duplicate native identity accepted'; END IF;
 INSERT INTO teyza_registration.owner_intake(intake_id,auth_project,auth_uid,provider_id,provider_subject,verified_email)
 VALUES(invalid,'teyza-vps-native-v1','teyza-vps-phone-'||invalid::text,'teyza.phone','teyza-vps-phone-'||invalid::text,NULL);
 IF (teyza_registration.admin_release_new_owner(NULL,invalid,NULL,true,true)->>'status') IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'Unbound native owner approved'; END IF;
 INSERT INTO teyza_registration.owner_intake(intake_id,auth_uid,provider_id,provider_subject,verified_email)
 VALUES(social,'fixture-social-new','apple.com','fixture-social-new','fixture-social@example.invalid');
 r:=teyza_registration.admin_release_new_owner(NULL,social,NULL,true,true);
 IF r->>'status' IS DISTINCT FROM '200' OR NOT EXISTS(SELECT FROM teyza.identity_links WHERE issuer='firebase:business-lift-3c19c:apple.com' AND subject='fixture-social-new')
 THEN RAISE EXCEPTION 'Existing social issuer changed'; END IF;
 IF has_function_privilege('teyza_staff_app','teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)','EXECUTE') THEN RAISE EXCEPTION 'Review grants changed'; END IF;
END $$;
ROLLBACK;
SELECT 'Native canonical issuer and unchanged social approval fixtures passed' AS result;
