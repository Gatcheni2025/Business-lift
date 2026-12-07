-- Optional owner-supplied location draft; no acceptance flags or privileges change.
-- Preserve the declaration and evidence context; corrected province belongs to the reviewed location.
-- No synthetic GPS or directory proof. Incomplete pins/searches cannot pass review or publication.
CREATE OR REPLACE FUNCTION teyza_registration.real_location_save(p_uid text,p_provider text,p_subject text,p_email text,
 p_context text,p_evidence_ids uuid[],p_location jsonb,p_kind text,p_place text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE g jsonb; who uuid; ids uuid[];
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 g:=teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
 IF g->>'status' IS DISTINCT FROM '200' THEN RETURN g; END IF;
 IF p_context IS DISTINCT FROM g->>'contextHash' THEN RETURN jsonb_build_object('status',409); END IF;
 who:=(g->>'intakeId')::uuid;
 IF EXISTS(SELECT 1 FROM teyza_registration.real_review_requests WHERE intake_id=who AND state IN ('pending_review','evidence_accepted','rejected')) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT array_agg(asset_id ORDER BY slot) INTO ids FROM teyza_registration.real_evidence_assets WHERE intake_id=who AND context_hash=p_context;
 IF cardinality(ids) IS DISTINCT FROM 3 OR p_evidence_ids IS DISTINCT FROM ids THEN RETURN jsonb_build_object('status',409); END IF;
 -- Narrow server adapter contract; fields are not a verified GPS receipt.
 IF p_location IS NULL OR jsonb_typeof(p_location)<>'object' OR octet_length(p_location::text)>3000
 OR (NOT(p_location ? 'locationSource') AND p_location->>'province' IS DISTINCT FROM g->>'province')
 OR (p_location ? 'locationSource' AND (p_location->>'province' IS NULL OR p_location->>'province' NOT IN ('Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape')))
 OR p_location->>'locationReviewRequired' IS DISTINCT FROM 'true'
 OR (coalesce(p_location->>'locationSource','gps')<>'manual' AND p_location->>'onSiteDeclared' IS DISTINCT FROM 'true')
 OR (p_location->>'locationSource'='manual' AND jsonb_typeof(p_location->'onSiteDeclared') IS DISTINCT FROM 'boolean')
 OR p_location->>'locationPublicationConsent' IS DISTINCT FROM 'true'
 OR p_location->>'ownerAuthorityDeclared' IS DISTINCT FROM 'true'
 OR p_location->>'duplicateReviewRequired' IS DISTINCT FROM 'true'
 OR coalesce(p_location->>'address','') IN ('','Synthetic acceptance address')
 OR coalesce(p_location->>'area','') IN ('','Synthetic test area')
 OR (p_location ? 'locationSource' AND (coalesce(p_location->>'locationSource','') NOT IN ('manual','gps') OR jsonb_typeof(p_location->'directorySearchPending') IS DISTINCT FROM 'boolean'))
 OR (NOT(p_location ? 'locationSource') AND p_location ? 'directorySearchPending')
 OR (p_location->>'directorySearchPending'='true' AND p_kind IS DISTINCT FROM 'new')
 OR (coalesce(p_location->>'locationSource','gps')<>'manual' AND (jsonb_typeof(p_location->'latitude') IS DISTINCT FROM 'number'
 OR jsonb_typeof(p_location->'longitude') IS DISTINCT FROM 'number'
 OR jsonb_typeof(p_location->'accuracyM') IS DISTINCT FROM 'number'
 OR jsonb_typeof(p_location->'capturedAt') IS DISTINCT FROM 'number'))
 OR p_kind IS NULL OR p_kind NOT IN ('existing','new') OR (p_kind='existing') IS DISTINCT FROM (p_place IS NOT NULL)
 THEN RETURN jsonb_build_object('status',400); END IF;
 IF p_location->>'locationSource'='manual' THEN
  IF jsonb_typeof(p_location->'accuracyM') IS DISTINCT FROM 'null' OR jsonb_typeof(p_location->'capturedAt') IS DISTINCT FROM 'null'
   OR NOT (coalesce(jsonb_typeof(p_location->'latitude')='number' AND jsonb_typeof(p_location->'longitude')='number',false)
    OR coalesce(jsonb_typeof(p_location->'latitude')='null' AND jsonb_typeof(p_location->'longitude')='null' AND p_location->>'directorySearchPending'='true' AND p_kind='new',false))
   THEN RETURN jsonb_build_object('status',400); END IF;
  IF jsonb_typeof(p_location->'latitude')='number' AND ((p_location->>'latitude')::numeric NOT BETWEEN -35 AND -22 OR (p_location->>'longitude')::numeric NOT BETWEEN 16 AND 33) THEN RETURN jsonb_build_object('status',400); END IF;
 ELSE
  IF (p_location->>'latitude')::numeric NOT BETWEEN -35 AND -22 OR (p_location->>'longitude')::numeric NOT BETWEEN 16 AND 33
   OR (p_location->>'accuracyM')::numeric<=0 OR (p_location->>'accuracyM')::numeric>100
   OR (p_location->>'capturedAt')::numeric NOT BETWEEN extract(epoch FROM clock_timestamp())*1000-600000 AND extract(epoch FROM clock_timestamp())*1000+30000
  THEN RETURN jsonb_build_object('status',400); END IF;
 END IF;
 IF length(btrim(coalesce(p_location->>'address',''))) NOT BETWEEN 5 AND 240 OR length(btrim(coalesce(p_location->>'area',''))) NOT BETWEEN 2 AND 100 OR length(btrim(coalesce(p_location->>'city',''))) NOT BETWEEN 2 AND 100 THEN RETURN jsonb_build_object('status',400); END IF;
 BEGIN
 INSERT INTO teyza_registration.real_location_requests(intake_id,context_hash,evidence_ids,location_data,claim_kind,place_id)
 VALUES(who,p_context,ids,p_location,p_kind,p_place)
 ON CONFLICT(intake_id) DO UPDATE SET context_hash=EXCLUDED.context_hash,evidence_ids=EXCLUDED.evidence_ids,
 location_data=EXCLUDED.location_data,claim_kind=EXCLUDED.claim_kind,place_id=EXCLUDED.place_id,recorded_at=clock_timestamp();
 EXCEPTION WHEN check_violation OR not_null_violation THEN RETURN jsonb_build_object('status',400);
 END;
 RETURN teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
END $fn$;

CREATE OR REPLACE FUNCTION teyza_registration.real_evidence_context(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; b teyza_registration.real_business_attestations%ROWTYPE; w teyza_registration.pilot_whatsapp_preferences%ROWTYPE;
 gate jsonb; h text; assets jsonb; ids uuid[]; loc jsonb; permit uuid;
BEGIN
 gate:=teyza_registration.real_contact_context(p_uid,p_provider,p_subject,p_email);
 IF gate->>'status' IS DISTINCT FROM '200' THEN RETURN jsonb_build_object('status',403); END IF;
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 SELECT permit_id INTO permit FROM teyza_registration.real_capture_permits WHERE intake_id=who AND expires_at>clock_timestamp();
 IF permit IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO b FROM teyza_registration.real_business_attestations WHERE intake_id=who AND expires_at>clock_timestamp() AND contact_hash=gate->>'contactHash';
 SELECT * INTO w FROM teyza_registration.pilot_whatsapp_preferences WHERE intake_id=who;
 IF b.intake_id IS NULL OR w.intake_id IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 h:=encode(sha256(convert_to(jsonb_build_array(permit,to_jsonb(b),to_jsonb(w))::text,'UTF8')),'hex');
 SELECT coalesce(jsonb_agg(jsonb_build_object('slot',slot,'assetId',asset_id,'kind',kind) ORDER BY slot),'[]'::jsonb),
 coalesce(array_agg(asset_id ORDER BY slot),ARRAY[]::uuid[]) INTO assets,ids
 FROM teyza_registration.real_evidence_assets WHERE intake_id=who AND context_hash=h;
 SELECT jsonb_build_object('kind',claim_kind,'placeId',place_id,'reviewRequired',true)||CASE WHEN location_data ? 'locationSource' THEN jsonb_build_object('details',location_data) ELSE '{}'::jsonb END
 INTO loc FROM teyza_registration.real_location_requests WHERE intake_id=who AND context_hash=h AND evidence_ids=ids;
 RETURN jsonb_build_object('status',200,'intakeId',who,'contextHash',h,'name',b.business_name,'province',b.province,
 'legalType',b.legal_type,'assets',assets,'location',loc);
END $fn$;

CREATE OR REPLACE FUNCTION teyza_registration.real_review_snapshot(p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE o teyza_registration.owner_intake%ROWTYPE; l teyza_registration.real_location_requests%ROWTYPE; g jsonb; a teyza_registration.real_business_attestations%ROWTYPE; c jsonb;
BEGIN
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN NULL; END IF;
 g:=teyza_registration.real_evidence_context(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email);
 IF g->>'status' IS DISTINCT FROM '200' OR jsonb_array_length(g->'assets')<>3 OR g->'location' IS NULL OR g->'location'='null'::jsonb THEN RETURN NULL; END IF;
 SELECT * INTO l FROM teyza_registration.real_location_requests WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO a FROM teyza_registration.real_business_attestations WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN NULL; END IF;
 c:=teyza_registration.real_contact_context(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email);
 IF c->>'status' IS DISTINCT FROM '200' THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('hash',encode(sha256(convert_to(jsonb_build_array(g->>'contextHash',g->'assets',to_jsonb(l))::text,'UTF8')),'hex'),
 'name',g->>'name','province',coalesce(l.location_data->>'province',g->>'province'),'declaredProvince',g->>'province','legalType',g->>'legalType','category',a.category,'businessType',a.business_type,
 'companyName',a.company_name,'registrationNumber',a.registration_number,'verifiedEmail',o.verified_email,'primaryLast4',c->>'primaryLast4','noticeVersion',a.notice_version,'assets',g->'assets','location',l.location_data,'claimKind',l.claim_kind,'placeId',l.place_id);
END $fn$;

CREATE OR REPLACE FUNCTION teyza_registration.real_review_admin(p_token bytea,p_action text,p_intake uuid,p_revision integer,p_asset uuid,p_decision text,p_checks boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reviewer uuid; reviewer_email text; r teyza_registration.real_review_requests%ROWTYPE; s jsonb; e teyza_registration.real_evidence_assets%ROWTYPE; items jsonb;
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
 IF p_action IS NULL OR p_action NOT IN ('view','ack_view','review') OR p_intake IS NULL OR p_revision IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.owner_intake o WHERE o.intake_id=p_intake
 AND lower(btrim(o.verified_email)) IS DISTINCT FROM reviewer_email AND o.canonical_owner_id IS DISTINCT FROM reviewer) THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO r FROM teyza_registration.real_review_requests WHERE intake_id=p_intake FOR UPDATE;
 s:=teyza_registration.real_review_snapshot(p_intake);
 IF r.intake_id IS NULL OR r.state<>'pending_review' OR r.revision<>p_revision OR s IS NULL OR s->>'hash' IS DISTINCT FROM r.snapshot_hash
 THEN RETURN jsonb_build_object('status',409); END IF;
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

CREATE OR REPLACE FUNCTION teyza_registration.public_final_admin_review(p_token bytea,p_intake uuid,p_revision integer,p_decision text,p_checks jsonb,p_reason text,p_history_checked boolean,p_snapshot text,p_claim_distance integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE staff uuid; owner uuid; f teyza_registration.public_final_submissions%ROWTYPE; o teyza_registration.owner_intake%ROWTYPE;
 r teyza_registration.real_review_requests%ROWTYPE; m teyza_registration.public_membership_intents%ROWTYPE; l teyza_registration.real_location_requests%ROWTYPE;
 w teyza_registration.pilot_whatsapp_preferences%ROWTYPE; primary_phone teyza_registration.pilot_phone_challenges%ROWTYPE; secondary_phone teyza_registration.pilot_phone_challenges%ROWTYPE;
 asset teyza_registration.real_evidence_assets%ROWTYPE; card teyza_registration.public_card_verifications%ROWTYPE;
 g jsonb; snap jsonb; evidence jsonb:='{}'::jsonb; record jsonb; base jsonb; proof jsonb; release_result jsonb; claim_identity_hash text;
 reg text; provider text; chosen_number text; verified_at timestamptz; now_at timestamptz; submitted_ms bigint; now_ms bigint;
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
 IF snap IS NULL OR l.intake_id IS NULL OR m.mode IS DISTINCT FROM f.mode
 OR (l.claim_kind='existing' AND (p_claim_distance IS NULL OR p_claim_distance NOT BETWEEN 0 AND 1000))
 OR (l.claim_kind='new' AND p_claim_distance IS NOT NULL)
 OR length(btrim(coalesce(l.location_data->>'address',''))) NOT BETWEEN 5 AND 240
 OR length(btrim(coalesce(l.location_data->>'area',''))) NOT BETWEEN 2 AND 100
 OR length(btrim(coalesce(l.location_data->>'city',''))) NOT BETWEEN 2 AND 100
 OR l.location_data->>'directorySearchPending'='true'
 OR jsonb_typeof(l.location_data->'latitude') IS DISTINCT FROM 'number' OR jsonb_typeof(l.location_data->'longitude') IS DISTINCT FROM 'number'
 OR (coalesce(l.location_data->>'locationSource','gps')<>'manual' AND ((l.location_data->>'capturedAt')::numeric>teyza_registration.final_epoch(l.recorded_at)
 OR (l.location_data->>'capturedAt')::numeric<teyza_registration.final_epoch(l.recorded_at)-600000))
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
