-- Build 125 staged schema + private submission function. Not a release.
-- The normal evidence, review and independent final approval remain required.
-- No grant to a runtime role. No account, entitlement, billing or payment change.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp;

-- Exact predecessor constraints from the live 19 December diagnostic.
DO $$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM (VALUES
 ('public_membership_intents','public_membership_intents_mode_check',$c$CHECK ((mode = ANY (ARRAY['voucher'::text, 'card'::text])))$c$),
 ('public_final_submissions','public_final_submissions_mode_check',$c$CHECK ((mode = ANY (ARRAY['voucher'::text, 'card'::text])))$c$),
 ('public_membership_intents','membership_terms_check',$c$CHECK (((terms_version = 'enhanced-listing-card-verification-v1-20261203'::text) OR ((terms_version = 'za-membership-59-v1'::text) AND (mode = 'card'::text))))$c$),
 ('public_membership_intents','membership_voucher_origin_check',$c$CHECK ((((mode = 'card'::text) AND (NOT welcome_voucher) AND (voucher_reference IS NULL) AND (voucher_place_id IS NULL) AND (voucher_consultant IS NULL)) OR ((mode = 'voucher'::text) AND (NOT welcome_voucher) AND (voucher_reference IS NOT NULL) AND (voucher_place_id IS NOT NULL) AND (voucher_consultant IS NOT NULL)) OR ((mode = 'voucher'::text) AND welcome_voucher AND (voucher_reference ~ '^TZ-WELCOME-[a-f0-9]{32}$'::text) AND (voucher_consultant IS NULL) AND (voucher_reference IS NOT NULL))))$c$)
 ) AS expected(tab,con,definition)
 LOOP
  IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
      WHERE conrelid=to_regclass('teyza_registration.'||r.tab) AND conname=r.con AND convalidated)
     IS DISTINCT FROM r.definition
  THEN RAISE EXCEPTION 'Unexpected live constraint: %',r.con; END IF;
 END LOOP;
END $$;
ALTER TABLE teyza_registration.public_membership_intents
 DROP CONSTRAINT public_membership_intents_mode_check,
 ADD CONSTRAINT public_membership_intents_mode_check CHECK(mode IN ('voucher','card','agent_free')),
 DROP CONSTRAINT membership_terms_check,
 ADD CONSTRAINT membership_terms_check CHECK(
  (mode IN ('voucher','card') AND (terms_version='enhanced-listing-card-verification-v1-20261203'
    OR (terms_version='za-membership-59-v1' AND mode='card')))
  OR (mode='agent_free' AND terms_version='agent-free-listing-v1')),
 DROP CONSTRAINT membership_voucher_origin_check,
 ADD CONSTRAINT membership_voucher_origin_check CHECK(
  (mode IN ('card','agent_free') AND NOT welcome_voucher AND voucher_reference IS NULL AND voucher_place_id IS NULL AND voucher_consultant IS NULL)
  OR (mode='voucher' AND NOT welcome_voucher AND voucher_reference IS NOT NULL AND voucher_place_id IS NOT NULL AND voucher_consultant IS NOT NULL)
  OR (mode='voucher' AND welcome_voucher AND voucher_reference~'^TZ-WELCOME-[a-f0-9]{32}$' AND voucher_consultant IS NULL AND voucher_reference IS NOT NULL));
ALTER TABLE teyza_registration.public_final_submissions
 DROP CONSTRAINT public_final_submissions_mode_check,
 ADD CONSTRAINT public_final_submissions_mode_check CHECK(mode IN ('voucher','card','agent_free'));

