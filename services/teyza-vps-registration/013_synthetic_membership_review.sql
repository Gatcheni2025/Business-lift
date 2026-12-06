-- Synthetic completion only. No canonical application, voucher, charge or approval.
-- Deployment must be separate from the previously accepted v8 evidence service.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR to_regclass('teyza_registration.pilot_location_requests') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_evidence_pilot')
 THEN RAISE EXCEPTION 'Accepted synthetic evidence pilot required'; END IF;
END $guard$;
CREATE TABLE teyza_registration.pilot_completion (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
 mode text NOT NULL CHECK(mode IN ('voucher','card','request_voucher')),
 state text NOT NULL CHECK(state IN ('waiting_for_test_voucher','ready_for_test_submission','pending_test_review','test_accepted','test_needs_correction','test_rejected')),
 revision integer NOT NULL CHECK(revision>0),
 expires_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 submitted_at timestamptz,
 synthetic_only boolean NOT NULL DEFAULT true CHECK(synthetic_only),
 CHECK((mode='request_voucher')=(state='waiting_for_test_voucher')),
 CHECK((state IN ('pending_test_review','test_accepted','test_needs_correction','test_rejected'))=(submitted_at IS NOT NULL))
);
CREATE TABLE teyza_registration.pilot_completion_audit (
 intake_id uuid NOT NULL REFERENCES teyza_registration.pilot_completion(intake_id) ON DELETE CASCADE,
 revision integer NOT NULL,
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 decision text NOT NULL CHECK(decision IN ('test_accepted','test_needs_correction','test_rejected')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(intake_id,revision)
);
REVOKE ALL ON TABLE teyza_registration.pilot_completion,teyza_registration.pilot_completion_audit FROM PUBLIC;

-- Read and bind the current synthetic evidence + location. A replacement,
-- expiry, or changed business/contact context invalidates an old submission.
-- Private helper only; no direct grant.
CREATE FUNCTION teyza_registration.pilot_completion_snapshot(p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE o teyza_registration.owner_intake%ROWTYPE;
 l teyza_registration.pilot_location_requests%ROWTYPE;
 g jsonb; n integer; expiry timestamptz; ids uuid[];
BEGIN
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 IF NOT FOUND OR o.state<>'pending_identity_review' THEN RETURN NULL; END IF;
 g:=teyza_registration.pilot_evidence_context(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email);
 IF g->>'status' IS DISTINCT FROM '200' OR jsonb_array_length(g->'assets')<>3 OR g->'location' IS NULL OR g->'location'='null'::jsonb
 THEN RETURN NULL; END IF;
 SELECT count(*)::integer,min(recorded_at)+interval '24 hours',array_agg(asset_id ORDER BY slot)
 INTO n,expiry,ids FROM teyza_registration.pilot_evidence_assets
 WHERE intake_id=p_intake AND synthetic_only AND context_hash=g->>'contextHash';
 SELECT * INTO l FROM teyza_registration.pilot_location_requests WHERE intake_id=p_intake AND synthetic_only;
 IF n<>3 OR l.intake_id IS NULL OR l.context_hash IS DISTINCT FROM g->>'contextHash'
 OR l.evidence_ids IS DISTINCT FROM ids OR l.location_data->>'address' IS DISTINCT FROM 'Synthetic acceptance address'
 OR l.location_data->>'area' IS DISTINCT FROM 'Synthetic test area'
 OR l.location_data->>'city' IS DISTINCT FROM 'Durban'
 OR l.location_data->>'latitude' IS DISTINCT FROM '-29.8587'
 OR l.location_data->>'longitude' IS DISTINCT FROM '31.0218'
 OR l.location_data->>'ownerAuthorityDeclared' IS DISTINCT FROM 'true'
 OR l.location_data->>'duplicateReviewRequired' IS DISTINCT FROM 'true'
 THEN RETURN NULL; END IF;
 expiry:=least(expiry,l.recorded_at+interval '24 hours');
 IF expiry<=clock_timestamp() THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('snapshotHash',encode(sha256(convert_to(jsonb_build_array(g->>'contextHash',ids,to_jsonb(l))::text,'UTF8')),'hex'),
 'expiresAt',expiry,'claimKind',l.claim_kind,'placeId',l.place_id,'province',g->>'province','businessName',g->>'name',
 'assets',jsonb_build_array('selfie','frontage','legal'));
END $fn$;

CREATE FUNCTION teyza_registration.pilot_completion_owner(p_uid text,p_provider text,p_subject text,p_email text,
 p_action text,p_mode text,p_code text,p_confirm boolean,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE g jsonb; snap jsonb; who uuid; r teyza_registration.pilot_completion%ROWTYPE; rev integer;
BEGIN
 IF p_action NOT IN ('status','membership','submit') OR p_action IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 g:=teyza_registration.pilot_evidence_context(p_uid,p_provider,p_subject,p_email);
 IF g->>'status' IS DISTINCT FROM '200' THEN RETURN jsonb_build_object('status',403); END IF;
 who:=(g->>'intakeId')::uuid;
 snap:=teyza_registration.pilot_completion_snapshot(who);
 IF snap IS NULL THEN
  IF p_action='status' THEN RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','location_required','revision',0,'syntheticOnly',true,'registrationCreated',false,'paymentCollected',false,'membershipActivated',false)); END IF;
  RETURN jsonb_build_object('status',409);
 END IF;
 SELECT * INTO r FROM teyza_registration.pilot_completion WHERE intake_id=who FOR UPDATE;
 rev:=coalesce(r.revision,0);
 IF p_action='membership' THEN
  IF p_revision IS DISTINCT FROM rev THEN RETURN jsonb_build_object('status',409); END IF;
  IF p_confirm IS DISTINCT FROM true OR p_mode IS NULL OR p_mode NOT IN ('voucher','card','request_voucher')
   OR (p_mode='voucher' AND p_code IS DISTINCT FROM 'TEYZA-TEST-1188')
   OR (p_mode<>'voucher' AND p_code IS NOT NULL) THEN RETURN jsonb_build_object('status',400); END IF;
  IF r.snapshot_hash=snap->>'snapshotHash' AND r.state IN ('pending_test_review','test_accepted','test_rejected')
   THEN RETURN jsonb_build_object('status',409); END IF;
  INSERT INTO teyza_registration.pilot_completion(intake_id,snapshot_hash,mode,state,revision,expires_at)
  VALUES(who,snap->>'snapshotHash',p_mode,CASE WHEN p_mode='request_voucher' THEN 'waiting_for_test_voucher' ELSE 'ready_for_test_submission' END,rev+1,(snap->>'expiresAt')::timestamptz)
  ON CONFLICT(intake_id) DO UPDATE SET snapshot_hash=EXCLUDED.snapshot_hash,mode=EXCLUDED.mode,state=EXCLUDED.state,
  revision=EXCLUDED.revision,expires_at=EXCLUDED.expires_at,recorded_at=clock_timestamp(),submitted_at=NULL
  RETURNING * INTO r;
 ELSIF p_action='submit' THEN
  IF p_revision IS DISTINCT FROM rev OR p_confirm IS DISTINCT FROM true OR r.state IS DISTINCT FROM 'ready_for_test_submission'
   OR r.snapshot_hash IS DISTINCT FROM snap->>'snapshotHash' OR r.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('status',409); END IF;
  UPDATE teyza_registration.pilot_completion SET state='pending_test_review',revision=rev+1,submitted_at=clock_timestamp()
  WHERE intake_id=who RETURNING * INTO r;
 END IF;
 IF r.intake_id IS NULL OR r.snapshot_hash IS DISTINCT FROM snap->>'snapshotHash' OR r.expires_at<=clock_timestamp()
 THEN RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','choose_membership','revision',rev,
  'syntheticOnly',true,'registrationCreated',false,'paymentCollected',false,'membershipActivated',false)); END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',r.state,'revision',r.revision,'mode',r.mode,
 'syntheticOnly',true,'registrationCreated',false,'paymentCollected',false,'membershipActivated',false));
