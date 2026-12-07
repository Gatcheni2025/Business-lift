-- Bind the existing NBC voucher contract to current genuine evidence review.
-- Candidate only: no checkout, consumption, business approval, listing credit
-- activation or payment provider grants. No existing voucher rows are changed.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff'
 OR to_regclass('teyza.nbc_voucher_reservations') IS NULL
 OR to_regclass('teyza_registration.real_review_requests') IS NULL
 OR to_regprocedure('teyza_registration.public_contact_owner(text,text,text,text)') IS NULL
 THEN RAISE EXCEPTION 'Existing VPS NBC voucher and public registration contracts required'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_public_evidence' AND NOT rolcanlogin)
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_real_review' AND NOT rolcanlogin)
 THEN RAISE EXCEPTION 'Expected locked public evidence and review roles'; END IF;
END $guard$;

CREATE TABLE teyza_registration.public_membership_intents (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.real_review_requests(intake_id) ON DELETE CASCADE,
 review_revision integer NOT NULL CHECK(review_revision>0),
 snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
 mode text NOT NULL CHECK(mode IN ('voucher','card')),
 voucher_reference text UNIQUE,
 voucher_place_id text UNIQUE,
 voucher_consultant uuid REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 selected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 terms_version text NOT NULL CHECK(terms_version='enhanced-listing-card-verification-v1-20261203'),
 CHECK(expires_at>selected_at AND expires_at<=selected_at+interval '7 days'),
 CHECK((mode='voucher' AND voucher_reference IS NOT NULL AND voucher_place_id IS NOT NULL AND voucher_consultant IS NOT NULL)
 OR (mode='card' AND voucher_reference IS NULL AND voucher_place_id IS NULL AND voucher_consultant IS NULL))
);
CREATE TABLE teyza_registration.public_voucher_attempts (
 intake_id uuid NOT NULL REFERENCES teyza_registration.public_contact_admissions(intake_id) ON DELETE CASCADE,
 attempted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX public_voucher_attempts_owner_time ON teyza_registration.public_voucher_attempts(intake_id,attempted_at);
REVOKE ALL ON TABLE teyza_registration.public_membership_intents,teyza_registration.public_voucher_attempts FROM PUBLIC;

-- Re-evaluate the accepted snapshot; an old decision is not usable after
-- contact changes, withdrawal, expiry or a replacement review.
CREATE FUNCTION teyza_registration.public_membership_context(p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE r teyza_registration.real_review_requests%ROWTYPE; s jsonb; deadline timestamptz;
BEGIN
 SELECT * INTO r FROM teyza_registration.real_review_requests WHERE intake_id=p_intake;
 IF r.intake_id IS NULL OR r.state<>'evidence_accepted' OR r.reviewer_id IS NULL THEN RETURN NULL; END IF;
 s:=teyza_registration.real_review_snapshot(p_intake);
 SELECT expires_at INTO deadline FROM teyza_registration.real_capture_permits WHERE intake_id=p_intake;
 IF s IS NULL OR s->>'hash' IS DISTINCT FROM r.snapshot_hash OR deadline IS NULL OR deadline<=clock_timestamp()
 THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('revision',r.revision,'hash',r.snapshot_hash,'claimKind',s->>'claimKind','placeId',s->>'placeId','expiresAt',deadline);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_membership_context(uuid) FROM PUBLIC;

CREATE FUNCTION teyza_registration.public_membership_projection(p_intake uuid,p_context jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE m teyza_registration.public_membership_intents%ROWTYPE; state text:='choose_membership';
BEGIN
 SELECT * INTO m FROM teyza_registration.public_membership_intents WHERE intake_id=p_intake;
 IF FOUND THEN
  IF m.expires_at<=clock_timestamp() OR m.review_revision::text IS DISTINCT FROM p_context->>'revision'
   OR m.snapshot_hash IS DISTINCT FROM p_context->>'hash' THEN state:='needs_support';
  ELSIF m.mode='voucher' THEN
   IF EXISTS(SELECT 1 FROM teyza.nbc_voucher_reservations v WHERE v.reference=m.voucher_reference AND v.place_id=m.voucher_place_id
       AND v.consultant=m.voucher_consultant AND v.value_cents=118800 AND v.months=12)
    AND NOT EXISTS(SELECT 1 FROM teyza_registration.consumed_vouchers c WHERE c.reservation_id IN (m.voucher_reference,m.voucher_place_id))
   THEN state:='voucher_reserved'; ELSE state:='needs_support'; END IF;
  ELSE state:='card_selected'; END IF;
 END IF;
 RETURN jsonb_build_object('schema',1,'state',state,'listingMonthlyCents',9900,'verificationCents',1000,
 'voucherValueCents',118800,'voucherMonths',12,'currency','ZAR',
 'businessApproved',false,'membershipActive',false,'paymentsEnabled',false,'finalSubmissionEnabled',false);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_membership_projection(uuid,jsonb) FROM PUBLIC;

CREATE FUNCTION teyza_registration.public_membership_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; g jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 g:=teyza_registration.public_membership_context(who);
 IF g IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.public_membership_projection(who,g));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_membership_status(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_membership_status(text,text,text,text) TO teyza_public_evidence;

CREATE FUNCTION teyza_registration.public_membership_choose(p_uid text,p_provider text,p_subject text,p_email text,p_mode text,p_reference text,p_terms text,p_confirm boolean)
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
  -- Count attempts durably per admitted owner; the reference is not logged
  -- in the attempt table and unrecognized/mismatching codes look identical.
  IF (SELECT count(*) FROM teyza_registration.public_voucher_attempts WHERE intake_id=who AND attempted_at>clock_timestamp()-interval '24 hours')>=5
  THEN RETURN jsonb_build_object('status',429); END IF;
  INSERT INTO teyza_registration.public_voucher_attempts(intake_id) VALUES(who);
  IF g->>'claimKind' IS DISTINCT FROM 'existing' OR g->>'placeId' IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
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
REVOKE ALL ON FUNCTION teyza_registration.public_membership_choose(text,text,text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_membership_choose(text,text,text,text,text,text,text,boolean) TO teyza_public_evidence;

-- Reuse the existing expiry/withdrawal cascade for holds. Retain only the
-- previous 24-hour voucher-attempt counters, not references or raw attempts.
CREATE FUNCTION teyza_registration.public_voucher_attempts_purge()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE n integer;
BEGIN
 DELETE FROM teyza_registration.public_voucher_attempts WHERE attempted_at<=clock_timestamp()-interval '24 hours';
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_voucher_attempts_purge() FROM PUBLIC;

-- Independent review may inspect selection state but never receive the code,
-- charge a card, create a merchant account or approve the business here.
CREATE FUNCTION teyza_registration.public_membership_admin_status(p_token bytea,p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reviewer uuid; g jsonb;
BEGIN
 reviewer:=teyza_registration.active_admin(p_token);
 IF reviewer IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.public_contact_admissions a
 JOIN teyza_registration.owner_intake o ON o.intake_id=a.intake_id JOIN teyza.accounts staff ON staff.id=reviewer
 WHERE a.intake_id=p_intake AND o.canonical_owner_id IS DISTINCT FROM reviewer AND lower(btrim(o.verified_email)) IS DISTINCT FROM lower(btrim(staff.email)))
 THEN RETURN jsonb_build_object('status',403); END IF;
 g:=teyza_registration.public_membership_context(p_intake);
 IF g IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.public_membership_projection(p_intake,g));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_membership_admin_status(bytea,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_membership_admin_status(bytea,uuid) TO teyza_real_review;
