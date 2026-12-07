-- Address-only independent review; never invent a map pin or claim a directory match.
-- Existing voucher, identity, duplicate and payment checks remain in force.
CREATE OR REPLACE FUNCTION teyza_registration.real_review_admin(p_token bytea,p_action text,p_intake uuid,p_revision integer,p_asset uuid,p_decision text,p_checks boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reviewer uuid; reviewer_email text; r teyza_registration.real_review_requests%ROWTYPE; s jsonb; e teyza_registration.real_evidence_assets%ROWTYPE; items jsonb; payload jsonb; old_location jsonb; new_location jsonb; new_snapshot jsonb; kind text; chosen_place text;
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
 IF p_action IS NULL OR p_action NOT IN ('view','ack_view','review','location_context','resolve_location','accept_saved_address') OR p_intake IS NULL OR p_revision IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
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
  BEGIN payload:=p_reason::jsonb; EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('status',400); END;
  IF jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status',400); END IF;
  IF NOT(payload ?& ARRAY['latitude','longitude','kind','placeId','reason','ownerConfirmedClaim','snapshotHash']) OR (SELECT count(*) FROM jsonb_object_keys(payload))<>7
   OR payload->>'snapshotHash' IS DISTINCT FROM r.snapshot_hash OR jsonb_typeof(payload->'latitude') IS DISTINCT FROM 'number' OR jsonb_typeof(payload->'longitude') IS DISTINCT FROM 'number'
   OR jsonb_typeof(payload->'ownerConfirmedClaim') IS DISTINCT FROM 'boolean' OR jsonb_typeof(payload->'reason') IS DISTINCT FROM 'string'
   OR length(btrim(payload->>'reason')) NOT BETWEEN 8 AND 500 THEN RETURN jsonb_build_object('status',400); END IF;
  IF (payload->>'latitude')::numeric NOT BETWEEN -35 AND -22 OR (payload->>'longitude')::numeric NOT BETWEEN 16 AND 33 THEN RETURN jsonb_build_object('status',400); END IF;
  kind:=payload->>'kind'; chosen_place:=payload->>'placeId';
  IF kind IS NULL OR kind NOT IN ('new','existing') OR (kind='existing' AND (chosen_place IS NULL OR chosen_place !~ '^ovt_[a-f0-9]{64}$'))
   OR (kind='new' AND jsonb_typeof(payload->'placeId') IS DISTINCT FROM 'null') THEN RETURN jsonb_build_object('status',400); END IF;
  IF s->>'claimKind'='existing' AND (kind IS DISTINCT FROM 'existing' OR chosen_place IS DISTINCT FROM s->>'placeId') THEN RETURN jsonb_build_object('status',409); END IF;
  IF s->>'claimKind'='new' AND kind='existing' AND payload->>'ownerConfirmedClaim' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status',409); END IF;
  SELECT location_data INTO old_location FROM teyza_registration.real_location_requests WHERE intake_id=p_intake FOR UPDATE;
  IF NOT FOUND OR old_location IS DISTINCT FROM s->'location' THEN RETURN jsonb_build_object('status',409); END IF;
  new_location:=old_location||jsonb_build_object('latitude',payload->'latitude','longitude',payload->'longitude','accuracyM',NULL,'capturedAt',NULL,'locationSource','manual','directorySearchPending',false);
  UPDATE teyza_registration.real_location_requests SET location_data=new_location,claim_kind=kind,place_id=chosen_place,recorded_at=clock_timestamp() WHERE intake_id=p_intake;
  new_snapshot:=teyza_registration.real_review_snapshot(p_intake);
  IF new_snapshot IS NULL OR new_snapshot->>'hash' IS NULL THEN RAISE EXCEPTION 'Location review snapshot unavailable'; END IF;
  INSERT INTO teyza_registration.admin_location_resolutions(intake_id,revision,reviewer_id,original_location,resolved_location,original_claim,resolved_claim,reason,owner_confirmed_claim)
  VALUES(p_intake,p_revision,reviewer,old_location,new_location,jsonb_build_object('kind',s->>'claimKind','placeId',s->'placeId'),jsonb_build_object('kind',kind,'placeId',chosen_place),btrim(payload->>'reason'),(payload->>'ownerConfirmedClaim')::boolean);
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
 IF p_action='accept_saved_address' THEN
  -- Address-only approval is restricted to a new listing; an existing
  -- directory claim or voucher must still be independently matched.
  IF p_checks IS DISTINCT FROM true OR p_decision IS DISTINCT FROM 'evidence_accepted' OR p_reason IS NULL OR octet_length(p_reason)>4000 THEN RETURN jsonb_build_object('status',400); END IF;
  BEGIN payload:=p_reason::jsonb; EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('status',400); END;
  IF jsonb_typeof(payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status',400); END IF;
  IF NOT(payload ?& ARRAY['province','note']) OR (SELECT count(*) FROM jsonb_object_keys(payload))<>2
   OR jsonb_typeof(payload->'province') IS DISTINCT FROM 'string' OR payload->>'province' NOT IN ('Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape')
   OR jsonb_typeof(payload->'note') IS DISTINCT FROM 'string' OR length(btrim(payload->>'note')) NOT BETWEEN 8 AND 500 OR (payload->>'note')~'[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
  IF s->>'claimKind' IS DISTINCT FROM 'new' OR s->>'placeId' IS NOT NULL
   OR NOT (coalesce(s#>>'{location,directorySearchPending}'='true',false) OR jsonb_typeof(s#>'{location,latitude}') IS DISTINCT FROM 'number' OR jsonb_typeof(s#>'{location,longitude}') IS DISTINCT FROM 'number')
   OR length(btrim(coalesce(s#>>'{location,address}',''))) NOT BETWEEN 5 AND 240
   OR length(btrim(coalesce(s#>>'{location,area}',''))) NOT BETWEEN 2 AND 100
   OR length(btrim(coalesce(s#>>'{location,city}',''))) NOT BETWEEN 2 AND 100
   OR s#>>'{location,locationPublicationConsent}' IS DISTINCT FROM 'true'
   OR s#>>'{location,ownerAuthorityDeclared}' IS DISTINCT FROM 'true'
   OR s#>>'{location,duplicateReviewRequired}' IS DISTINCT FROM 'true'
   THEN RETURN jsonb_build_object('status',409); END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(s->'assets') a WHERE NOT EXISTS(
   SELECT 1 FROM teyza_registration.real_evidence_access v WHERE v.intake_id=p_intake AND v.revision=p_revision AND v.reviewer_id=reviewer AND v.asset_id=(a->>'assetId')::uuid))
   THEN RETURN jsonb_build_object('status',409); END IF;
  SELECT location_data INTO old_location FROM teyza_registration.real_location_requests WHERE intake_id=p_intake FOR UPDATE;
  IF NOT FOUND OR old_location IS DISTINCT FROM s->'location' THEN RETURN jsonb_build_object('status',409); END IF;
  -- Preserve any original device pin in the private audit and location
  -- request; do not claim that a map pin or directory search was verified.
  new_location:=old_location||jsonb_build_object('province',payload->>'province','addressReviewAccepted',true,'addressReviewNote',btrim(payload->>'note'),'mapPublicationPending',true);
  UPDATE teyza_registration.real_location_requests SET location_data=new_location WHERE intake_id=p_intake;
  new_snapshot:=teyza_registration.real_review_snapshot(p_intake);
  IF new_snapshot IS NULL OR new_snapshot->>'hash' IS NULL THEN RAISE EXCEPTION 'Address review snapshot unavailable'; END IF;
  INSERT INTO teyza_registration.admin_location_resolutions(intake_id,revision,reviewer_id,original_location,resolved_location,original_claim,resolved_claim,reason,owner_confirmed_claim)
   VALUES(p_intake,p_revision,reviewer,old_location,new_location,jsonb_build_object('kind','new','placeId',NULL),jsonb_build_object('kind','new','placeId',NULL),btrim(payload->>'note'),false);
  UPDATE teyza_registration.real_review_requests SET snapshot_hash=new_snapshot->>'hash',state='evidence_accepted',revision=revision+1,decided_at=clock_timestamp(),reviewer_id=reviewer,reason=btrim(payload->>'note')
   WHERE intake_id=p_intake RETURNING * INTO r;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',r.state,'revision',r.revision,'mapPublicationPending',true,'businessApproved',false));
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
CREATE OR REPLACE FUNCTION teyza_registration.public_final_admin_review(p_token bytea,p_intake uuid,p_revision integer,p_decision text,p_checks jsonb,p_reason text,p_history_checked boolean,p_snapshot text,p_claim_distance integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE staff uuid; owner uuid; f teyza_registration.public_final_submissions%ROWTYPE; o teyza_registration.owner_intake%ROWTYPE;
 r teyza_registration.real_review_requests%ROWTYPE; m teyza_registration.public_membership_intents%ROWTYPE; l teyza_registration.real_location_requests%ROWTYPE;
 w teyza_registration.pilot_whatsapp_preferences%ROWTYPE; primary_phone teyza_registration.pilot_phone_challenges%ROWTYPE; secondary_phone teyza_registration.pilot_phone_challenges%ROWTYPE;
 asset teyza_registration.real_evidence_assets%ROWTYPE; card teyza_registration.public_card_verifications%ROWTYPE;
 g jsonb; snap jsonb; evidence jsonb:='{}'::jsonb; record jsonb; base jsonb; proof jsonb; release_result jsonb; claim_identity_hash text;
 address_only boolean:=false; reg text; provider text; chosen_number text; verified_at timestamptz; now_at timestamptz; submitted_ms bigint; now_ms bigint;
 names text[]:=ARRAY['ownerIdentity','phone','selfie','shopFront','legalDocument','location','claimOwnership','noDuplicateBusiness','billing'];
BEGIN
 staff:=teyza_registration.active_admin(p_token);
 IF staff IS NULL OR NOT teyza_registration.final_independent(p_intake,staff) THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_revision IS NULL OR p_decision IS NULL OR p_decision NOT IN ('approve','needs_correction','reject') OR p_reason IS NULL
 OR length(btrim(p_reason)) NOT BETWEEN 8 AND 500 OR p_reason~'[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT * INTO f FROM teyza_registration.public_final_submissions WHERE intake_id=p_intake FOR UPDATE;
 IF NOT FOUND OR f.state<>'pending_review' OR f.revision<>p_revision THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_decision<>'approve' THEN
  UPDATE teyza_registration.public_final_submissions SET state=CASE WHEN p_decision='reject' THEN 'rejected' ELSE 'needs_correction' END,revision=revision+1,reviewer_id=staff,reason=btrim(p_reason)
  WHERE intake_id=p_intake;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.final_owner_projection(p_intake));
 END IF;
 IF p_history_checked IS DISTINCT FROM true OR p_snapshot IS DISTINCT FROM f.snapshot_hash OR p_checks IS NULL OR jsonb_typeof(p_checks)<>'object'
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_checks))<>cardinality(names)
 OR EXISTS(SELECT 1 FROM unnest(names) k WHERE p_checks->k IS DISTINCT FROM 'true'::jsonb)
 THEN RETURN jsonb_build_object('status',400); END IF;
 g:=teyza_registration.public_membership_context(p_intake);
 IF g IS NULL OR g->>'hash' IS DISTINCT FROM f.snapshot_hash OR g->>'revision' IS DISTINCT FROM f.review_revision::text
 OR NOT teyza_registration.final_current_membership(p_intake,g) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake FOR UPDATE;
 SELECT * INTO r FROM teyza_registration.real_review_requests WHERE intake_id=p_intake;
 -- Only the reviewer who actually opened all current documents can approve.
 IF r.reviewer_id IS DISTINCT FROM staff OR o.state<>'pending_identity_review' THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO m FROM teyza_registration.public_membership_intents WHERE intake_id=p_intake FOR UPDATE;
 SELECT * INTO l FROM teyza_registration.real_location_requests WHERE intake_id=p_intake;
 SELECT * INTO w FROM teyza_registration.pilot_whatsapp_preferences WHERE intake_id=p_intake;
 SELECT * INTO primary_phone FROM teyza_registration.pilot_phone_challenges WHERE id=w.primary_proof_id AND intake_id=p_intake
 AND state='verified' AND verification_provider='twilio' AND verification_purpose='primary';
 IF primary_phone.id IS NULL OR primary_phone.verified_at IS NULL OR w.choice IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 IF w.choice='different' THEN
  SELECT * INTO secondary_phone FROM teyza_registration.pilot_phone_challenges WHERE id=w.secondary_proof_id AND intake_id=p_intake
  AND state='verified' AND verification_provider='twilio' AND verification_purpose='whatsapp';
  IF secondary_phone.id IS NULL OR secondary_phone.verified_at IS NULL OR secondary_phone.phone=primary_phone.phone THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 snap:=teyza_registration.real_review_snapshot(p_intake);
 address_only:=coalesce(l.location_data->>'addressReviewAccepted'='true' AND l.location_data->>'mapPublicationPending'='true',false);
 IF address_only AND (l.claim_kind IS DISTINCT FROM 'new' OR l.place_id IS NOT NULL OR m.mode IS DISTINCT FROM 'card'
  OR NOT EXISTS(SELECT 1 FROM teyza_registration.admin_location_resolutions a WHERE a.intake_id=p_intake AND a.revision=r.revision-1 AND a.reviewer_id=r.reviewer_id AND a.resolved_location=l.location_data AND a.reason=l.location_data->>'addressReviewNote'))
  THEN RETURN jsonb_build_object('status',409); END IF;
 IF snap IS NULL OR l.intake_id IS NULL OR m.mode IS DISTINCT FROM f.mode
 OR (l.claim_kind='existing' AND (p_claim_distance IS NULL OR p_claim_distance NOT BETWEEN 0 AND 1000))
 OR (l.claim_kind='new' AND p_claim_distance IS NOT NULL)
 OR length(btrim(coalesce(l.location_data->>'address',''))) NOT BETWEEN 5 AND 240
 OR length(btrim(coalesce(l.location_data->>'area',''))) NOT BETWEEN 2 AND 100
 OR length(btrim(coalesce(l.location_data->>'city',''))) NOT BETWEEN 2 AND 100
 OR (NOT address_only AND (l.location_data->>'directorySearchPending'='true'
 OR jsonb_typeof(l.location_data->'latitude') IS DISTINCT FROM 'number' OR jsonb_typeof(l.location_data->'longitude') IS DISTINCT FROM 'number'
 OR (coalesce(l.location_data->>'locationSource','gps')<>'manual' AND ((l.location_data->>'capturedAt')::numeric>teyza_registration.final_epoch(l.recorded_at)
 OR (l.location_data->>'capturedAt')::numeric<teyza_registration.final_epoch(l.recorded_at)-600000))))
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF m.mode='voucher' THEN
  PERFORM 1 FROM teyza.nbc_voucher_reservations v WHERE v.reference=m.voucher_reference AND v.place_id=l.place_id AND v.value_cents=118800 AND v.months=12
   AND v.consultant=m.voucher_consultant FOR UPDATE;
  IF NOT FOUND OR NOT teyza_registration.final_current_membership(p_intake,g) THEN RETURN jsonb_build_object('status',409); END IF;
 ELSE
  SELECT * INTO card FROM teyza_registration.public_card_verifications WHERE intake_id=p_intake AND environment='live'
  AND state='refunded' AND eligible AND snapshot_hash=f.snapshot_hash AND review_revision=f.review_revision FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 reg:=p_intake::text;
 -- Match the existing registration-store identity hash serialization.
 claim_identity_hash:=encode(sha256(convert_to('['||to_json(lower(regexp_replace(btrim(normalize(snap->>'province',NFKC)),'[[:space:]]+',' ','g')))::text||','||
 to_json(lower(regexp_replace(btrim(normalize(snap->>'name',NFKC)),'[[:space:]]+',' ','g')))::text||','||
 to_json(lower(regexp_replace(btrim(normalize(l.location_data->>'address',NFKC)),'[[:space:]]+',' ','g')))::text||']','UTF8')),'hex');
 IF EXISTS(SELECT 1 FROM teyza_registration.approved_claims c WHERE c.identity_key=claim_identity_hash OR (l.place_id IS NOT NULL AND c.directory_place_id=l.place_id))
 THEN RETURN jsonb_build_object('status',409); END IF;
 BEGIN
  -- A single transaction releases only a new reviewed canonical identity,
  -- inserts the existing application/claim/audit, consumes the voucher and
  -- starts credit. Any unique constraint failure rolls everything back.
  release_result:=teyza_registration.admin_release_new_owner(p_token,p_intake,btrim(p_reason),true,true);
  IF release_result->>'status' IS DISTINCT FROM '200' THEN RETURN jsonb_build_object('status',409); END IF;
  SELECT canonical_owner_id INTO owner FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
  IF owner IS NULL OR owner=staff THEN RAISE EXCEPTION 'Canonical owner invariant failed'; END IF;
  now_at:=clock_timestamp();now_ms:=teyza_registration.final_epoch(now_at);submitted_ms:=teyza_registration.final_epoch(f.submitted_at);
  provider:=CASE o.provider_id WHEN 'google.com' THEN 'google' WHEN 'apple.com' THEN 'apple' WHEN 'facebook.com' THEN 'facebook' END;
  base:=jsonb_build_object('ownerId',owner,'businessId',reg,'revision',1,'recordedAt',now_ms);
  FOR asset IN SELECT * FROM teyza_registration.real_evidence_assets WHERE intake_id=p_intake LOOP
   proof:=base||jsonb_build_object('recordedAt',teyza_registration.final_epoch(asset.recorded_at),'kind',asset.kind,'storage','private','assetId',asset.asset_id,
    'mime','image/jpeg','bytes',octet_length(asset.ciphertext),'scan','accepted');
   IF asset.slot='selfie' THEN evidence:=evidence||jsonb_build_object('selfie',proof||jsonb_build_object('profilePublicationConsent',false));
   ELSIF asset.slot='frontage' THEN evidence:=evidence||jsonb_build_object('shopFront',proof||jsonb_build_object('publicationConsent',false));
   ELSE evidence:=evidence||jsonb_build_object('legal',proof); END IF;
  END LOOP;
  IF NOT(evidence ?& ARRAY['selfie','shopFront','legal']) THEN RAISE EXCEPTION 'Current evidence invariant failed'; END IF;
  chosen_number:=CASE w.choice WHEN 'same' THEN primary_phone.phone WHEN 'different' THEN secondary_phone.phone ELSE NULL END;
  verified_at:=CASE w.choice WHEN 'same' THEN primary_phone.verified_at WHEN 'different' THEN secondary_phone.verified_at ELSE NULL END;
  record:=jsonb_build_object('id',reg,'ownerId',owner,'revision',2,'evidenceRevision',1,'status','approved','submittedAt',submitted_ms,'submittedEvidenceRevision',1,
   'account',base||jsonb_build_object('provider',provider,'subject',o.provider_subject,'email',o.verified_email,'emailVerified',true,'disabled',false),
   'phone',base||jsonb_build_object('number',primary_phone.phone,'channel','sms','providerConfirmed',true,'verifiedAt',teyza_registration.final_epoch(primary_phone.verified_at)),
   'whatsapp',base||jsonb_build_object('choice',w.choice,'number',chosen_number,'serviceConsent',w.service_contact_consent,'consentAt',teyza_registration.final_epoch(w.recorded_at),
    'selfDeclaredAvailable',w.choice<>'none','secondNumberSmsVerified',w.choice='different','verifiedAt',teyza_registration.final_epoch(verified_at)),
   'business',base||jsonb_build_object('name',snap->>'name','category',snap->>'category','businessType',snap->>'businessType','province',snap->>'province','legalType',snap->>'legalType',
    'companyName',snap->>'companyName','registrationNumber',snap->>'registrationNumber','termsAccepted',true,'locationPublicationConsent',true),
   'evidence',evidence,
   'location',base||jsonb_build_object('recordedAt',teyza_registration.final_epoch(l.recorded_at),'countryCode','ZA','province',snap->>'province','address',l.location_data->>'address',
    'area',l.location_data->>'area','city',l.location_data->>'city','latitude',l.location_data->'latitude','longitude',l.location_data->'longitude',
    'accuracyM',l.location_data->'accuracyM','capturedAt',l.location_data->'capturedAt','onSiteDeclared',l.location_data->'onSiteDeclared','geographyChecked',true,'receiptId',reg)||CASE WHEN l.location_data->>'locationSource'='manual' THEN jsonb_build_object('source','manual','reviewMethod','independent_admin','declaredProvince',snap->>'declaredProvince') ELSE '{}'::jsonb END,
   'claim',base||jsonb_build_object('kind',l.claim_kind,'placeId',l.place_id,'provider','overture_maps','directorySearchCompleted',true,'locationReceiptId',reg,
    'serverLookupVerified',l.claim_kind='existing','distanceM',p_claim_distance,'ownerAuthorityDeclared',true,'manualLocationReviewRequired',true,'duplicateReviewRequired',true),
   'services',base||jsonb_build_object('names',f.services),
   'plan',base||jsonb_build_object('listingRequired',true,'listingMonthlyCents',9900,'currency','ZAR','sellingInterest',false,'sellingMonthlyCents',9900,
    'advertisingInterest',false,'advertisingSevenDaysCents',2900,'mode',m.mode),
   'approval',jsonb_build_object('staffId',staff,'at',now_ms,'evidenceRevision',1,'checks',p_checks));
  IF address_only THEN
   record:=jsonb_set(record,'{location}',(record->'location')||jsonb_build_object('source','address_only','reviewMethod','independent_admin_address','declaredProvince',snap->>'declaredProvince','latitude',NULL,'longitude',NULL,'accuracyM',NULL,'capturedAt',NULL,'geographyChecked',false,'addressConfirmed',true,'mapPublicationPending',true));
   record:=jsonb_set(record,'{claim}',(record->'claim')||jsonb_build_object('directorySearchCompleted',false,'serverLookupVerified',false,'addressOnlyReview',true));
  END IF;
  IF m.mode='voucher' THEN
   record:=record||jsonb_build_object('voucher',base||jsonb_build_object('serverVerified',true,'status','reserved','reservationId',m.voucher_reference,
    'months',12,'valueCents',118800,'currency','ZAR','expiresAt',teyza_registration.final_epoch(m.expires_at)));
  ELSE
   record:=record||jsonb_build_object('card',base||jsonb_build_object('provider','paystack','environment','live','serverVerified',true,'status','card_verified',
    'currency','ZAR','verificationCents',1000,'monthlyCents',9900,'termsVersion',card.terms_version,'refundStatus','processed','recurringAfterApproval',true,'reusable',true,
    'verificationReference',card.reference,'privateAuthorizationRef',card.payment_id,'consentAt',teyza_registration.final_epoch(card.consent_at),
    'verifiedAt',teyza_registration.final_epoch(card.verified_at),'refundProcessedAt',teyza_registration.final_epoch(card.refund_processed_at)));
  END IF;
  INSERT INTO teyza_registration.applications(registration_id,owner_id,revision,evidence_revision,status,source,consultant_id,submitted_at,record)
  VALUES(reg,owner,2,1,'approved',CASE WHEN m.mode='voucher' THEN 'nbc_referral' ELSE 'self_registered' END,m.voucher_consultant,f.submitted_at,record);
  INSERT INTO teyza_registration.approved_claims(registration_id,directory_place_id,identity_key) VALUES(reg,l.place_id,claim_identity_hash);
  INSERT INTO teyza_registration.review_audit(registration_id,actor_id,revision,decision,review_checks,reason)
  VALUES(reg,staff,2,'approve',p_checks,btrim(p_reason));
  -- Metadata references the actual encrypted image; no copy of evidence bytes.
  -- Existing seven-day purge remains authoritative for the original object.
  INSERT INTO teyza_registration.private_evidence(asset_id,registration_id,evidence_revision,kind,object_ref,mime,bytes,scan_state,created_at)
  SELECT asset_id::text,reg,1,kind,'vps-real-evidence:'||asset_id::text,'image/jpeg',octet_length(ciphertext),'accepted',recorded_at
  FROM teyza_registration.real_evidence_assets WHERE intake_id=p_intake;
  IF m.mode='voucher' THEN
   INSERT INTO teyza_registration.consumed_vouchers(reservation_id,registration_id) VALUES(m.voucher_reference,reg);
   INSERT INTO teyza_registration.public_listing_entitlements(registration_id,source,starts_at,ends_at,voucher_reference)
   VALUES(reg,'voucher',now_at,((now_at AT TIME ZONE 'Africa/Johannesburg')+interval '12 months') AT TIME ZONE 'Africa/Johannesburg',m.voucher_reference);
  END IF;
  INSERT INTO teyza_registration.outbox(event_key,registration_id,kind,payload) VALUES
   ('registration:'||reg||':2:listing',reg,'activate_listing_after_approval',jsonb_build_object('businessId',reg,'mode',m.mode)),
   ('registration:'||reg||':2:welcome-email',reg,'welcome_email',jsonb_build_object('businessId',reg));
  IF w.choice<>'none' AND w.service_contact_consent THEN
   INSERT INTO teyza_registration.outbox(event_key,registration_id,kind,payload) VALUES
   ('registration:'||reg||':2:welcome-whatsapp',reg,'welcome_whatsapp',jsonb_build_object('businessId',reg));
  END IF;
  UPDATE teyza_registration.public_final_submissions SET state='approved',revision=revision+1,reviewer_id=staff,reason=btrim(p_reason),registration_id=reg WHERE intake_id=p_intake;
 EXCEPTION WHEN unique_violation OR check_violation THEN
  RETURN jsonb_build_object('status',409);
 END;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.final_owner_projection(p_intake));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.public_approved_listing_page(p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE items jsonb;
BEGIN
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT coalesce(jsonb_agg(q.item ORDER BY q.registration_id),'[]'::jsonb) INTO items FROM (
 SELECT a.registration_id,jsonb_build_object('id',a.registration_id,'name',a.record#>>'{business,name}','category',a.record#>>'{business,category}',
 'businessType',a.record#>>'{business,businessType}','province',a.record#>>'{business,province}','area',a.record#>>'{location,area}',
 'city',a.record#>>'{location,city}','address',a.record#>>'{location,address}','latitude',a.record#>'{location,latitude}',
 'longitude',a.record#>'{location,longitude}','services',a.record#>'{services,names}','directoryPlaceId',a.record#>'{claim,placeId}',
 'teyzaVerified',true,'sellingEnabled',false,'advertisingEnabled',false) item
 FROM teyza_registration.applications a JOIN teyza_registration.public_listing_entitlements e USING(registration_id)
 WHERE a.status='approved' AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text
 AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
 AND a.record#>>'{business,locationPublicationConsent}'='true' AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp()
 ORDER BY a.registration_id LIMIT 50 OFFSET p_offset) q;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('items',items,'offset',p_offset));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.listing_billing_candidates()
RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT b.registration_id FROM teyza_registration.public_listing_billing b
 JOIN teyza_registration.applications a USING(registration_id)
 WHERE b.cancelled_at IS NULL AND b.next_due_at<=clock_timestamp() AND a.status='approved'
 AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
 AND NOT EXISTS(SELECT 1 FROM teyza_registration.public_listing_charges c WHERE c.registration_id=b.registration_id AND c.state='dispatched')
 AND NOT EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=b.registration_id AND (e.revoked_at IS NOT NULL OR e.source<>'card'))
 ORDER BY b.next_due_at,b.registration_id LIMIT 5
$fn$;
CREATE OR REPLACE FUNCTION teyza_registration.listing_billing_claim(p_reg text,p_charge uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE b teyza_registration.public_listing_billing%ROWTYPE; p teyza_registration.public_card_verifications%ROWTYPE; c teyza_registration.public_listing_charges%ROWTYPE;
BEGIN
 IF p_reg IS NULL OR p_charge IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO b FROM teyza_registration.public_listing_billing WHERE registration_id=p_reg FOR UPDATE;
 IF NOT FOUND OR b.cancelled_at IS NOT NULL OR b.next_due_at>clock_timestamp() OR EXISTS(
  SELECT 1 FROM teyza_registration.public_listing_charges WHERE registration_id=p_reg AND (state='dispatched' OR due_at=b.next_due_at))
 OR NOT EXISTS(SELECT 1 FROM teyza_registration.applications a JOIN teyza_registration.public_final_submissions f USING(registration_id)
 WHERE a.registration_id=p_reg AND a.status='approved' AND f.state='approved' AND f.mode='card' AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true')
 OR EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=p_reg AND (e.revoked_at IS NOT NULL OR e.source<>'card' OR e.ends_at>clock_timestamp()))
 THEN RETURN NULL; END IF;
 SELECT * INTO p FROM teyza_registration.public_card_verifications WHERE payment_id=b.payment_id
 AND environment='live' AND state='refunded' AND eligible AND refund_processed_at IS NOT NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;
 INSERT INTO teyza_registration.public_listing_charges(charge_id,registration_id,due_at,reference)
 VALUES(p_charge,p_reg,b.next_due_at,'TZL-'||replace(p_charge::text,'-','')) RETURNING * INTO c;
 RETURN jsonb_build_object('registrationId',p_reg,'reference',c.reference,'claimedAt',teyza_registration.final_epoch(c.claimed_at),
 'paymentId',p.payment_id,'verificationReference',p.reference,'email',p.owner_email,'keyVersion',p.key_version,'sealed',encode(p.authorization_sealed,'hex'));
END $fn$;
