-- Independent Admin history clearance for an actual final native application.
-- No caller-supplied historical verdict, source digest, identity or payment.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp;
CREATE FUNCTION teyza_registration.native_free_admin_history(
 p_token bytea,p_intake uuid,p_revision integer,p_snapshot text,p_note text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
DECLARE staff uuid; c jsonb; h jsonb; src text; o teyza_registration.owner_intake%ROWTYPE;
BEGIN
 staff:=teyza_registration.active_admin(p_token);
 IF staff IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_intake IS NULL OR p_revision IS NULL OR p_revision<1 OR p_snapshot IS NULL OR p_snapshot!~'^[a-f0-9]{64}$'
 OR p_confirm IS DISTINCT FROM true OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 20 AND 500 OR p_note~'[[:cntrl:]]'
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 c:=teyza_registration.public_final_admin_context(p_token,p_intake,p_revision);
 IF c->>'status' IS DISTINCT FROM '200' OR c#>>'{result,mode}' IS DISTINCT FROM 'agent_free'
 OR c#>>'{result,snapshotHash}' IS DISTINCT FROM p_snapshot
 OR c#>>'{result,evidenceReviewerMatches}' IS DISTINCT FROM 'true'
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake FOR UPDATE;
 IF NOT FOUND OR o.auth_project IS DISTINCT FROM 'teyza-vps-native-v1'
 OR o.provider_id IS DISTINCT FROM 'teyza.phone' OR o.state IS DISTINCT FROM 'pending_identity_review'
 OR NOT teyza_agent_assist.native_free_review_candidate(p_intake)
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT source_sha256 INTO src FROM teyza_registration.legacy_review_registry
 WHERE singleton AND coverage_accepted AND source_freeze_accepted;
 IF src IS NULL OR teyza_registration.combined_history_ready() IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status',409); END IF;
 -- Recheck the existing authoritative history verdict after recording a
 -- real independent Admin clearance; roll back a newly recorded clearance
 -- if any historical conflict or source mismatch is discovered.
 BEGIN
  IF NOT EXISTS(SELECT FROM teyza_agent_assist.history_clearance k WHERE k.intake_id=p_intake AND k.reviewer_id=staff AND k.source_sha256=src AND k.snapshot_hash=p_snapshot) THEN
   IF NOT teyza_agent_assist.record_history_clearance(p_token,p_intake,p_snapshot,src,btrim(p_note),true)
   THEN RAISE EXCEPTION 'Native history clearance refused' USING ERRCODE='23514'; END IF;
  END IF;
  h:=teyza_agent_assist.phone_history_verdict(o.auth_uid,o.provider_subject,o.verified_email,c#>>'{result,placeId}');
  IF h->>'complete' IS DISTINCT FROM 'true' OR h->>'hasRegistration' IS DISTINCT FROM 'false' OR h->>'identityConflict' IS DISTINCT FROM 'false'
  THEN RAISE EXCEPTION 'Native history verdict refused' USING ERRCODE='23514'; END IF;
 EXCEPTION WHEN check_violation THEN RETURN jsonb_build_object('status',409);
 END;
 RETURN jsonb_build_object('status',200,'result',h||jsonb_build_object('intakeId',p_intake,'revision',p_revision,'snapshotHash',p_snapshot));
END $$;
REVOKE ALL ON FUNCTION teyza_registration.native_free_admin_history(bytea,uuid,integer,text,text,boolean) FROM PUBLIC;
-- Only the isolated existing Admin review service can invoke this function.
GRANT EXECUTE ON FUNCTION teyza_registration.native_free_admin_history(bytea,uuid,integer,text,text,boolean) TO teyza_real_review;
DO $$ BEGIN
 IF has_function_privilege('teyza_agent_native','teyza_registration.native_free_admin_history(bytea,uuid,integer,text,text,boolean)','EXECUTE')
 OR has_function_privilege('teyza_staff_app','teyza_registration.native_free_admin_history(bytea,uuid,integer,text,text,boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected Admin history privilege'; END IF;
END $$;
SET LOCAL ROLE teyza_real_review;
DO $$ BEGIN
 IF (teyza_registration.native_free_admin_history(decode(repeat('00',32),'hex'),NULL,1,repeat('a',64),'Fixture invalid administrator token',true)->>'status') IS DISTINCT FROM '403'
 THEN RAISE EXCEPTION 'Unauthenticated native review not denied'; END IF;
END $$;
RESET ROLE;
COMMIT;
