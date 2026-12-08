-- 034: Continue a verified, unfinished legacy registration on the free listing path.
-- The frozen registry, legacy verdict, live-card and renewal guards remain unchanged.
-- No historical account, subscription, voucher or owner record is deleted or edited.
CREATE TABLE teyza_registration.pending_legacy_registration_audit(
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 historical_uid text NOT NULL UNIQUE,
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 registration_id text NOT NULL UNIQUE,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE teyza_registration.pending_legacy_registration_audit FROM PUBLIC;

CREATE FUNCTION teyza_registration.pending_legacy_registration_allowed(p_intake uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE o teyza_registration.owner_intake%ROWTYPE;
 h teyza_registration.legacy_review_registry%ROWTYPE;
 f teyza_registration.finance_provider_snapshot%ROWTYPE;
 v jsonb; a jsonb; n integer;
BEGIN
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 IF NOT FOUND OR o.declared_intent IS DISTINCT FROM 'new_business'
 OR o.state NOT IN ('pending_identity_review','ready_to_register') THEN RETURN false; END IF;
 -- Restrict this exception to the free welcome listing and independently
 -- accepted current evidence. Existing business claims remain held.
 IF NOT EXISTS(
 SELECT 1 FROM teyza_registration.public_final_submissions s
 JOIN teyza_registration.real_review_requests r USING(intake_id)
 JOIN teyza_registration.public_membership_intents m USING(intake_id)
 JOIN teyza_registration.real_location_requests l USING(intake_id)
 WHERE s.intake_id=p_intake AND s.state='pending_review' AND r.state='evidence_accepted'
 AND r.reviewer_id IS NOT NULL AND r.snapshot_hash=s.snapshot_hash AND r.revision=s.review_revision
 AND s.mode='voucher' AND m.mode='voucher' AND m.welcome_voucher IS TRUE
 AND m.expires_at>clock_timestamp() AND l.claim_kind='new' AND l.place_id IS NULL
 ) THEN RETURN false; END IF;
 SELECT * INTO h FROM teyza_registration.legacy_review_registry WHERE singleton FOR SHARE;
 SELECT * INTO f FROM teyza_registration.finance_provider_snapshot WHERE singleton FOR SHARE;
 v:=teyza_registration.legacy_registration_verdict(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email,NULL);
 IF v->'complete' IS DISTINCT FROM 'true'::jsonb OR v->'hasRegistration' IS DISTINCT FROM 'true'::jsonb
 OR v->'identityConflict' IS DISTINCT FROM 'false'::jsonb
 OR jsonb_typeof(h.data->'accounts') IS DISTINCT FROM 'array'
 OR jsonb_typeof(f.data->'subscriptions') IS DISTINCT FROM 'array'
 OR NOT coalesce((h.data->'ownerIds') ? o.auth_uid,false)
 OR NOT coalesce((h.data->'emails') ? lower(btrim(o.verified_email)),false)
 OR NOT coalesce((h.data->'subjects') ? (o.provider_id||':'||o.provider_subject),false)
 THEN RETURN false; END IF;
 SELECT count(*) INTO n FROM jsonb_array_elements(h.data->'accounts') x
 WHERE x->>'uid'=o.auth_uid OR lower(btrim(x->>'email'))=lower(btrim(o.verified_email));
 IF n<>1 THEN RETURN false; END IF;
 SELECT x INTO a FROM jsonb_array_elements(h.data->'accounts') x
 WHERE x->>'uid'=o.auth_uid AND lower(btrim(x->>'email'))=lower(btrim(o.verified_email));
 IF a IS NULL OR a->>'approvalStatus' IS DISTINCT FROM 'pending'
 OR a->'authMatched' IS DISTINCT FROM 'true'::jsonb
 OR a->'flags' IS DISTINCT FROM '[]'::jsonb
 OR a->>'disposition' IS DISTINCT FROM 'candidate_for_independent_review'
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(f.data->'subscriptions') x
    WHERE lower(btrim(x->>'email'))=lower(btrim(o.verified_email)))
 OR EXISTS(SELECT 1 FROM teyza_registration.pending_legacy_registration_audit k
    WHERE k.historical_uid=o.auth_uid OR k.intake_id=p_intake)
 THEN RETURN false; END IF;
 RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.pending_legacy_registration_allowed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.pending_legacy_registration_allowed(uuid) TO teyza_real_review;

CREATE OR REPLACE FUNCTION teyza_registration.guard_final_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF NEW.state='approved' AND OLD.state IS DISTINCT FROM 'approved' THEN
  IF teyza_registration.pending_legacy_registration_allowed(NEW.intake_id) THEN
   -- The final approval procedure has already independently verified all
   -- nine checks, created the canonical account and inserted its review
   -- audit. Record continuation exactly once in that same transaction.
   IF NEW.reviewer_id IS NULL OR NEW.registration_id IS DISTINCT FROM NEW.intake_id::text
   OR NOT EXISTS(SELECT 1 FROM teyza_registration.review_audit a
     WHERE a.registration_id=NEW.registration_id AND a.actor_id=NEW.reviewer_id
     AND a.decision='approve' AND a.review_checks->'noDuplicateBusiness'='true'::jsonb
     AND a.review_checks->'ownerIdentity'='true'::jsonb)
   THEN RAISE EXCEPTION 'Independent historical continuation review required' USING ERRCODE='check_violation'; END IF;
   INSERT INTO teyza_registration.pending_legacy_registration_audit(intake_id,historical_uid,source_sha256,reviewer_id,registration_id)
   SELECT NEW.intake_id,o.auth_uid,h.source_sha256,NEW.reviewer_id,NEW.registration_id
   FROM teyza_registration.owner_intake o CROSS JOIN teyza_registration.legacy_review_registry h
   WHERE o.intake_id=NEW.intake_id AND h.singleton;
  ELSE
   PERFORM teyza_registration.assert_new_history(NEW.intake_id,teyza_registration.real_review_snapshot(NEW.intake_id)->>'placeId');
  END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.guard_final_history() FROM PUBLIC;
