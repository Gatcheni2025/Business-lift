-- Preserve the existing independent evidence and historical review.
-- No automatically inferred absence of legacy records by new phone/UID.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza,pg_temp;
CREATE TABLE teyza_agent_assist.history_clearance(
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id),
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id),
 source_sha256 text NOT NULL CHECK(source_sha256~'^[a-f0-9]{64}$'),
 snapshot_hash text NOT NULL CHECK(snapshot_hash~'^[a-f0-9]{64}$'),
 note text NOT NULL CHECK(length(btrim(note)) BETWEEN 20 AND 500),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON teyza_agent_assist.history_clearance FROM PUBLIC;
-- A separate controlled historical-source review must confirm no prior
-- business/owner/deletion/subscription match. If unavailable, remain held.
-- No public route or role grant is provided for recording this clearance.
CREATE FUNCTION teyza_agent_assist.record_history_clearance(p_token bytea,p_intake uuid,p_snapshot text,p_source text,p_note text,p_confirm boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
DECLARE staff uuid;
BEGIN
 staff:=teyza_registration.active_admin(p_token);
 IF staff IS NULL OR p_confirm IS DISTINCT FROM true OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 20 AND 500
 OR NOT teyza_registration.combined_history_ready() THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF NOT EXISTS(SELECT FROM teyza_registration.owner_intake o
 JOIN teyza_registration.public_final_submissions f USING(intake_id)
 JOIN teyza_registration.real_review_requests r USING(intake_id)
 JOIN teyza_registration.legacy_review_registry h ON h.singleton
 WHERE o.intake_id=p_intake AND o.provider_id='teyza.phone' AND o.state='pending_identity_review'
 AND teyza_agent_assist.bound_intake(o.intake_id,o.auth_uid)
 AND f.state='pending_review' AND f.snapshot_hash=p_snapshot AND r.snapshot_hash=p_snapshot
 AND r.reviewer_id=staff AND h.source_sha256=p_source AND h.coverage_accepted AND h.source_freeze_accepted)
 THEN RETURN false; END IF;
 INSERT INTO teyza_agent_assist.history_clearance(intake_id,reviewer_id,source_sha256,snapshot_hash,note)
 VALUES(p_intake,staff,p_source,p_snapshot,btrim(p_note))
 ON CONFLICT(intake_id) DO NOTHING;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.record_history_clearance(bytea,uuid,text,text,text,boolean) FROM PUBLIC;
CREATE FUNCTION teyza_agent_assist.phone_history_verdict(p_uid text,p_subject text,p_email text,p_place text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
 SELECT CASE WHEN EXISTS(SELECT FROM teyza_registration.owner_intake o
 JOIN teyza_agent_assist.history_clearance k USING(intake_id)
 JOIN teyza_registration.public_final_submissions f USING(intake_id)
 JOIN teyza_registration.real_review_requests r USING(intake_id)
 JOIN teyza_registration.legacy_review_registry h ON h.singleton
 WHERE o.auth_uid=p_uid AND o.provider_id='teyza.phone' AND p_subject=p_uid AND p_email IS NULL
 AND teyza_agent_assist.bound_intake(o.intake_id,p_uid)
 AND k.source_sha256=h.source_sha256 AND k.snapshot_hash=f.snapshot_hash AND k.snapshot_hash=r.snapshot_hash
 AND k.reviewer_id=r.reviewer_id AND h.coverage_accepted AND h.source_freeze_accepted
 AND NOT coalesce((h.data->'ownerIds') ? p_uid,false)
 AND NOT coalesce((h.data->'subjects') ? ('teyza.phone:'||p_uid),false)
 AND (p_place IS NULL OR NOT coalesce((h.data->'places') ? p_place,false))
 AND teyza_registration.combined_history_ready())
 THEN jsonb_build_object('complete',true,'hasRegistration',false,'identityConflict',false)
 ELSE jsonb_build_object('complete',false,'hasRegistration',false,'identityConflict',true) END
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.phone_history_verdict(text,text,text,text) FROM PUBLIC;
CREATE FUNCTION pg_temp.agent_review_patch(sig regprocedure,anchor text,replacement text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE code text:=replace(pg_get_functiondef(sig),chr(13),'');
BEGIN
 IF array_length(string_to_array(code,anchor),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected live review function %',sig; END IF;
 EXECUTE replace(code,anchor,replacement);
END $$;
SELECT pg_temp.agent_review_patch('teyza_registration.legacy_registration_verdict(text,text,text,text,text)',
 'IF p_uid IS NULL OR p_uid !~',
 'IF p_provider=''teyza.phone'' THEN RETURN teyza_agent_assist.phone_history_verdict(p_uid,p_subject,p_email,p_place); END IF; IF p_uid IS NULL OR p_uid !~');
SELECT pg_temp.agent_review_patch('teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)',
 'owner:=gen_random_uuid();',
 $a$IF r.provider_id='teyza.phone' AND (
   NOT teyza_agent_assist.bound_intake(r.intake_id,r.auth_uid)
   OR NOT EXISTS(SELECT FROM teyza_agent_assist.history_clearance k WHERE k.intake_id=r.intake_id AND k.reviewer_id=who)
   OR teyza_agent_assist.phone_history_verdict(r.auth_uid,r.provider_subject,r.verified_email,teyza_registration.real_review_snapshot(r.intake_id)->>'placeId')->>'complete' IS DISTINCT FROM 'true')
  THEN RETURN jsonb_build_object('status',409,'error','Phone identity requires independent historical review'); END IF;
 owner:=gen_random_uuid();$a$);
SELECT pg_temp.agent_review_patch('teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)',
 'VALUES(owner,r.verified_email,true,',
 'VALUES(owner,r.verified_email,r.provider_id<>''teyza.phone'',');
SELECT pg_temp.agent_review_patch('teyza_registration.public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',
 'WHEN ''facebook.com'' THEN ''facebook'' END;',
 'WHEN ''facebook.com'' THEN ''facebook'' WHEN ''teyza.phone'' THEN ''phone'' END;');
SELECT pg_temp.agent_review_patch('teyza_registration.public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',
 '''emailVerified'',true,''disabled'',false)',
 '''emailVerified'',o.provider_id<>''teyza.phone'',''disabled'',false)');
-- Persist the existing agent attribution without changing historic source
-- enum values or granting public business access before membership payment.
SELECT pg_temp.agent_review_patch('teyza_registration.public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',
 'INSERT INTO teyza_registration.applications(registration_id,owner_id,revision,evidence_revision,status,source,consultant_id,submitted_at,record)',
 $a$IF o.provider_id='teyza.phone' THEN
 record:=record||jsonb_build_object('registrationChannel','agent_assisted','agentCaseId',
 (SELECT b.case_id FROM teyza_agent_assist.owner_bindings b WHERE b.intake_id=p_intake));
 END IF;
 INSERT INTO teyza_registration.applications(registration_id,owner_id,revision,evidence_revision,status,source,consultant_id,submitted_at,record)$a$);
COMMIT;
