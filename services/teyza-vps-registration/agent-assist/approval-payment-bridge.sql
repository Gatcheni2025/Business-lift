-- Candidate integration with the installed R0-first registration and payment
-- system; exact anchor checks deliberately stop if the production SQL differs.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza,pg_temp;
CREATE TABLE teyza_agent_assist.activation_consents(
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.memberships(intake_id),
 owner_uid text NOT NULL REFERENCES teyza_agent_assist.owner_bindings(uid),
 billing_email text NOT NULL CHECK(billing_email=lower(btrim(billing_email)) AND length(billing_email)<=254 AND billing_email~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
 cents integer NOT NULL CHECK(cents IN(5900,9900)),
 terms_version text NOT NULL CHECK(terms_version='agent-activation-v1'),
 consent_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON teyza_agent_assist.activation_consents FROM PUBLIC;
CREATE FUNCTION teyza_agent_assist.is_agent_membership(p_intake uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
 SELECT EXISTS(SELECT FROM teyza_agent_assist.owner_bindings b JOIN teyza_agent_assist.cases c ON c.id=b.case_id
 JOIN teyza_registration.memberships m ON m.intake_id=b.intake_id
 WHERE b.intake_id=p_intake AND teyza_agent_assist.bound_intake(p_intake,b.uid)
 AND c.details->>'tier'=m.tier)
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.is_agent_membership(uuid) FROM PUBLIC;
-- Activation is an authenticated OWNER action, never an Admin action.
-- Billing email is a payment receipt destination, not login identity.
CREATE FUNCTION teyza_agent_assist.request_activation(p_uid text,p_email text,p_cents integer,p_terms text,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
DECLARE who uuid; m teyza_registration.memberships%ROWTYPE; bill text; expected integer; c teyza_agent_assist.activation_consents%ROWTYPE;
BEGIN
 bill:=lower(btrim(p_email));
 IF p_consent IS DISTINCT FROM true OR p_terms IS DISTINCT FROM 'agent-activation-v1'
 OR bill IS NULL OR length(bill)>254 OR bill !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT b.intake_id INTO who FROM teyza_agent_assist.owner_bindings b
 WHERE b.uid=p_uid AND teyza_agent_assist.bound_intake(b.intake_id,p_uid);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO m FROM teyza_registration.memberships WHERE intake_id=who FOR UPDATE;
 IF NOT FOUND OR m.approved_at IS NULL OR m.cancelled_at IS NOT NULL OR m.cycle<>0
 OR NOT teyza_agent_assist.is_agent_membership(who)
 OR NOT EXISTS(SELECT FROM teyza_registration.public_final_submissions f
 JOIN teyza_registration.applications a ON a.registration_id=f.registration_id
 JOIN teyza_registration.owner_intake o ON o.intake_id=f.intake_id AND o.canonical_owner_id=a.owner_id
 JOIN teyza.accounts u ON u.id=a.owner_id
 WHERE f.intake_id=who AND f.state='approved' AND a.status='approved' AND u.status='active')
 OR NOT teyza_registration.combined_history_ready()
 THEN RETURN jsonb_build_object('status',409); END IF;
 expected:=CASE WHEN m.tier='plus' THEN 9900 ELSE 5900 END;
 IF p_cents IS DISTINCT FROM expected THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO c FROM teyza_agent_assist.activation_consents WHERE intake_id=who;
 IF FOUND THEN
  IF c.owner_uid IS DISTINCT FROM p_uid OR c.billing_email IS DISTINCT FROM bill OR c.cents<>expected
  THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'state','payment_pending','cents',expected));
 END IF;
 IF m.authorization_box IS NOT NULL OR m.zero_verified_at IS NOT NULL
 OR EXISTS(SELECT FROM teyza_registration.membership_attempts a WHERE a.intake_id=who)
 THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_agent_assist.activation_consents(intake_id,owner_uid,billing_email,cents,terms_version)
 VALUES(who,p_uid,bill,expected,p_terms);
 UPDATE teyza_registration.memberships SET due_at=clock_timestamp() WHERE intake_id=who;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'state','payment_pending','cents',expected));
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.request_activation(text,text,integer,text,boolean) FROM PUBLIC;
-- The approved phone-only owner is not allowed to pay or become active until
-- the new explicit activation consent exists. Current social members keep
-- their existing member_eligible and R0 constraints unchanged by CASE.
CREATE FUNCTION pg_temp.agent_patch(sig regprocedure,anchor text,replacement text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE code text:=replace(pg_get_functiondef(sig),chr(13),'');
BEGIN
 IF array_length(string_to_array(code,anchor),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected live approval/payment function %',sig; END IF;
 EXECUTE replace(code,anchor,replacement);
END $$;
-- Keep the owner-selected tier aligned with the original case.
SELECT pg_temp.agent_patch('teyza_registration.membership_select(text,text,text,text,text,text,boolean)',
 'g:=public_membership_context(who);',
 $a$IF provider='teyza.phone' AND NOT EXISTS(SELECT FROM teyza_agent_assist.owner_bindings b
 JOIN teyza_agent_assist.cases c ON c.id=b.case_id
 WHERE b.intake_id=who AND b.uid=$1 AND c.details->>'tier'=plan)
 THEN RETURN jsonb_build_object('status',409); END IF;
 g:=public_membership_context(who);$a$);
-- The existing final evidence requirements still apply. This makes the
-- registration-card gate conditional ONLY for a verified agent membership.
SELECT pg_temp.agent_patch('teyza_registration.member_registration_ready(uuid)',
 'SELECT NOT EXISTS(SELECT FROM memberships m WHERE m.intake_id=who)',
 'SELECT teyza_agent_assist.is_agent_membership(who) OR NOT EXISTS(SELECT FROM memberships m WHERE m.intake_id=who)');
SELECT pg_temp.agent_patch('teyza_registration.membership_decision()',
 'IF m.authorization_box IS NULL OR m.zero_proof IS NULL OR m.zero_verified_at IS NULL THEN',
 'IF NOT teyza_agent_assist.is_agent_membership(m.intake_id) AND (m.authorization_box IS NULL OR m.zero_proof IS NULL OR m.zero_verified_at IS NULL) THEN');
SELECT pg_temp.agent_patch('teyza_registration.membership_decision()',
 'due_at=clock_timestamp() WHERE intake_id=m.intake_id',
 'due_at=CASE WHEN teyza_agent_assist.is_agent_membership(m.intake_id) THEN NULL ELSE clock_timestamp() END WHERE intake_id=m.intake_id');
SELECT pg_temp.agent_patch('teyza_registration.membership_decision()',
 '''approved'',5900)',
 '''approved'',CASE WHEN teyza_agent_assist.is_agent_membership(m.intake_id) AND m.tier=''plus'' THEN 9900 ELSE 5900 END)');
SELECT pg_temp.agent_patch('teyza_registration.public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',
 'WHERE mem.intake_id=p_intake AND (mem.zero_proof IS NULL',
 'WHERE mem.intake_id=p_intake AND NOT teyza_agent_assist.is_agent_membership(p_intake) AND (mem.zero_proof IS NULL');
-- Reject phone intake outside this path, including direct card setup/retry.
-- Reuse the authoritative existing eligibility view, preserving all conditions
-- and columns; the extra column is appended for the existing payment worker.
DO $$
DECLARE code text:=pg_get_viewdef('teyza_registration.member_eligible'::regclass,true);
BEGIN
 IF array_length(string_to_array(code,'o.verified_email'),1) IS DISTINCT FROM 2
 OR array_length(string_to_array(code,'o.auth_uid'),1) IS DISTINCT FROM 2
 OR array_length(string_to_array(code,'WHERE'),1) IS NULL
 THEN RAISE EXCEPTION 'Unexpected member eligibility view'; END IF;
 -- Rewrite the UID projection FIRST. The billing-email subquery itself
 -- references o.auth_uid, and must not be rewritten as a SELECT column.
 code:=replace(code,'o.auth_uid','o.auth_uid, CASE WHEN o.provider_id=''teyza.phone'' THEN ''agent_approval_first''::text ELSE ''direct_r0_first''::text END AS collection_mode');
 code:=replace(code,'o.verified_email','CASE WHEN o.provider_id=''teyza.phone'' THEN (SELECT x.billing_email FROM teyza_agent_assist.activation_consents x WHERE x.intake_id=m.intake_id AND x.owner_uid=o.auth_uid) ELSE o.verified_email END AS verified_email');
 -- Append a predicate around the entire old view without editing its conditions.
 code:=regexp_replace(code,';\s*$','');
 EXECUTE 'CREATE OR REPLACE VIEW teyza_registration.member_eligible AS SELECT v.* FROM ('||code||') v WHERE v.collection_mode=''direct_r0_first'' OR (v.verified_email IS NOT NULL AND teyza_agent_assist.is_agent_membership(v.intake_id))';
END $$;
SELECT pg_temp.agent_patch('teyza_registration.member_claim()',
 'AND (x.cycle>0 OR (x.zero_proof IS NOT NULL',
 'AND (e.collection_mode=''agent_approval_first'' OR x.cycle>0 OR (x.zero_proof IS NOT NULL');
SELECT pg_temp.agent_patch('teyza_registration.member_claim()',
 'CASE WHEN m.cycle=0 OR m.tier=''listing'' THEN 5900 ELSE 9900 END',
 'CASE WHEN m.tier=''listing'' OR (m.cycle=0 AND NOT teyza_agent_assist.is_agent_membership(m.intake_id)) THEN 5900 ELSE 9900 END');
SELECT pg_temp.agent_patch('teyza_registration.member_claim()',
 'RETURN to_jsonb(a)||jsonb_build_object(''box'',',
 'RETURN to_jsonb(a)||jsonb_build_object(''collection_mode'',CASE WHEN teyza_agent_assist.is_agent_membership(m.intake_id) THEN ''agent_approval_first'' ELSE ''direct_r0_first'' END,''box'',');
SELECT pg_temp.agent_patch('teyza_registration.member_summary(uuid,boolean)',
 '''tier'',m.tier,',
 '''tier'',m.tier,''collectionMode'',CASE WHEN teyza_agent_assist.is_agent_membership(m.intake_id) THEN ''agent_approval_first'' ELSE ''direct_r0_first'' END,');
SELECT pg_temp.agent_patch('teyza_registration.member_summary(uuid,boolean)',
 'WHEN a.cycle=m.cycle THEN a.state',
 'WHEN m.approved_at IS NOT NULL AND teyza_agent_assist.is_agent_membership(m.intake_id) AND NOT EXISTS(SELECT FROM teyza_agent_assist.activation_consents x WHERE x.intake_id=m.intake_id) THEN ''activation_required'' WHEN a.cycle=m.cycle THEN a.state');
-- Existing preserve-checkout deployment already exposes the original unpaid checkout to its owner only.
SELECT pg_temp.agent_patch('teyza_registration.member_summary(uuid,boolean)',
 'jsonb_build_object(''amountCents'',p.cents,',
 'jsonb_build_object(''cycle'',p.cycle,''amountCents'',p.cents,');
-- No member_paid modifications: reconciliation still validates the exact
-- attempt amount, email, reference, time and current approved account.
COMMIT;
