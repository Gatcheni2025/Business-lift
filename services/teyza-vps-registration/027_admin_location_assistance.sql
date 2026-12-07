-- Independent Admin-assisted map pin and directory resolution for already submitted applications.
-- No payment, membership, owner document, or automatic business approval changes.
CREATE TABLE IF NOT EXISTS teyza_registration.admin_location_resolutions (
 intake_id uuid NOT NULL REFERENCES teyza_registration.real_capture_permits(intake_id) ON DELETE CASCADE,
 revision integer NOT NULL CHECK(revision>=1),
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 original_location jsonb NOT NULL, resolved_location jsonb NOT NULL,
 original_claim jsonb NOT NULL, resolved_claim jsonb NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 8 AND 500),
 owner_confirmed_claim boolean NOT NULL,
 resolved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(intake_id,revision)
);
REVOKE ALL ON TABLE teyza_registration.admin_location_resolutions FROM PUBLIC;
CREATE OR REPLACE FUNCTION teyza_registration.real_review_admin(p_token bytea,p_action text,p_intake uuid,p_revision integer,p_asset uuid,p_decision text,p_checks boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reviewer uuid; reviewer_email text; r teyza_registration.real_review_requests%ROWTYPE; s jsonb; e teyza_registration.real_evidence_assets%ROWTYPE; items jsonb; v jsonb; old_location jsonb; new_location jsonb; new_snapshot jsonb; kind text; chosen_place text;
BEGIN
 reviewer:=teyza_registration.active_admin(p_token);
 IF reviewer IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT lower(btrim(email)) INTO reviewer_email FROM teyza.accounts WHERE id=reviewer;
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF p_action='list' THEN
 SELECT coalesce(jsonb_agg(v.item),'[]'::jsonb) INTO items FROM (
 SELECT jsonb_build_object('id',q.intake_id,'state',q.state,'revision',q.revision,'details',s.snap-'hash') AS item
 FROM teyza_registration.real_review_requests q JOIN teyza_registration.owner_intake o ON o.intake_id=q.intake_id
 CROSS JOIN LATERAL (SELECT teyza_registration.real_review_snapshot(q.intake_id) AS snap) s
 WHERE lower(btrim(o.verified_email)) IS DISTINCT FROM reviewer_email AND o.canonical_owner_id IS DISTINCT FROM reviewer
 AND s.snap->>'hash'=q.snapshot_hash ORDER BY q.submitted_at DESC LIMIT 50) v;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('items',items,'businessApprovalEnabled',false));
 END IF;
 IF p_action IS NULL OR p_action NOT IN ('view','ack_view','review','location_context','resolve_location') OR p_intake IS NULL OR p_revision IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.owner_intake o WHERE o.intake_id=p_intake
 AND lower(btrim(o.verified_email)) IS DISTINCT FROM reviewer_email AND o.canonical_owner_id IS DISTINCT FROM reviewer) THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO r FROM teyza_registration.real_review_requests WHERE intake_id=p_intake FOR UPDATE;
 s:=teyza_registration.real_review_snapshot(p_intake);
 IF r.intake_id IS NULL OR r.state<>'pending_review' OR r.revision<>p_revision OR s IS NULL OR s->>'hash' IS DISTINCT FROM r.snapshot_hash
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_action IN ('location_context','resolve_location') THEN
  IF NOT (coalesce(s#>>'{location,directorySearchPending}'='true',false) OR jsonb_typeof(s#>'{location,latitude}') IS DISTINCT FROM 'number' OR jsonb_typeof(s#>'{location,longitude}') IS DISTINCT FROM 'number') THEN RETURN jsonb_build_object('status',409); END IF;
  IF p_action='location_context' THEN
   RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',p_intake,'revision',r.revision,'snapshotHash',r.snapshot_hash,'name',s->>'name','claimKind',s->>'claimKind','placeId',s->'placeId','location',s->'location'));
  END IF;
  -- Only the isolated review service may send the result of a fresh directory lookup.
  IF p_checks IS DISTINCT FROM true OR p_reason IS NULL OR octet_length(p_reason)>4000 THEN RETURN jsonb_build_object('status',400); END IF;
  BEGIN v:=p_reason::jsonb; EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('status',400); END;
  IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status',400); END IF;
  IF NOT(v ?& ARRAY['latitude','longitude','kind','placeId','reason','ownerConfirmedClaim','snapshotHash']) OR (SELECT count(*) FROM jsonb_object_keys(v))<>7
   OR v->>'snapshotHash' IS DISTINCT FROM r.snapshot_hash OR jsonb_typeof(v->'latitude') IS DISTINCT FROM 'number' OR jsonb_typeof(v->'longitude') IS DISTINCT FROM 'number'
   OR jsonb_typeof(v->'ownerConfirmedClaim') IS DISTINCT FROM 'boolean' OR jsonb_typeof(v->'reason') IS DISTINCT FROM 'string'
   OR length(btrim(v->>'reason')) NOT BETWEEN 8 AND 500 THEN RETURN jsonb_build_object('status',400); END IF;
  IF (v->>'latitude')::numeric NOT BETWEEN -35 AND -22 OR (v->>'longitude')::numeric NOT BETWEEN 16 AND 33 THEN RETURN jsonb_build_object('status',400); END IF;
  kind:=v->>'kind'; chosen_place:=v->>'placeId';
  IF kind IS NULL OR kind NOT IN ('new','existing') OR (kind='existing' AND (chosen_place IS NULL OR chosen_place !~ '^ovt_[a-f0-9]{64}
 SELECT * INTO e FROM teyza_registration.real_evidence_assets WHERE intake_id=p_intake AND asset_id=p_asset;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'assets') a WHERE a->>'assetId'=p_asset::text) THEN RETURN jsonb_build_object('status',404); END IF;
 IF p_action='ack_view' THEN
 INSERT INTO teyza_registration.real_evidence_access(intake_id,revision,asset_id,reviewer_id) VALUES(p_intake,p_revision,p_asset,reviewer)
 ON CONFLICT(intake_id,revision,asset_id,reviewer_id) DO UPDATE SET opened_at=clock_timestamp();
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('recorded',true));
 END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('intakeId',e.intake_id,'assetId',e.asset_id,'contextHash',e.context_hash,'kind',e.kind,
 'keyVersion',e.key_version,'iv',encode(e.iv,'hex'),'tag',encode(e.auth_tag,'hex'),'ciphertext',encode(e.ciphertext,'base64'),'bytes',octet_length(e.ciphertext)));
 END IF;
 IF p_decision IS NULL OR p_decision NOT IN ('evidence_accepted','needs_correction','rejected') OR (p_decision='evidence_accepted' AND p_checks IS DISTINCT FROM true)
 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('status',400); END IF;
 IF p_decision='evidence_accepted' AND (s#>>'{location,directorySearchPending}'='true' OR jsonb_typeof(s#>'{location,latitude}') IS DISTINCT FROM 'number' OR jsonb_typeof(s#>'{location,longitude}') IS DISTINCT FROM 'number') THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_decision='evidence_accepted' AND EXISTS(SELECT 1 FROM jsonb_array_elements(s->'assets') a
 WHERE NOT EXISTS(SELECT 1 FROM teyza_registration.real_evidence_access v WHERE v.intake_id=p_intake AND v.revision=p_revision AND v.reviewer_id=reviewer AND v.asset_id=(a->>'assetId')::uuid))
 THEN RETURN jsonb_build_object('status',409); END IF;
 UPDATE teyza_registration.real_review_requests SET state=p_decision,revision=revision+1,decided_at=clock_timestamp(),reviewer_id=reviewer,reason=btrim(p_reason)
 WHERE intake_id=p_intake RETURNING * INTO r;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',r.state,'revision',r.revision,'businessApproved',false));
