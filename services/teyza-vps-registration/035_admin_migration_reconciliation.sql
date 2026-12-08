-- 035: Admin-visible legacy migration reconciliation for separately verified
-- new businesses on the free welcome voucher path. No billing or source edits.
-- Deploy only after disposable integration tests and authorized source import.
CREATE TABLE teyza_registration.legacy_migration_provider_bindings(
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 historical_uid text NOT NULL CHECK(historical_uid ~ '^[A-Za-z0-9_.:-]{1,128}$'),
 provider_key_sha256 text NOT NULL CHECK(provider_key_sha256 ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY(source_sha256,historical_uid,provider_key_sha256),
 UNIQUE(source_sha256,provider_key_sha256)
);
REVOKE ALL ON TABLE teyza_registration.legacy_migration_provider_bindings FROM PUBLIC;

-- An authorization exists only inside the explicit Admin decision transaction.
CREATE TABLE teyza_registration.legacy_migration_review_intents(
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 historical_uid text NOT NULL,
 source_sha256 text NOT NULL,
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 snapshot_hash text NOT NULL,
 review_note text NOT NULL CHECK(length(btrim(review_note)) BETWEEN 12 AND 500),
 transaction_id bigint NOT NULL
);
REVOKE ALL ON TABLE teyza_registration.legacy_migration_review_intents FROM PUBLIC;

CREATE TABLE teyza_registration.legacy_migration_approval_audit(
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 historical_uid text NOT NULL UNIQUE,
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 registration_id text NOT NULL UNIQUE REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 snapshot_hash text NOT NULL,
 review_note text NOT NULL CHECK(length(btrim(review_note)) BETWEEN 12 AND 500),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE teyza_registration.legacy_migration_approval_audit FROM PUBLIC;

-- The frozen global email/subject sets do NOT prove that a subject belongs
-- to a particular historical UID. Require the per-owner binding imported
-- from the exact accepted historical snapshot. Never merge based on email.
CREATE FUNCTION teyza_registration.legacy_migration_candidate(p_intake uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE o teyza_registration.owner_intake%ROWTYPE;
 h teyza_registration.legacy_review_registry%ROWTYPE;
 f teyza_registration.finance_provider_snapshot%ROWTYPE;
 v jsonb; a jsonb; n integer; business_name text; old_uid text;
BEGIN
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 IF NOT FOUND OR o.declared_intent IS DISTINCT FROM 'new_business'
 OR o.state NOT IN ('pending_identity_review','ready_to_register') THEN RETURN NULL; END IF;
 IF NOT EXISTS(
 SELECT 1 FROM teyza_registration.public_final_submissions s
 JOIN teyza_registration.real_review_requests r USING(intake_id)
 JOIN teyza_registration.public_membership_intents m USING(intake_id)
 JOIN teyza_registration.real_location_requests l USING(intake_id)
 WHERE s.intake_id=p_intake AND s.state='pending_review' AND r.state='evidence_accepted'
 AND r.reviewer_id IS NOT NULL AND r.snapshot_hash=s.snapshot_hash AND r.revision=s.review_revision
 AND s.mode='voucher' AND m.mode='voucher' AND m.welcome_voucher IS TRUE
 AND m.expires_at>clock_timestamp() AND l.claim_kind='new' AND l.place_id IS NULL
 ) THEN RETURN NULL; END IF;
 SELECT * INTO h FROM teyza_registration.legacy_review_registry WHERE singleton FOR SHARE;
 SELECT * INTO f FROM teyza_registration.finance_provider_snapshot WHERE singleton FOR SHARE;
 v:=teyza_registration.legacy_registration_verdict(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email,NULL);
 IF v->'complete' IS DISTINCT FROM 'true'::jsonb OR v->'hasRegistration' IS DISTINCT FROM 'true'::jsonb
 OR jsonb_typeof(h.data->'accounts') IS DISTINCT FROM 'array'
 OR jsonb_typeof(f.data->'subscriptions') IS DISTINCT FROM 'array'
 OR NOT coalesce((h.data->'emails') ? lower(btrim(o.verified_email)),false)
 OR NOT coalesce((h.data->'subjects') ? (o.provider_id||':'||o.provider_subject),false)
 THEN RETURN NULL; END IF;
 SELECT count(*) INTO n FROM jsonb_array_elements(h.data->'accounts') x
 WHERE x->>'uid'=o.auth_uid OR lower(btrim(x->>'email'))=lower(btrim(o.verified_email));
 IF n<>1 THEN RETURN NULL; END IF;
 SELECT x INTO a FROM jsonb_array_elements(h.data->'accounts') x
 WHERE lower(btrim(x->>'email'))=lower(btrim(o.verified_email));
 old_uid:=a->>'uid';
 IF old_uid IS NULL OR NOT coalesce((h.data->'ownerIds') ? old_uid,false)
 OR a->>'approvalStatus' IS DISTINCT FROM 'approved'
 OR a->'authMatched' IS DISTINCT FROM 'true'::jsonb
 OR NOT coalesce(a->'flags' IN ('[]'::jsonb,'["legacy_payment_review"]'::jsonb),false)
 OR (old_uid<>o.auth_uid AND coalesce((h.data->'ownerIds') ? o.auth_uid,false))
 OR NOT EXISTS(SELECT 1 FROM teyza_registration.legacy_migration_provider_bindings b
  WHERE b.source_sha256=h.source_sha256 AND b.historical_uid=old_uid
  AND b.provider_key_sha256=encode(sha256(convert_to(o.provider_id||':'||o.provider_subject,'UTF8')),'hex'))
 OR EXISTS(SELECT 1 FROM teyza_registration.legacy_migration_approval_audit k
  WHERE k.historical_uid=old_uid OR k.intake_id=p_intake)
 OR EXISTS(SELECT 1 FROM teyza_registration.pending_legacy_registration_audit k
  WHERE k.historical_uid=old_uid OR k.intake_id=p_intake)
 OR (SELECT count(*) FROM jsonb_array_elements(f.data->'subscriptions') x
  WHERE lower(btrim(x->>'email'))=lower(btrim(o.verified_email)))>1
 THEN RETURN NULL; END IF;
 SELECT att.business_name INTO business_name FROM teyza_registration.real_business_attestations att
 WHERE att.intake_id=p_intake AND att.expires_at>clock_timestamp();
 IF business_name IS NULL OR nullif(btrim(a->>'name'),'') IS NULL
 OR lower(regexp_replace(btrim(normalize(business_name,NFKC)),'[[:space:]]+',' ','g'))=
    lower(regexp_replace(btrim(normalize(a->>'name',NFKC)),'[[:space:]]+',' ','g'))
 THEN RETURN NULL; END IF;
 RETURN old_uid;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.legacy_migration_candidate(uuid) FROM PUBLIC;

-- Display only necessary business/finance metadata, not UIDs, provider
-- subjects, subscription codes, email addresses, tokens or payment details.
CREATE FUNCTION teyza_registration.legacy_migration_review_summary(p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE o teyza_registration.owner_intake%ROWTYPE;
 h teyza_registration.legacy_review_registry%ROWTYPE;
 f teyza_registration.finance_provider_snapshot%ROWTYPE;
 k teyza_registration.legacy_migration_approval_audit%ROWTYPE;
 v jsonb; a jsonb; s jsonb; kind text; place text;
BEGIN
 SELECT * INTO k FROM teyza_registration.legacy_migration_approval_audit WHERE intake_id=p_intake;
 IF FOUND THEN RETURN jsonb_build_object('state','reconciled','note',k.review_note,'reviewedAt',k.recorded_at); END IF;
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','unavailable'); END IF;
 SELECT place_id INTO place FROM teyza_registration.real_location_requests WHERE intake_id=p_intake;
 SELECT * INTO h FROM teyza_registration.legacy_review_registry WHERE singleton;
 SELECT * INTO f FROM teyza_registration.finance_provider_snapshot WHERE singleton;
 v:=teyza_registration.legacy_registration_verdict(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email,place);
 IF v->'complete' IS DISTINCT FROM 'true'::jsonb THEN kind:='unavailable';
 ELSIF v->'hasRegistration'='false'::jsonb AND v->'identityConflict'='false'::jsonb THEN RETURN jsonb_build_object('state','new');
 ELSIF teyza_registration.pending_legacy_registration_allowed(p_intake) THEN kind:='pending_continuation';
 ELSIF teyza_registration.legacy_migration_candidate(p_intake) IS NOT NULL THEN kind:='migration_ready';
 ELSE kind:='reconciliation_required'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('name',x->>'name','approvalStatus',x->>'approvalStatus','flags',x->'flags','disposition',x->>'disposition','sameUid',x->>'uid'=o.auth_uid)),'[]'::jsonb) INTO a
 FROM (SELECT value AS x FROM jsonb_array_elements(coalesce(h.data->'accounts','[]'::jsonb)) WHERE value->>'uid'=o.auth_uid OR lower(btrim(value->>'email'))=lower(btrim(o.verified_email)) LIMIT 10) q;
 SELECT coalesce(jsonb_agg(jsonb_build_object('plan',x->>'plan','status',x->>'status','amountCents',x->'amount','currency',x->>'currency','interval',x->>'interval','nextPaymentAt',x->>'nextPaymentAt')),'[]'::jsonb) INTO s
 FROM (SELECT value AS x FROM jsonb_array_elements(coalesce(f.data->'subscriptions','[]'::jsonb)) WHERE lower(btrim(value->>'email'))=lower(btrim(o.verified_email)) LIMIT 10) q;
 RETURN jsonb_build_object('state',kind,'identityConflict',v->'identityConflict',
 'historicalUidMatches',coalesce((h.data->'ownerIds') ? o.auth_uid,false),
 'historicalEmailMatches',coalesce((h.data->'emails') ? lower(btrim(o.verified_email)),false),
 'historicalProviderMatches',coalesce((h.data->'subjects') ? (o.provider_id||':'||o.provider_subject),false),
 'businesses',a,'subscriptions',s,
 'historicalProviderBindingVerified',EXISTS(SELECT 1 FROM teyza_registration.legacy_migration_provider_bindings b JOIN LATERAL jsonb_array_elements(coalesce(h.data->'accounts','[]'::jsonb)) x ON x->>'uid'=b.historical_uid WHERE b.source_sha256=h.source_sha256 AND lower(btrim(x->>'email'))=lower(btrim(o.verified_email)) AND b.provider_key_sha256=encode(sha256(convert_to(o.provider_id||':'||o.provider_subject,'UTF8')),'hex')));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.legacy_migration_review_summary(uuid) FROM PUBLIC;

-- This explicit Admin-only entrypoint invokes the existing complete review
-- transaction. A note is not authorization without the verified binding,
-- current independent evidence and all existing approval gates.
CREATE FUNCTION teyza_registration.public_final_admin_migration_review(p_token bytea,p_intake uuid,p_revision integer,p_checks jsonb,p_note text,p_snapshot text,p_claim_distance integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE staff uuid; context_result jsonb; old_uid text; source_hash text; result jsonb;
BEGIN
 staff:=teyza_registration.active_admin(p_token);
 IF staff IS NULL OR NOT teyza_registration.final_independent(p_intake,staff) THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 context_result:=teyza_registration.public_final_admin_context(p_token,p_intake,p_revision);
 IF context_result->>'status' IS DISTINCT FROM '200' OR context_result#>>'{result,snapshotHash}' IS DISTINCT FROM p_snapshot THEN RETURN jsonb_build_object('status',409); END IF;
 old_uid:=teyza_registration.legacy_migration_candidate(p_intake);
 IF old_uid IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT source_sha256 INTO source_hash FROM teyza_registration.legacy_review_registry WHERE singleton FOR SHARE;
 INSERT INTO teyza_registration.legacy_migration_review_intents(intake_id,historical_uid,source_sha256,reviewer_id,snapshot_hash,review_note,transaction_id)
 VALUES(p_intake,old_uid,source_hash,staff,p_snapshot,btrim(p_note),txid_current());
 result:=teyza_registration.public_final_admin_review(p_token,p_intake,p_revision,'approve',p_checks,btrim(p_note),true,p_snapshot,p_claim_distance);
 DELETE FROM teyza_registration.legacy_migration_review_intents WHERE intake_id=p_intake AND transaction_id=txid_current();
 IF result->>'status'='200' AND NOT EXISTS(SELECT 1 FROM teyza_registration.legacy_migration_approval_audit WHERE intake_id=p_intake) THEN
  RAISE EXCEPTION 'Migration audit missing' USING ERRCODE='23514';
 END IF;
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_final_admin_migration_review(bytea,uuid,integer,jsonb,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_final_admin_migration_review(bytea,uuid,integer,jsonb,text,text,integer) TO teyza_real_review;
-- Only the private review adapter may request this eligibility bit.
CREATE FUNCTION teyza_registration.legacy_migration_approval_ready(p_intake uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT teyza_registration.legacy_migration_candidate(p_intake) IS NOT NULL
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.legacy_migration_approval_ready(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.legacy_migration_approval_ready(uuid) TO teyza_real_review;

CREATE OR REPLACE FUNCTION teyza_registration.guard_final_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE migration teyza_registration.legacy_migration_review_intents%ROWTYPE;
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
  ELSIF EXISTS(SELECT 1 FROM teyza_registration.legacy_migration_review_intents i WHERE i.intake_id=NEW.intake_id AND i.transaction_id=txid_current()) THEN
   SELECT * INTO migration FROM teyza_registration.legacy_migration_review_intents WHERE intake_id=NEW.intake_id AND transaction_id=txid_current();
   IF migration.historical_uid IS DISTINCT FROM teyza_registration.legacy_migration_candidate(NEW.intake_id)
   OR migration.source_sha256 IS DISTINCT FROM (SELECT source_sha256 FROM teyza_registration.legacy_review_registry WHERE singleton)
   OR migration.reviewer_id IS DISTINCT FROM NEW.reviewer_id OR migration.snapshot_hash IS DISTINCT FROM NEW.snapshot_hash
   OR NEW.registration_id IS DISTINCT FROM NEW.intake_id::text OR NEW.reason IS DISTINCT FROM migration.review_note
   OR NOT EXISTS(SELECT 1 FROM teyza_registration.review_audit a WHERE a.registration_id=NEW.registration_id
    AND a.actor_id=NEW.reviewer_id AND a.decision='approve' AND a.reason=migration.review_note
    AND a.review_checks->'noDuplicateBusiness'='true'::jsonb AND a.review_checks->'ownerIdentity'='true'::jsonb)
   THEN RAISE EXCEPTION 'Independent migration review required' USING ERRCODE='23514'; END IF;
   INSERT INTO teyza_registration.legacy_migration_approval_audit(intake_id,historical_uid,source_sha256,reviewer_id,registration_id,snapshot_hash,review_note)
   VALUES(NEW.intake_id,migration.historical_uid,migration.source_sha256,NEW.reviewer_id,NEW.registration_id,migration.snapshot_hash,migration.review_note);
  ELSE
   PERFORM teyza_registration.assert_new_history(NEW.intake_id,teyza_registration.real_review_snapshot(NEW.intake_id)->>'placeId');
  END IF;
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.guard_final_history() FROM PUBLIC;

CREATE OR REPLACE FUNCTION teyza_registration.public_final_admin_queue(p_token bytea,p_offset integer)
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
 'mode',f.mode,'submittedAt',f.submitted_at,
 'historyReview',CASE WHEN f.state='pending_review' OR EXISTS(SELECT 1 FROM teyza_registration.legacy_migration_approval_audit k WHERE k.intake_id=f.intake_id) THEN teyza_registration.legacy_migration_review_summary(f.intake_id) ELSE NULL END,
 'evidenceState',coalesce((SELECT r.state FROM teyza_registration.real_review_requests r WHERE r.intake_id=f.intake_id),'unavailable'),
 'reason',CASE WHEN f.state IN ('needs_correction','rejected') THEN f.reason ELSE NULL END,
 'requestedTeyzaServices',CASE WHEN f.services IN ('["teyza:listing"]'::jsonb,
    '["teyza:listing","teyza:selling"]'::jsonb,
    '["teyza:listing","teyza:advertising"]'::jsonb,
    '["teyza:listing","teyza:selling","teyza:advertising"]'::jsonb) THEN f.services ELSE NULL END) item
 FROM teyza_registration.public_final_submissions f LEFT JOIN teyza_registration.real_business_attestations att ON att.intake_id=f.intake_id AND att.expires_at>clock_timestamp()
 LEFT JOIN teyza_registration.applications app ON app.registration_id=f.registration_id
 WHERE teyza_registration.final_independent(f.intake_id,staff) ORDER BY f.submitted_at DESC,f.intake_id LIMIT 50 OFFSET p_offset) v;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('items',items,'total',total,'offset',p_offset));
END $fn$;