-- Before a free intent can be used it must be a new native case with no
-- billing artifacts. Check exact original case binding and genuine review.
CREATE FUNCTION teyza_agent_assist.native_free_review_ready(p_intake uuid,p_context jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
 SELECT coalesce(p_context->>'reviewState'='evidence_accepted',false)
 AND EXISTS(SELECT FROM teyza_registration.owner_intake o
 JOIN teyza_agent_assist.owner_bindings b ON b.intake_id=o.intake_id AND b.uid=o.auth_uid
 JOIN teyza_agent_assist.cases c ON c.id=b.case_id
 JOIN teyza_registration.real_review_requests r ON r.intake_id=o.intake_id
 WHERE o.intake_id=p_intake AND o.state='pending_identity_review' AND o.canonical_owner_id IS NULL
 AND teyza_agent_assist.native_bound_intake(o.intake_id,o.auth_uid)
 AND c.details->>'ownerPermission'='true' AND NOT (c.details ? 'tier')
 AND r.state='evidence_accepted' AND r.reviewer_id IS NOT NULL
 AND r.revision::text=p_context->>'revision' AND r.snapshot_hash=p_context->>'hash')
 AND NOT EXISTS(SELECT FROM teyza_registration.memberships WHERE intake_id=p_intake)
 AND NOT EXISTS(SELECT FROM teyza_registration.membership_attempts WHERE intake_id=p_intake)
 AND NOT EXISTS(SELECT FROM teyza_registration.public_card_verifications WHERE intake_id=p_intake)
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_free_review_ready(uuid,jsonb) FROM PUBLIC;

-- Preserve the existing social/current membership logic exactly: insert the
-- separate branch AFTER the original expiry/revision/snapshot gating.
DO $$
DECLARE sig regprocedure:='teyza_registration.final_current_membership(uuid,jsonb)'::regprocedure;
 prior text:=pg_get_functiondef(sig);
 anchor constant text:=$a$ IF m.mode='voucher' THEN$a$;
 patch constant text:=$a$ IF m.mode='agent_free' THEN
  RETURN m.terms_version='agent-free-listing-v1' AND teyza_agent_assist.native_free_review_ready(p_intake,p_context);
 END IF;
 IF m.mode='voucher' THEN$a$;
BEGIN
 IF array_length(string_to_array(prior,anchor),1) IS DISTINCT FROM 2
 OR strpos(prior,'m.expires_at<=clock_timestamp()')=0
 OR strpos(prior,'m.snapshot_hash IS DISTINCT FROM p_context')=0
 OR strpos(prior,'m.review_revision::text IS DISTINCT FROM p_context')=0
 OR strpos(prior,'za-membership-59-v1')=0
 OR strpos(prior,'card_approval_ready')=0
 OR strpos(prior,'agent_free')>0 THEN RAISE EXCEPTION 'Unexpected final membership gate'; END IF;
 -- The legacy gate is SECURITY INVOKER. Do not alter its owner/security
 -- or add grants. The native helper remains private; review role grants
 -- must be explicitly integrated with the final review migration later.
 EXECUTE replace(prior,anchor,patch);
END $$;

-- Explicit owner submission from a password-backed native session.
-- The existing genuine-evidence snapshot is authoritative. If it is absent
-- (e.g. the current restricted photo-only pilot) this returns 409, no writes.
CREATE FUNCTION teyza_agent_assist.native_free_final_submit(p_session_hash text,p_review integer,p_terms text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
DECLARE s jsonb; who uuid; g jsonb; m teyza_registration.public_membership_intents%ROWTYPE;
 f teyza_registration.public_final_submissions%ROWTYPE; deadline timestamptz;
BEGIN
 IF p_session_hash IS NULL OR p_session_hash!~'^[a-f0-9]{64}$' OR p_review IS NULL OR p_review<1
 OR p_terms IS DISTINCT FROM 'agent-free-listing-v1' OR p_confirm IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 s:=teyza_agent_assist.native_owner_session_find(p_session_hash);
 IF s->>'kind' IS DISTINCT FROM 'owner' OR s->>'credentialVersion' IS NULL OR s->>'proofId' IS NOT NULL
 THEN RETURN jsonb_build_object('status',401); END IF;
 SELECT b.intake_id INTO who FROM teyza_agent_assist.owner_bindings b
 WHERE b.uid=s->>'uid' AND teyza_agent_assist.native_bound_intake(b.intake_id,b.uid);
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 g:=teyza_registration.public_membership_context(who);
 IF g IS NULL OR g->>'revision' IS DISTINCT FROM p_review::text OR NOT teyza_agent_assist.native_free_review_ready(who,g)
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF g->>'expiresAt' IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 deadline:=least((g->>'expiresAt')::timestamptz,clock_timestamp()+interval '7 days');
 IF deadline IS NULL OR deadline<=clock_timestamp() THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO m FROM teyza_registration.public_membership_intents WHERE intake_id=who FOR UPDATE;
 IF FOUND AND m.mode IS DISTINCT FROM 'agent_free' THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO f FROM teyza_registration.public_final_submissions WHERE intake_id=who FOR UPDATE;
 IF FOUND THEN
  IF f.mode IS DISTINCT FROM 'agent_free' THEN RETURN jsonb_build_object('status',409); END IF;
  IF f.state='pending_review' AND f.review_revision=p_review AND f.snapshot_hash=g->>'hash'
   AND teyza_registration.final_current_membership(who,g)
  THEN RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'state','pending_review','listingMonthlyCents',0,'businessApproved',false)); END IF;
  IF f.state NOT IN ('needs_correction','withdrawn') THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 INSERT INTO teyza_registration.public_membership_intents(intake_id,review_revision,snapshot_hash,mode,welcome_voucher,selected_at,expires_at,terms_version)
 VALUES(who,p_review,g->>'hash','agent_free',false,clock_timestamp(),deadline,'agent-free-listing-v1')
 ON CONFLICT(intake_id) DO UPDATE SET review_revision=EXCLUDED.review_revision,snapshot_hash=EXCLUDED.snapshot_hash,
 selected_at=EXCLUDED.selected_at,expires_at=EXCLUDED.expires_at;
 INSERT INTO teyza_registration.public_final_submissions(intake_id,revision,review_revision,snapshot_hash,mode,services,terms_version,state)
 VALUES(who,1,p_review,g->>'hash','agent_free','["teyza:listing"]'::jsonb,'public-final-v1','pending_review')
 ON CONFLICT(intake_id) DO UPDATE SET revision=public_final_submissions.revision+1,review_revision=EXCLUDED.review_revision,
 snapshot_hash=EXCLUDED.snapshot_hash,services=EXCLUDED.services,submitted_at=clock_timestamp(),state='pending_review',reviewer_id=NULL,reason=NULL;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'state','pending_review','listingMonthlyCents',0,'businessApproved',false));
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_free_final_submit(text,integer,text,boolean) FROM PUBLIC;
COMMIT;
