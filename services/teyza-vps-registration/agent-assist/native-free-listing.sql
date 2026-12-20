-- Candidate ONLY: independent, non-billable listing entitlement after an
-- already committed/transactionally established native final approval.
-- Does not approve a business, create a final submission, grant runtime
-- access, select a paid plan, or contact a payment provider.
-- Before deploying: integrate agent_free final submission/review and audit
-- every live entitlement consumer for the non-expiring agent_free source.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp;

-- Retain the exact prior source check rather than reinterpret historical
-- voucher, card or membership records. Refuse unexpected constraints.
DO $$
DECLARE prior text;
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO prior FROM pg_constraint
 WHERE conrelid='teyza_registration.public_listing_entitlements'::regclass
 AND conname='listing_entitlement_source_check' AND contype='c' AND convalidated;
 IF prior IS NULL OR strpos(prior,'''voucher''')=0 OR strpos(prior,'''card''')=0
 OR strpos(prior,'''membership''')=0 OR strpos(prior,'voucher_reference')=0
 OR strpos(prior,'card_payment_id')=0 OR strpos(prior,'''agent_free''')>0
 THEN RAISE EXCEPTION 'Unexpected existing listing entitlement constraint'; END IF;
 EXECUTE 'ALTER TABLE teyza_registration.public_listing_entitlements DROP CONSTRAINT listing_entitlement_source_check, ADD CONSTRAINT listing_entitlement_source_check CHECK (('||prior||') OR (source=''agent_free'' AND voucher_reference IS NULL AND card_payment_id IS NULL AND ends_at=''infinity''::timestamptz))';
END $$;

CREATE FUNCTION teyza_agent_assist.native_issue_free_listing(p_intake uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
DECLARE reg text; e teyza_registration.public_listing_entitlements%ROWTYPE;
BEGIN
 IF p_intake IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 -- Only the independent final approval path can call this function, and it
 -- must have set its dedicated free mode AND the canonical approval record.
 -- Never use an existing voucher, R0 card proof or a social identity.
 SELECT a.registration_id INTO reg
 FROM teyza_registration.public_final_submissions f
 JOIN teyza_registration.applications a ON a.registration_id=f.registration_id
 JOIN teyza_registration.owner_intake o ON o.intake_id=f.intake_id AND o.canonical_owner_id=a.owner_id
 JOIN teyza.accounts u ON u.id=a.owner_id
 JOIN teyza_agent_assist.owner_bindings b ON b.intake_id=o.intake_id AND b.uid=o.auth_uid
 JOIN teyza_agent_assist.cases c ON c.id=b.case_id
 WHERE o.intake_id=p_intake AND o.auth_project='teyza-vps-native-v1'
 AND o.provider_id='teyza.phone' AND o.provider_subject=o.auth_uid AND o.verified_email IS NULL
 AND o.state='ready_to_register' AND u.status='active' AND NOT u.email_verified AND u.email IS NULL
 AND teyza_agent_assist.native_bound_intake(p_intake,o.auth_uid)
 AND teyza_agent_assist.native_owner_enabled(o.auth_uid)
 AND c.details->>'ownerPermission'='true'
 AND f.mode='agent_free' AND f.state='approved' AND a.status='approved'
 AND f.reviewer_id IS NOT NULL AND f.reviewer_id<>a.owner_id
 AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text
 FOR UPDATE OF f,a,o;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Refuse mixed paid registrations; never silently convert or cancel one.
 IF EXISTS(SELECT FROM teyza_registration.memberships WHERE intake_id=p_intake)
 OR EXISTS(SELECT FROM teyza_registration.membership_attempts WHERE intake_id=p_intake)
 OR EXISTS(SELECT FROM teyza_registration.public_listing_billing WHERE registration_id=reg)
 OR EXISTS(SELECT FROM teyza_registration.public_card_verifications WHERE intake_id=p_intake)
 THEN RETURN false; END IF;
 SELECT * INTO e FROM teyza_registration.public_listing_entitlements WHERE registration_id=reg FOR UPDATE;
 IF FOUND THEN
  RETURN e.source='agent_free' AND e.voucher_reference IS NULL AND e.card_payment_id IS NULL
   AND e.revoked_at IS NULL AND e.ends_at='infinity'::timestamptz AND e.starts_at<=clock_timestamp();
 END IF;
 INSERT INTO teyza_registration.public_listing_entitlements(registration_id,source,starts_at,ends_at)
 VALUES(reg,'agent_free',clock_timestamp(),'infinity'::timestamptz);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_issue_free_listing(uuid) FROM PUBLIC;
-- No GRANT here. A future reviewed final approval function may call this
-- inside its atomic transaction; failure must abort the full approval.
COMMIT;