END $fn$;))
   OR (kind='new' AND jsonb_typeof(v->'placeId') IS DISTINCT FROM 'null') THEN RETURN jsonb_build_object('status',400); END IF;
  IF s->>'claimKind'='existing' AND (kind IS DISTINCT FROM 'existing' OR chosen_place IS DISTINCT FROM s->>'placeId') THEN RETURN jsonb_build_object('status',409); END IF;
  IF s->>'claimKind'='new' AND kind='existing' AND v->>'ownerConfirmedClaim' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status',409); END IF;
  SELECT location_data INTO old_location FROM teyza_registration.real_location_requests WHERE intake_id=p_intake FOR UPDATE;
  IF NOT FOUND OR old_location IS DISTINCT FROM s->'location' THEN RETURN jsonb_build_object('status',409); END IF;
  new_location:=old_location||jsonb_build_object('latitude',v->'latitude','longitude',v->'longitude','accuracyM',NULL,'capturedAt',NULL,'locationSource','manual','directorySearchPending',false);
  UPDATE teyza_registration.real_location_requests SET location_data=new_location,claim_kind=kind,place_id=chosen_place,recorded_at=clock_timestamp() WHERE intake_id=p_intake;
  new_snapshot:=teyza_registration.real_review_snapshot(p_intake);
  IF new_snapshot IS NULL OR new_snapshot->>'hash' IS NULL THEN RAISE EXCEPTION 'Location review snapshot unavailable'; END IF;
  INSERT INTO teyza_registration.admin_location_resolutions(intake_id,revision,reviewer_id,original_location,resolved_location,original_claim,resolved_claim,reason,owner_confirmed_claim)
  VALUES(p_intake,p_revision,reviewer,old_location,new_location,jsonb_build_object('kind',s->>'claimKind','placeId',s->'placeId'),jsonb_build_object('kind',kind,'placeId',chosen_place),btrim(v->>'reason'),(v->>'ownerConfirmedClaim')::boolean);
  UPDATE teyza_registration.real_review_requests SET snapshot_hash=new_snapshot->>'hash',revision=revision+1 WHERE intake_id=p_intake RETURNING * INTO r;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',r.state,'revision',r.revision,'locationResolved',true,'businessApproved',false));
 END IF;
 IF p_action IN ('view','ack_view') THEN
 SELECT * INTO e FROM teyza_registration.real_evidence_assets WHERE intake_id=p_intake AND asset_id=p_asset;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'assets') a WHERE a->>'assetId'=p_asset::text) THEN RETURN jsonb_build_object('status',404); END IF;
 IF p_action='ack_view' THEN
 INSERT INTO teyza_registration.real_evidence_access(intake_id,revision,asset_id,reviewer_id) VALUES(p_intake,p_revision,p_asset,reviewer)
 ON CONFLICT(intake_id,revision,asset_id,reviewer_id) DO UPDATE SET opened_at=clock_timestamp();
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('recorded',true));
 END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('intakeId',e.intake_id,'assetId',e.asset_id,'contextHash',e.context_hash,'kind',e.kind,
 'keyVersion',e.key_version,'iv',encode(e.iv,'hex'),'tag',encode(e.auth_tag,'hex'),'ciphertext',encode(e.ciphertext,'base64'),'bytes',octet_length(e.ciphertext)));
 END IF;
 IF p_decision IS NULL OR p_decision NOT IN ('evidence_accepted','needs_correction','rejected') OR (p_decision='evidence_accepted' AND p_checks IS DISTINCT FROM true)
 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('status',400); END IF;
 IF p_decision='evidence_accepted' AND (s#>>'{location,directorySearchPending}'='true' OR jsonb_typeof(s#>'{location,latitude}') IS DISTINCT FROM 'number' OR jsonb_typeof(s#>'{location,longitude}') IS DISTINCT FROM 'number') THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_decision='evidence_accepted' AND EXISTS(SELECT 1 FROM jsonb_array_elements(s->'assets') a
 WHERE NOT EXISTS(SELECT 1 FROM teyza_registration.real_evidence_access v WHERE v.intake_id=p_intake AND v.revision=p_revision AND v.reviewer_id=reviewer AND v.asset_id=(a->>'assetId')::uuid))
 THEN RETURN jsonb_build_object('status',409); END IF;
 UPDATE teyza_registration.real_review_requests SET state=p_decision,revision=revision+1,decided_at=clock_timestamp(),reviewer_id=reviewer,reason=btrim(p_reason)
 WHERE intake_id=p_intake RETURNING * INTO r;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',r.state,'revision',r.revision,'businessApproved',false));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text) FROM PUBLIC;
