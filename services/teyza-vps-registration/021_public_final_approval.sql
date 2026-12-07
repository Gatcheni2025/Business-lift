-- 021: final submission, independent approval and voucher entitlement.
-- Candidate only. No login grants, provider calls or public proxy routes.
-- Live historical reconciliation, directory recheck, payment/runtime and
-- publication acceptance are prerequisites for enabling the adapter.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff'
 OR to_regclass('teyza_registration.public_card_verifications') IS NULL
 OR to_regclass('teyza_registration.approved_claims') IS NULL
 OR to_regprocedure('teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)') IS NULL
 THEN RAISE EXCEPTION 'Expected accepted registration contracts'; END IF;
END $guard$;
CREATE TABLE teyza_registration.public_final_submissions (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.public_contact_admissions(intake_id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK(revision>0),
 review_revision integer NOT NULL CHECK(review_revision>0),
 snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
 mode text NOT NULL CHECK(mode IN ('voucher','card')),
 services jsonb NOT NULL CHECK(jsonb_typeof(services)='array'),
 terms_version text NOT NULL CHECK(terms_version='public-final-v1'),
 submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL CHECK(state IN ('pending_review','needs_correction','rejected','withdrawn','approved')),
 reviewer_id uuid REFERENCES teyza.accounts(id),
 reason text CHECK(reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 500),
 registration_id text UNIQUE REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 CHECK((state='approved')=(registration_id IS NOT NULL)),
 CHECK((state IN ('pending_review','withdrawn'))=(reviewer_id IS NULL))
);
CREATE TABLE teyza_registration.public_listing_entitlements (
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 source text NOT NULL CHECK(source='voucher'),
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 revoked_at timestamptz,
 voucher_reference text NOT NULL UNIQUE REFERENCES teyza_registration.consumed_vouchers(reservation_id) ON DELETE RESTRICT
);
REVOKE ALL ON TABLE teyza_registration.public_final_submissions,teyza_registration.public_listing_entitlements FROM PUBLIC;

CREATE FUNCTION teyza_registration.final_current_membership(p_intake uuid,p_context jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE m teyza_registration.public_membership_intents%ROWTYPE;
BEGIN
 IF p_context IS NULL THEN RETURN false; END IF;
 SELECT * INTO m FROM teyza_registration.public_membership_intents WHERE intake_id=p_intake;
 IF NOT FOUND OR m.expires_at<=clock_timestamp() OR m.snapshot_hash IS DISTINCT FROM p_context->>'hash'
 OR m.review_revision::text IS DISTINCT FROM p_context->>'revision' THEN RETURN false; END IF;
 IF m.mode='voucher' THEN
  RETURN teyza_registration.public_membership_projection(p_intake,p_context)->>'state'='voucher_reserved';
 END IF;
 RETURN teyza_registration.card_approval_ready(p_intake,m.snapshot_hash,m.review_revision);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.final_current_membership(uuid,jsonb) FROM PUBLIC;

CREATE FUNCTION teyza_registration.final_owner_projection(p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE f teyza_registration.public_final_submissions%ROWTYPE; state text; active boolean:=false; g jsonb;
BEGIN
 SELECT * INTO f FROM teyza_registration.public_final_submissions WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN jsonb_build_object('schema',1,'state','not_submitted','revision',0,'businessApproved',false,'membershipActive',false); END IF;
 state:=f.state;
 IF state='pending_review' THEN
  g:=teyza_registration.public_membership_context(p_intake);
  IF g IS NULL OR g->>'hash' IS DISTINCT FROM f.snapshot_hash OR g->>'revision' IS DISTINCT FROM f.review_revision::text
   OR NOT teyza_registration.final_current_membership(p_intake,g) THEN state:='verification_expired'; END IF;
 END IF;
 IF state='approved' THEN
  active:=EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements e
  WHERE e.registration_id=f.registration_id AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp());
 END IF;
 RETURN jsonb_build_object('schema',1,'state',state,'revision',f.revision,'businessApproved',state='approved','membershipActive',active,
 'registrationId',f.registration_id,'reason',CASE WHEN state IN ('needs_correction','rejected') THEN f.reason ELSE NULL END);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.final_owner_projection(uuid) FROM PUBLIC;

CREATE FUNCTION teyza_registration.public_final_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 SELECT o.intake_id INTO who FROM teyza_registration.owner_intake o JOIN teyza_registration.public_contact_admissions a USING(intake_id)
 WHERE o.auth_project='business-lift-3c19c' AND o.auth_uid=p_uid AND o.provider_id=p_provider AND o.provider_subject=p_subject
 AND lower(btrim(o.verified_email))=lower(btrim(p_email));
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.final_owner_projection(who));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_final_status(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_final_status(text,text,text,text) TO teyza_public_evidence;

CREATE FUNCTION teyza_registration.public_final_submit(p_uid text,p_provider text,p_subject text,p_email text,p_review integer,p_services jsonb,p_terms text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; g jsonb; f teyza_registration.public_final_submissions%ROWTYPE; m teyza_registration.public_membership_intents%ROWTYPE;
BEGIN
 IF p_terms IS DISTINCT FROM 'public-final-v1' OR p_confirm IS DISTINCT FROM true OR p_review IS NULL OR p_review<1
 OR p_services IS NULL OR jsonb_typeof(p_services)<>'array' THEN RETURN jsonb_build_object('status',400); END IF;
 IF jsonb_array_length(p_services) NOT BETWEEN 1 AND 20
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_services) x WHERE jsonb_typeof(x)<>'string')
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(p_services) x WHERE length(x) NOT BETWEEN 2 AND 80 OR x<>btrim(x) OR x~'[[:cntrl:]]')
 OR (SELECT count(DISTINCT lower(x)) FROM jsonb_array_elements_text(p_services) x)<>jsonb_array_length(p_services)
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 g:=teyza_registration.public_membership_context(who);
 IF g IS NULL OR g->>'revision' IS DISTINCT FROM p_review::text OR NOT teyza_registration.final_current_membership(who,g)
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO m FROM teyza_registration.public_membership_intents WHERE intake_id=who;
 SELECT * INTO f FROM teyza_registration.public_final_submissions WHERE intake_id=who FOR UPDATE;
 IF FOUND THEN
  IF f.state='pending_review' AND f.review_revision=p_review AND f.snapshot_hash=g->>'hash' AND f.services=p_services
   THEN RETURN jsonb_build_object('status',200,'result',teyza_registration.final_owner_projection(who)); END IF;
  IF f.state NOT IN ('needs_correction','withdrawn') THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 INSERT INTO teyza_registration.public_final_submissions(intake_id,revision,review_revision,snapshot_hash,mode,services,terms_version,state)
 VALUES(who,1,p_review,g->>'hash',m.mode,p_services,p_terms,'pending_review')
 ON CONFLICT(intake_id) DO UPDATE SET revision=public_final_submissions.revision+1,review_revision=EXCLUDED.review_revision,
 snapshot_hash=EXCLUDED.snapshot_hash,mode=EXCLUDED.mode,services=EXCLUDED.services,terms_version=EXCLUDED.terms_version,
 submitted_at=clock_timestamp(),state='pending_review',reviewer_id=NULL,reason=NULL;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.final_owner_projection(who));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_final_submit(text,text,text,text,integer,jsonb,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_final_submit(text,text,text,text,integer,jsonb,text,boolean) TO teyza_public_evidence;

CREATE OR REPLACE FUNCTION teyza_registration.public_real_capture_withdraw(p_uid text,p_provider text,p_subject text,p_email text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; result jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 result:=teyza_registration.real_capture_withdraw(p_uid,p_provider,p_subject,p_email,p_confirm);
 IF result->>'status'='200' THEN
  UPDATE teyza_registration.public_final_submissions SET state='withdrawn',revision=revision+1,reviewer_id=NULL,reason=NULL
  WHERE intake_id=who AND state IN ('pending_review','needs_correction');
 END IF;
 -- Card verification/refund ledger remains independent of this deletion.
 RETURN result;
END $fn$;

CREATE FUNCTION teyza_registration.final_independent(p_intake uuid,p_staff uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT EXISTS(SELECT 1 FROM teyza_registration.owner_intake o JOIN teyza.accounts a ON a.id=p_staff
 WHERE o.intake_id=p_intake AND o.canonical_owner_id IS DISTINCT FROM p_staff
 AND lower(btrim(o.verified_email)) IS DISTINCT FROM lower(btrim(a.email)))
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.final_independent(uuid,uuid) FROM PUBLIC;

CREATE FUNCTION teyza_registration.public_final_admin_queue(p_token bytea,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE staff uuid; items jsonb; total bigint;
BEGIN
 staff:=teyza_registration.active_admin(p_token);
 IF staff IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT count(*) INTO total FROM teyza_registration.public_final_submissions f WHERE teyza_registration.final_independent(f.intake_id,staff);
 SELECT coalesce(jsonb_agg(v.item ORDER BY v.submitted_at DESC,v.intake_id),'[]'::jsonb) INTO items FROM (
 SELECT f.intake_id,f.submitted_at,jsonb_build_object('id',f.intake_id,'revision',f.revision,'state',teyza_registration.final_owner_projection(f.intake_id)->>'state',
 'name',coalesce(app.record#>>'{business,name}',att.business_name),'province',coalesce(app.record#>>'{business,province}',att.province),
 'mode',f.mode,'submittedAt',f.submitted_at) item
 FROM teyza_registration.public_final_submissions f LEFT JOIN teyza_registration.real_business_attestations att ON att.intake_id=f.intake_id AND att.expires_at>clock_timestamp()
 LEFT JOIN teyza_registration.applications app ON app.registration_id=f.registration_id
 WHERE teyza_registration.final_independent(f.intake_id,staff) ORDER BY f.submitted_at DESC,f.intake_id LIMIT 50 OFFSET p_offset) v;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('items',items,'total',total,'offset',p_offset));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_final_admin_queue(bytea,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_final_admin_queue(bytea,integer) TO teyza_real_review;

CREATE FUNCTION teyza_registration.public_final_admin_context(p_token bytea,p_intake uuid,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE staff uuid; f teyza_registration.public_final_submissions%ROWTYPE; snap jsonb; g jsonb; o teyza_registration.owner_intake%ROWTYPE; r teyza_registration.real_review_requests%ROWTYPE;
BEGIN
 staff:=teyza_registration.active_admin(p_token);
 IF staff IS NULL OR NOT teyza_registration.final_independent(p_intake,staff) THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO f FROM teyza_registration.public_final_submissions WHERE intake_id=p_intake;
 IF NOT FOUND OR f.state<>'pending_review' OR f.revision IS DISTINCT FROM p_revision THEN RETURN jsonb_build_object('status',409); END IF;
 g:=teyza_registration.public_membership_context(p_intake);
 IF g IS NULL OR g->>'hash' IS DISTINCT FROM f.snapshot_hash OR g->>'revision' IS DISTINCT FROM f.review_revision::text
 OR NOT teyza_registration.final_current_membership(p_intake,g) THEN RETURN jsonb_build_object('status',409); END IF;
 snap:=teyza_registration.real_review_snapshot(p_intake);
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 SELECT * INTO r FROM teyza_registration.real_review_requests WHERE intake_id=p_intake;
 -- Minimal context for the trusted live historical and directory checks.
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',p_intake,'revision',f.revision,'snapshotHash',f.snapshot_hash,
 'name',snap->>'name','province',snap->>'province','location',snap->'location','claimKind',snap->>'claimKind','placeId',snap->>'placeId',
 'provider',o.provider_id,'providerSubject',o.provider_subject,'firebaseUid',o.auth_uid,'verifiedEmail',o.verified_email,'mode',f.mode,
 'evidenceReviewerMatches',r.reviewer_id=staff,'services',f.services));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_final_admin_context(bytea,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_final_admin_context(bytea,uuid,integer) TO teyza_real_review;

CREATE FUNCTION teyza_registration.final_epoch(p_time timestamptz)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog AS $fn$ SELECT floor(extract(epoch FROM p_time)*1000)::bigint $fn$;
REVOKE ALL ON FUNCTION teyza_registration.final_epoch(timestamptz) FROM PUBLIC;

CREATE FUNCTION teyza_registration.public_final_admin_review(p_token bytea,p_intake uuid,p_revision integer,p_decision text,p_checks jsonb,p_reason text,p_history_checked boolean,p_snapshot text,p_claim_distance integer)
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
 OR (l.location_data->>'capturedAt')::numeric>teyza_registration.final_epoch(l.recorded_at)
 OR (l.location_data->>'capturedAt')::numeric<teyza_registration.final_epoch(l.recorded_at)-600000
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
    'accuracyM',l.location_data->'accuracyM','capturedAt',l.location_data->'capturedAt','onSiteDeclared',true,'geographyChecked',true,'receiptId',reg),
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
REVOKE ALL ON FUNCTION teyza_registration.public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer) TO teyza_real_review;

-- Only an active, approved voucher listing appears in this safe projection.
-- Card approval is not a paid entitlement; recurring activation is separate.
CREATE ROLE teyza_approved_listing_reader NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
GRANT CONNECT ON DATABASE teyza_staff TO teyza_approved_listing_reader;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_approved_listing_reader;
CREATE FUNCTION teyza_registration.public_approved_listing_page(p_offset integer)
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
 AND a.record#>>'{business,locationPublicationConsent}'='true' AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp()
 ORDER BY a.registration_id LIMIT 50 OFFSET p_offset) q;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('items',items,'offset',p_offset));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_approved_listing_page(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_approved_listing_page(integer) TO teyza_approved_listing_reader;
