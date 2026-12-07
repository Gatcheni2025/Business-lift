-- Universal new-business welcome voucher: unique, application-bound, no payment authority.
CREATE TABLE teyza_registration.welcome_listing_vouchers (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE CASCADE,
 reference text NOT NULL UNIQUE CHECK(reference ~ '^TZ-WELCOME-[a-f0-9]{32}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 issued_by uuid REFERENCES teyza.accounts(id) ON DELETE RESTRICT
);
REVOKE ALL ON TABLE teyza_registration.welcome_listing_vouchers FROM PUBLIC;
ALTER TABLE teyza_registration.public_membership_intents ADD COLUMN welcome_voucher boolean NOT NULL DEFAULT false;
-- Replace only the legacy voucher shape constraint; preserve every other check and unique key.
DO $guard$
DECLARE old_check text; n integer;
BEGIN
 SELECT count(*),min(conname) INTO n,old_check FROM pg_constraint
 WHERE conrelid='teyza_registration.public_membership_intents'::regclass AND contype='c'
 AND pg_get_constraintdef(oid) LIKE '%voucher_reference IS NOT NULL%voucher_place_id IS NOT NULL%voucher_consultant IS NOT NULL%';
 IF n<>1 THEN RAISE EXCEPTION 'Unexpected membership voucher constraint'; END IF;
 EXECUTE format('ALTER TABLE teyza_registration.public_membership_intents DROP CONSTRAINT %I',old_check);
END $guard$;
ALTER TABLE teyza_registration.public_membership_intents ADD CONSTRAINT membership_voucher_origin_check CHECK(
 (mode='card' AND NOT welcome_voucher AND voucher_reference IS NULL AND voucher_place_id IS NULL AND voucher_consultant IS NULL)
 OR (mode='voucher' AND NOT welcome_voucher AND voucher_reference IS NOT NULL AND voucher_place_id IS NOT NULL AND voucher_consultant IS NOT NULL)
 OR (mode='voucher' AND welcome_voucher AND voucher_reference ~ '^TZ-WELCOME-[a-f0-9]{32}$' AND voucher_consultant IS NULL AND voucher_reference IS NOT NULL)
);
-- Caller must first authenticate and obtain the current accepted review under the registration lock.
CREATE FUNCTION teyza_registration.ensure_welcome_voucher(p_intake uuid,p_admin uuid)
RETURNS text LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE code text; m teyza_registration.public_membership_intents%ROWTYPE;
BEGIN
 IF teyza_registration.public_membership_context(p_intake) IS NULL
 OR EXISTS(SELECT 1 FROM teyza_registration.public_final_submissions WHERE intake_id=p_intake AND state IN ('approved','rejected')) THEN RETURN NULL; END IF;
 SELECT * INTO m FROM teyza_registration.public_membership_intents WHERE intake_id=p_intake;
 IF FOUND AND NOT m.welcome_voucher THEN RETURN NULL; END IF;
 INSERT INTO teyza_registration.welcome_listing_vouchers(intake_id,reference,issued_by)
 VALUES(p_intake,'TZ-WELCOME-'||replace(gen_random_uuid()::text,'-',''),p_admin) ON CONFLICT(intake_id) DO NOTHING;
 SELECT reference INTO code FROM teyza_registration.welcome_listing_vouchers WHERE intake_id=p_intake;
 IF EXISTS(SELECT 1 FROM teyza_registration.consumed_vouchers WHERE reservation_id=code) THEN RETURN NULL; END IF;
 RETURN code;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.ensure_welcome_voucher(uuid,uuid) FROM PUBLIC;


CREATE OR REPLACE FUNCTION teyza_registration.public_membership_projection(p_intake uuid,p_context jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE m teyza_registration.public_membership_intents%ROWTYPE; state text:='choose_membership'; welcome_reference text;
BEGIN
 SELECT * INTO m FROM teyza_registration.public_membership_intents WHERE intake_id=p_intake;
 IF FOUND THEN
  IF m.expires_at<=clock_timestamp() OR m.review_revision::text IS DISTINCT FROM p_context->>'revision'
   OR m.snapshot_hash IS DISTINCT FROM p_context->>'hash' THEN state:='needs_support';
  ELSIF m.mode='voucher' AND m.welcome_voucher THEN
   IF EXISTS(SELECT 1 FROM teyza_registration.welcome_listing_vouchers v WHERE v.intake_id=p_intake AND v.reference=m.voucher_reference)
    AND m.voucher_place_id IS NOT DISTINCT FROM p_context->>'placeId'
    AND NOT EXISTS(SELECT 1 FROM teyza_registration.consumed_vouchers c WHERE c.reservation_id=m.voucher_reference)
   THEN state:='voucher_reserved'; ELSE state:='needs_support'; END IF;
  ELSIF m.mode='voucher' THEN
   IF EXISTS(SELECT 1 FROM teyza.nbc_voucher_reservations v WHERE v.reference=m.voucher_reference AND v.place_id=m.voucher_place_id
       AND v.consultant=m.voucher_consultant AND v.value_cents=118800 AND v.months=12)
    AND NOT EXISTS(SELECT 1 FROM teyza_registration.consumed_vouchers c WHERE c.reservation_id IN (m.voucher_reference,m.voucher_place_id))
   THEN state:='voucher_reserved'; ELSE state:='needs_support'; END IF;
  ELSE state:='card_selected'; END IF;
 END IF;
 IF state='choose_membership' OR (state='voucher_reserved' AND m.welcome_voucher) THEN
  SELECT reference INTO welcome_reference FROM teyza_registration.welcome_listing_vouchers WHERE intake_id=p_intake;
 END IF;
 RETURN jsonb_build_object('schema',1,'state',state,'welcomeReference',welcome_reference,'listingMonthlyCents',9900,'verificationCents',1000,
 'voucherValueCents',118800,'voucherMonths',12,'currency','ZAR',
 'businessApproved',false,'membershipActive',false,'paymentsEnabled',false,'finalSubmissionEnabled',false);
END $fn$;

CREATE OR REPLACE FUNCTION teyza_registration.public_membership_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; g jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 g:=teyza_registration.public_membership_context(who);
 IF g IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 PERFORM teyza_registration.ensure_welcome_voucher(who,NULL);
 RETURN jsonb_build_object('status',200,'result',teyza_registration.public_membership_projection(who,g));
END $fn$;

CREATE OR REPLACE FUNCTION teyza_registration.public_membership_choose(p_uid text,p_provider text,p_subject text,p_email text,p_mode text,p_reference text,p_terms text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; g jsonb; existing teyza_registration.public_membership_intents%ROWTYPE; v teyza.nbc_voucher_reservations%ROWTYPE; deadline timestamptz;
BEGIN
 IF p_mode IS NULL OR p_mode NOT IN ('voucher','card') OR p_terms IS DISTINCT FROM 'enhanced-listing-card-verification-v1-20261203'
 OR p_confirm IS DISTINCT FROM true OR (p_mode='voucher' AND (p_reference IS NULL OR length(p_reference) NOT BETWEEN 1 AND 160
 OR p_reference<>btrim(p_reference) OR p_reference ~ '[[:space:][:cntrl:]]')) OR (p_mode='card' AND p_reference IS NOT NULL)
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 g:=teyza_registration.public_membership_context(who);
 IF g IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 deadline:=(g->>'expiresAt')::timestamptz;
 SELECT * INTO existing FROM teyza_registration.public_membership_intents WHERE intake_id=who FOR UPDATE;
 IF FOUND THEN
  IF existing.expires_at<=clock_timestamp() OR existing.snapshot_hash IS DISTINCT FROM g->>'hash'
   OR existing.review_revision::text IS DISTINCT FROM g->>'revision'
  THEN RETURN jsonb_build_object('status',409); END IF;
  IF existing.mode=p_mode AND (p_mode='card' OR existing.voucher_reference=p_reference) THEN
   RETURN jsonb_build_object('status',200,'result',teyza_registration.public_membership_projection(who,g));
  END IF;
  -- Do not silently replace a reserved voucher with card billing. Once a
  -- payment path is selected, switching needs an explicit safe cancellation.
  RETURN jsonb_build_object('status',409);
 END IF;
 IF p_mode='voucher' THEN
  -- A welcome code is never transferable, even to another account at the same address.
  IF EXISTS(SELECT 1 FROM teyza_registration.welcome_listing_vouchers welcome WHERE welcome.intake_id=who AND welcome.reference=p_reference) THEN
   IF EXISTS(SELECT 1 FROM teyza_registration.consumed_vouchers WHERE reservation_id=p_reference)
    OR EXISTS(SELECT 1 FROM teyza_registration.approved_claims WHERE directory_place_id=g->>'placeId')
    OR EXISTS(SELECT 1 FROM teyza_registration.public_final_submissions WHERE intake_id=who AND state IN ('approved','rejected'))
    THEN RETURN jsonb_build_object('status',409); END IF;
   BEGIN
    INSERT INTO teyza_registration.public_membership_intents(intake_id,review_revision,snapshot_hash,mode,voucher_reference,voucher_place_id,welcome_voucher,expires_at,terms_version)
    VALUES(who,(g->>'revision')::integer,g->>'hash','voucher',p_reference,g->>'placeId',true,deadline,p_terms);
   EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409); END;
   RETURN jsonb_build_object('status',200,'result',teyza_registration.public_membership_projection(who,g));
  END IF;
  -- Count attempts durably per admitted owner; the reference is not logged
  -- in the attempt table and unrecognized/mismatching codes look identical.
  IF (SELECT count(*) FROM teyza_registration.public_voucher_attempts WHERE intake_id=who AND attempted_at>clock_timestamp()-interval '24 hours')>=5
  THEN RETURN jsonb_build_object('status',429); END IF;
  INSERT INTO teyza_registration.public_voucher_attempts(intake_id) VALUES(who);
  IF p_reference LIKE 'TZ-WELCOME-%' OR g->>'claimKind' IS DISTINCT FROM 'existing' OR g->>'placeId' IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
  SELECT * INTO v FROM teyza.nbc_voucher_reservations WHERE reference=p_reference AND place_id=g->>'placeId' FOR UPDATE;
  IF NOT FOUND OR v.value_cents IS DISTINCT FROM 118800 OR v.months IS DISTINCT FROM 12 OR v.consultant IS NULL
   OR EXISTS(SELECT 1 FROM teyza_registration.consumed_vouchers c WHERE c.reservation_id IN (v.reference,v.place_id))
   OR EXISTS(SELECT 1 FROM teyza_registration.public_membership_intents m WHERE m.voucher_reference=v.reference OR m.voucher_place_id=v.place_id)
  THEN RETURN jsonb_build_object('status',409); END IF;
  INSERT INTO teyza_registration.public_membership_intents(intake_id,review_revision,snapshot_hash,mode,voucher_reference,voucher_place_id,voucher_consultant,expires_at,terms_version)
  VALUES(who,(g->>'revision')::integer,g->>'hash','voucher',v.reference,v.place_id,v.consultant,deadline,p_terms);
 ELSE
  -- Selection only; this is not permission to charge, a card proof, a
  -- checkout reference or an active subscription.
  INSERT INTO teyza_registration.public_membership_intents(intake_id,review_revision,snapshot_hash,mode,expires_at,terms_version)
  VALUES(who,(g->>'revision')::integer,g->>'hash','card',deadline,p_terms);
 END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.public_membership_projection(who,g));
END $fn$;

CREATE FUNCTION teyza_registration.admin_issue_welcome_voucher(p_token bytea,p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reviewer uuid; code text;
BEGIN
 reviewer:=teyza_registration.active_admin(p_token);
 IF reviewer IS NULL OR NOT teyza_registration.final_independent(p_intake,reviewer) THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 code:=teyza_registration.ensure_welcome_voucher(p_intake,reviewer);
 IF code IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('welcomeReference',code,'voucherValueCents',118800,'voucherMonths',12,'businessApproved',false,'membershipActive',false));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.admin_issue_welcome_voucher(bytea,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.admin_issue_welcome_voucher(bytea,uuid) TO teyza_real_review;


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
 IF address_only AND (l.claim_kind IS DISTINCT FROM 'new' OR l.place_id IS NOT NULL OR (m.mode='voucher' AND NOT m.welcome_voucher)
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
  IF m.welcome_voucher THEN
   PERFORM 1 FROM teyza_registration.welcome_listing_vouchers v WHERE v.intake_id=p_intake AND v.reference=m.voucher_reference FOR UPDATE;
  ELSE
   PERFORM 1 FROM teyza.nbc_voucher_reservations v WHERE v.reference=m.voucher_reference AND v.place_id=l.place_id AND v.value_cents=118800 AND v.months=12
    AND v.consultant=m.voucher_consultant FOR UPDATE;
  END IF;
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
  VALUES(reg,owner,2,1,'approved',CASE WHEN m.mode='voucher' AND NOT m.welcome_voucher THEN 'nbc_referral' ELSE 'self_registered' END,m.voucher_consultant,f.submitted_at,record);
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