END $fn$;

-- Only a current independent full Admin session may read/decide test reviews.
-- No raw document, phone, email, voucher secret, real approval or entitlement.
CREATE FUNCTION teyza_registration.pilot_completion_admin(p_token bytea,p_action text,p_intake uuid,p_revision integer,p_decision text,p_checks boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reviewer uuid; r teyza_registration.pilot_completion%ROWTYPE; snap jsonb; items jsonb;
BEGIN
 reviewer:=teyza_registration.active_admin(p_token);
 IF reviewer IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF p_action='list' THEN
  SELECT coalesce(jsonb_agg(x.item),'[]'::jsonb) INTO items FROM (
   SELECT jsonb_build_object('id',c.intake_id,'revision',c.revision,'state',c.state,'mode',c.mode,
    'businessName',s.v->>'businessName','province',s.v->>'province','claimKind',s.v->>'claimKind','placeId',s.v->>'placeId',
    'sampleSlots',s.v->'assets','submittedAt',c.submitted_at,'syntheticOnly',true) AS item
   FROM teyza_registration.pilot_completion c
   CROSS JOIN LATERAL (SELECT teyza_registration.pilot_completion_snapshot(c.intake_id) AS v) s
   JOIN teyza_registration.owner_intake o ON o.intake_id=c.intake_id
   WHERE c.submitted_at IS NOT NULL AND c.expires_at>clock_timestamp() AND c.snapshot_hash=s.v->>'snapshotHash'
    AND lower(btrim(o.verified_email)) IS DISTINCT FROM (SELECT lower(btrim(email)) FROM teyza.accounts WHERE id=reviewer)
   ORDER BY c.submitted_at DESC LIMIT 50) x;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('scope','synthetic_registration_reviews_only','items',items,'syntheticOnly',true));
 END IF;
 IF p_action IS DISTINCT FROM 'review' OR p_intake IS NULL OR p_revision IS NULL
 OR p_decision IS NULL OR p_decision NOT IN ('test_accepted','test_needs_correction','test_rejected') OR p_checks IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO r FROM teyza_registration.pilot_completion WHERE intake_id=p_intake FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.owner_intake o JOIN teyza.accounts a ON a.id=reviewer
  WHERE o.intake_id=p_intake AND (lower(btrim(o.verified_email))=lower(btrim(a.email)) OR o.canonical_owner_id=reviewer))
 THEN RETURN jsonb_build_object('status',403); END IF;
 snap:=teyza_registration.pilot_completion_snapshot(p_intake);
 IF r.state<>'pending_test_review' OR r.revision<>p_revision OR r.expires_at<=clock_timestamp()
 OR snap IS NULL OR r.snapshot_hash IS DISTINCT FROM snap->>'snapshotHash' THEN RETURN jsonb_build_object('status',409); END IF;
 UPDATE teyza_registration.pilot_completion SET state=p_decision,revision=revision+1 WHERE intake_id=p_intake RETURNING * INTO r;
 INSERT INTO teyza_registration.pilot_completion_audit(intake_id,revision,reviewer_id,decision)
 VALUES(p_intake,r.revision,reviewer,p_decision);
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',r.state,'revision',r.revision,'syntheticOnly',true,'businessApproved',false,'membershipActivated',false));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.pilot_completion_snapshot(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.pilot_completion_owner(text,text,text,text,text,text,text,boolean,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.pilot_completion_admin(bytea,text,uuid,integer,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_completion_owner(text,text,text,text,text,text,text,boolean,integer) TO teyza_evidence_pilot;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_completion_admin(bytea,text,uuid,integer,text,boolean) TO teyza_staff_app;
-- A future installer must add expiry cleanup for these synthetic-only records
-- and re-verify the live role ACLs. This candidate is not installed.
