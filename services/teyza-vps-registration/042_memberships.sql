-- Apply atomically with psql -1. No existing card, voucher or subscription is enrolled.
SET LOCAL lock_timeout='5s';
SET LOCAL search_path=pg_catalog,teyza_registration,pg_temp;
CREATE TABLE teyza_registration.memberships (
 intake_id uuid PRIMARY KEY REFERENCES public_membership_intents ON DELETE CASCADE,
 tier text NOT NULL CHECK(tier IN ('listing','plus')),
 terms text NOT NULL CHECK(terms='za-membership-59-v1'),
 agreed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 approved_at timestamptz, cancelled_at timestamptz,
 cycle integer NOT NULL DEFAULT 0 CHECK(cycle>=0),
 zero_proof text UNIQUE, zero_consent_at timestamptz, zero_verified_at timestamptz,
 due_at timestamptz, authorization_box text, authorization_email text,
 CHECK((authorization_box IS NULL)=(authorization_email IS NULL))
);
CREATE TABLE teyza_registration.membership_attempts (
 reference text PRIMARY KEY DEFAULT 'TZM-'||replace(gen_random_uuid()::text,'-',''),
 intake_id uuid NOT NULL REFERENCES memberships ON DELETE RESTRICT,
 cycle integer NOT NULL, cents integer NOT NULL CHECK(cents IN (5900,9900)),
 state text NOT NULL CHECK(state IN ('queued','processing','checkout','paid','failed','review')),
 email text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 checked_at timestamptz, checkout_url text, transaction_id text UNIQUE, paid_at timestamptz,
 CHECK((state='paid')=(transaction_id IS NOT NULL AND paid_at IS NOT NULL))
);
CREATE UNIQUE INDEX membership_one_collection ON membership_attempts(intake_id,cycle) WHERE state<>'failed';
CREATE TABLE teyza_registration.membership_events (
 event_key text PRIMARY KEY, intake_id uuid NOT NULL REFERENCES memberships ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('approved','paid','failed','reminder','cancelled')),
 cents integer NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), delivered_at timestamptz
);
REVOKE ALL ON memberships,membership_attempts,membership_events FROM PUBLIC;
ALTER TABLE public_membership_intents DROP CONSTRAINT public_membership_intents_terms_version_check,
 ADD CONSTRAINT membership_terms_check CHECK(terms_version='enhanced-listing-card-verification-v1-20261203'
 OR (terms_version='za-membership-59-v1' AND mode='card'));
ALTER TABLE public_listing_entitlements DROP CONSTRAINT listing_entitlement_source_check,
 ADD CONSTRAINT listing_entitlement_source_check CHECK(
 (source='voucher' AND voucher_reference IS NOT NULL AND card_payment_id IS NULL) OR
 (source='card' AND voucher_reference IS NULL AND card_payment_id IS NOT NULL) OR
 (source='membership' AND voucher_reference IS NULL AND card_payment_id IS NULL));

-- Keep all evidence, address, history and reviewer checks from the installed functions.
-- Abort on drift instead of overwriting custom production definitions.
CREATE FUNCTION pg_temp.change_member_fn(sig regprocedure, anchor text, replacement text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE code text:=replace(pg_get_functiondef(sig),chr(13),'');
BEGIN
 IF array_length(string_to_array(code,anchor),1) IS DISTINCT FROM 2 THEN
  RAISE EXCEPTION 'Membership migration stopped at %: unmatched %',sig,anchor;
 END IF;
 EXECUTE replace(code,anchor,replacement);
END $$;
SELECT pg_temp.change_member_fn('public_membership_status(text,text,text,text)',
 'PERFORM teyza_registration.ensure_welcome_voucher(who,NULL);','-- Only previously issued welcome vouchers remain eligible.');
SELECT pg_temp.change_member_fn('final_current_membership(uuid,jsonb)',
 $a$IF p_context->>'reviewState'='pending_review' THEN RETURN false;$a$,
 $a$IF m.terms_version='za-membership-59-v1' THEN
  RETURN EXISTS(SELECT FROM teyza_registration.memberships WHERE intake_id=p_intake AND approved_at IS NULL);
 END IF;
 IF p_context->>'reviewState'='pending_review' THEN RETURN false;$a$);
SELECT pg_temp.change_member_fn('follow_submitted_evidence_review()',
 $a$m.mode IS DISTINCT FROM 'voucher'$a$,
 $a$(m.mode IS DISTINCT FROM 'voucher' AND m.terms_version<>'za-membership-59-v1')$a$);
SELECT pg_temp.change_member_fn('follow_submitted_evidence_review()',
 $a$OR m.voucher_place_id IS DISTINCT FROM snap->>'placeId'$a$,
 $a$OR (m.mode='voucher' AND m.voucher_place_id IS DISTINCT FROM snap->>'placeId')$a$);
SELECT pg_temp.change_member_fn('record_final_registration_decision()',
 $a$IF FOUND AND v.mode='voucher' AND NOT EXISTS$a$,
 $a$IF FOUND AND (v.mode='voucher' OR v.terms_version='za-membership-59-v1') AND NOT EXISTS$a$);
SELECT pg_temp.change_member_fn('public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',
 $a$ELSE
  SELECT * INTO card FROM teyza_registration.public_card_verifications$a$,
 $a$ELSIF m.terms_version<>'za-membership-59-v1' THEN
  SELECT * INTO card FROM teyza_registration.public_card_verifications$a$);
SELECT pg_temp.change_member_fn('public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',
 $a$ELSE
   record:=record||jsonb_build_object('card',$a$,
 $a$ELSIF m.terms_version='za-membership-59-v1' THEN
   record:=jsonb_set(record,'{plan}',(record->'plan')||jsonb_build_object(
    'listingMonthlyCents',5900,'firstPaymentCents',5900,'termsVersion',m.terms_version,
    'tier',CASE WHEN f.services ? 'teyza:selling' THEN 'plus' ELSE 'listing' END));
  ELSE
   record:=record||jsonb_build_object('card',$a$);
SELECT pg_temp.change_member_fn('enrol_approved_card_listing()',
 'SELECT * INTO p FROM teyza_registration.public_card_verifications',
 $a$IF EXISTS(SELECT FROM teyza_registration.memberships WHERE intake_id=NEW.intake_id) THEN RETURN NEW; END IF;
 SELECT * INTO p FROM teyza_registration.public_card_verifications$a$);
-- All new plans are selected via the verified public gateway. Quotes come from the server.
CREATE FUNCTION teyza_registration.membership_select(uid text,provider text,subject text,email text,plan text,version text,consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
DECLARE who uuid; g jsonb;
BEGIN
 IF consent IS DISTINCT FROM true OR version IS DISTINCT FROM 'za-membership-59-v1'
 OR plan IS NULL OR plan NOT IN ('listing','plus') THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=public_contact_owner(uid,provider,subject,email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 g:=public_membership_context(who);
 IF g IS NULL OR EXISTS(SELECT FROM public_final_submissions WHERE intake_id=who AND state NOT IN ('withdrawn','needs_correction'))
 OR EXISTS(SELECT FROM public_card_verifications WHERE intake_id=who)
 OR EXISTS(SELECT FROM public_membership_intents WHERE intake_id=who AND terms_version<>version)
 OR EXISTS(SELECT FROM welcome_listing_vouchers WHERE intake_id=who)
 THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO public_membership_intents(intake_id,review_revision,snapshot_hash,mode,expires_at,terms_version)
 VALUES(who,(g->>'revision')::int,g->>'hash','card',least((g->>'expiresAt')::timestamptz,clock_timestamp()+interval '6 days'),version)
 ON CONFLICT(intake_id) DO UPDATE SET review_revision=excluded.review_revision,snapshot_hash=excluded.snapshot_hash,
 selected_at=excluded.selected_at,expires_at=excluded.expires_at;
 INSERT INTO memberships(intake_id,tier,terms) VALUES(who,plan,version)
 ON CONFLICT(intake_id) DO UPDATE SET tier=excluded.tier,agreed_at=excluded.agreed_at,authorization_box=NULL,authorization_email=NULL;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('tier',plan,'registrationCents',0));
END $$;
REVOKE ALL ON FUNCTION membership_select(text,text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION membership_select(text,text,text,text,text,text,boolean) TO teyza_public_evidence;

-- The public evidence service only grants a short, single-use registration capability.
-- Keep card data and the Paystack access code out of the database and ordinary APIs.
CREATE TABLE teyza_registration.member_card_setups(
 intake_id uuid PRIMARY KEY REFERENCES memberships ON DELETE CASCADE,
 ticket_hash text UNIQUE, expires_at timestamptz NOT NULL, selected_at timestamptz NOT NULL,
 email text NOT NULL, tier text NOT NULL, consent_at timestamptz,
 access_hash text UNIQUE, setup_id uuid NOT NULL DEFAULT gen_random_uuid(),
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON member_card_setups FROM PUBLIC;
CREATE FUNCTION teyza_registration.member_card_ticket(uid text,provider text,subject text,email_address text,ticket_hash_value text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
DECLARE who uuid;
BEGIN
 IF ticket_hash_value IS NULL OR ticket_hash_value !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=public_contact_owner(uid,provider,subject,email_address);
 INSERT INTO member_card_setups(intake_id,ticket_hash,expires_at,selected_at,email,tier)
 SELECT m.intake_id,ticket_hash_value,least(clock_timestamp()+interval '10 minutes',p.expires_at),
  m.agreed_at,lower(btrim(i.verified_email)),m.tier
 FROM memberships m JOIN owner_intake i USING(intake_id) JOIN public_membership_intents p USING(intake_id)
 JOIN public_final_submissions f USING(intake_id)
 WHERE m.intake_id=who AND f.state='pending_review' AND m.approved_at IS NULL AND m.authorization_box IS NULL
 AND p.expires_at>clock_timestamp() AND m.terms=p.terms_version AND m.cancelled_at IS NULL
 ON CONFLICT(intake_id) DO UPDATE SET ticket_hash=excluded.ticket_hash,expires_at=excluded.expires_at,
 selected_at=excluded.selected_at,email=excluded.email,tier=excluded.tier,consent_at=NULL,access_hash=NULL,
 setup_id=excluded.setup_id,issued_at=excluded.issued_at
 WHERE member_card_setups.expires_at<=clock_timestamp() OR member_card_setups.consent_at IS NULL;
 RETURN FOUND;
END $$;
CREATE FUNCTION teyza_registration.member_card_start(ticket text,plan text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
DECLARE r member_card_setups%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 UPDATE member_card_setups s SET ticket_hash=NULL,consent_at=clock_timestamp()
 FROM memberships m JOIN public_final_submissions f USING(intake_id) JOIN owner_intake i USING(intake_id)
 WHERE s.ticket_hash=ticket AND s.intake_id=m.intake_id AND s.expires_at>clock_timestamp()
 AND s.tier=plan AND m.tier=plan AND m.agreed_at=s.selected_at AND m.authorization_box IS NULL
 AND f.state='pending_review' AND s.email=lower(btrim(i.verified_email)) AND s.consent_at IS NULL
 RETURNING s.* INTO r;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('email',r.email,'setup',r.setup_id);
END $$;
CREATE FUNCTION teyza_registration.member_card_access(id uuid,proof text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
BEGIN
 IF proof IS NULL OR proof !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
 UPDATE member_card_setups SET access_hash=proof WHERE setup_id=id AND consent_at IS NOT NULL AND access_hash IS NULL
 AND expires_at>clock_timestamp();
 RETURN FOUND;
END $$;
CREATE FUNCTION teyza_registration.member_card_binding(proof text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
 SELECT jsonb_build_object('intake',s.intake_id,'tier',s.tier,'email',s.email,'consentedAt',s.consent_at,
 'firstCents',5900,'renewalCents',CASE WHEN s.tier='plus' THEN 9900 ELSE 5900 END,
 'purpose','ADD_CARD','recurringConsent',true,'firstChargeOnApproval',true,'complete',m.zero_proof=proof)
 FROM member_card_setups s JOIN memberships m USING(intake_id)
 WHERE s.access_hash=proof AND s.consent_at IS NOT NULL AND s.selected_at=m.agreed_at
$$;
REVOKE ALL ON FUNCTION member_card_ticket(text,text,text,text,text),member_card_start(text,text),member_card_access(uuid,text),member_card_binding(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION member_card_ticket(text,text,text,text,text) TO teyza_public_evidence;
GRANT EXECUTE ON FUNCTION member_card_start(text,text),member_card_access(uuid,text),member_card_binding(text) TO teyza_registration_payment;

-- Reject final approval before any application, entitlement, or notification is created.
SELECT pg_temp.change_member_fn('public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)',
 $a$IF p_decision<>'approve' THEN$a$,
 $a$IF p_decision='approve' AND EXISTS(SELECT FROM teyza_registration.memberships mem
 JOIN teyza_registration.owner_intake own USING(intake_id)
 WHERE mem.intake_id=p_intake AND (mem.zero_proof IS NULL OR mem.authorization_box IS NULL OR
 mem.authorization_email IS DISTINCT FROM lower(btrim(own.verified_email)) OR mem.zero_verified_at IS NULL OR mem.cancelled_at IS NOT NULL))
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_decision<>'approve' THEN$a$);

-- Only the payment role may attach a reusable authorization while the application
-- is still awaiting approval. A signed callback is insufficient without the original
-- server-side ADD_CARD binding and separate authorization for collection on approval.
CREATE FUNCTION teyza_registration.member_bind_zero(who uuid,recipient text,plan text,consent_at timestamptz,verified_at timestamptz,proof text,box text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
BEGIN
 IF proof IS NULL OR proof !~ '^[a-f0-9]{64}$' OR box IS NULL OR length(box) NOT BETWEEN 44 AND 2048
 OR consent_at IS NULL OR verified_at IS NULL OR verified_at<consent_at OR verified_at>clock_timestamp()+interval '1 minute'
 THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 UPDATE memberships m SET authorization_box=box,authorization_email=recipient,zero_proof=proof,zero_consent_at=consent_at,zero_verified_at=verified_at
 FROM owner_intake i JOIN public_final_submissions f USING(intake_id) JOIN public_membership_intents p USING(intake_id)
 WHERE m.intake_id=who AND i.intake_id=who AND lower(btrim(i.verified_email))=recipient AND f.state='pending_review'
 AND m.tier=plan AND m.agreed_at<=consent_at AND p.terms_version=m.terms AND p.expires_at>clock_timestamp()
 AND m.approved_at IS NULL AND m.cycle=0 AND m.cancelled_at IS NULL AND m.zero_proof IS NULL
 AND EXISTS(SELECT FROM member_card_setups s WHERE s.intake_id=who AND s.email=recipient AND s.tier=plan
   AND s.selected_at=m.agreed_at AND s.access_hash=proof AND s.consent_at=$4 AND verified_at<=s.expires_at)
 AND NOT EXISTS(SELECT FROM memberships prior WHERE prior.zero_proof=proof);
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION member_bind_zero(uuid,text,text,timestamptz,timestamptz,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION member_bind_zero(uuid,text,text,timestamptz,timestamptz,text,text) TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.membership_decision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
DECLARE m memberships%ROWTYPE;
BEGIN
 SELECT * INTO m FROM memberships WHERE intake_id=NEW.intake_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF NEW.services IS DISTINCT FROM (CASE WHEN m.tier='plus' THEN '["teyza:listing","teyza:selling"]'::jsonb ELSE '["teyza:listing"]'::jsonb END)
 OR NEW.mode<>'card' THEN RAISE EXCEPTION 'Membership selection differs from consent'; END IF;
 IF NEW.state='approved' AND m.approved_at IS NULL THEN
  IF m.authorization_box IS NULL OR m.zero_proof IS NULL OR m.zero_verified_at IS NULL THEN
   RAISE EXCEPTION 'Verify the registration card first';
  END IF;
  UPDATE memberships SET approved_at=clock_timestamp(), due_at=clock_timestamp() WHERE intake_id=m.intake_id;
  INSERT INTO membership_events VALUES(m.intake_id||'-approved',m.intake_id,'approved',5900);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION membership_decision() FROM PUBLIC;
CREATE TRIGGER membership_decision AFTER INSERT OR UPDATE OF state ON public_final_submissions
FOR EACH ROW EXECUTE FUNCTION membership_decision();

CREATE FUNCTION teyza_registration.member_summary(who uuid, owner_view boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
 SELECT jsonb_build_object('tier',m.tier,'cycle',m.cycle,'renewalCents',CASE WHEN m.tier='plus' THEN 9900 ELSE 5900 END,
 'nextDue',CASE WHEN m.cancelled_at IS NULL AND m.cycle>0 THEN m.due_at END,
 'cancelled',m.cancelled_at IS NOT NULL,'cardOnFile',m.authorization_box IS NOT NULL,
 'paymentState',CASE WHEN m.approved_at IS NULL AND m.authorization_box IS NULL THEN 'card_required' WHEN m.approved_at IS NULL THEN 'not_due' WHEN m.cancelled_at IS NOT NULL THEN 'cancelled'
 WHEN a.cycle=m.cycle THEN a.state WHEN m.cycle>0 AND m.due_at>now() THEN 'paid' ELSE 'queued' END,
 'checkoutUrl',CASE WHEN owner_view AND a.state='checkout' AND m.cancelled_at IS NULL THEN a.checkout_url END,
 'receipts',coalesce((SELECT jsonb_agg(jsonb_build_object('amountCents',p.cents,'paidAt',p.paid_at,'reference',p.reference) ORDER BY p.cycle DESC)
 FROM membership_attempts p WHERE p.intake_id=who AND p.state='paid'),'[]'::jsonb))
 FROM memberships m LEFT JOIN LATERAL (SELECT * FROM membership_attempts WHERE intake_id=who ORDER BY created_at DESC LIMIT 1) a ON true
 WHERE m.intake_id=who
$$;
REVOKE ALL ON FUNCTION member_summary(uuid,boolean) FROM PUBLIC;
SELECT pg_temp.change_member_fn('final_owner_projection(uuid)',
 $a$'state',state,'revision',f.revision$a$,
 $a$'membership',teyza_registration.member_summary(p_intake,true),'state',state,'revision',f.revision$a$);
SELECT pg_temp.change_member_fn('public_final_admin_queue(bytea,integer)',
 $a$'mode',f.mode,'submittedAt',f.submitted_at$a$,
 $a$'mode',f.mode,'membership',teyza_registration.member_summary(f.intake_id,false),'submittedAt',f.submitted_at$a$);

-- Legacy commerce clients may not purchase a second selling subscription.
CREATE FUNCTION teyza_registration.member_duplicate_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
BEGIN
 IF NEW.service='sell' AND EXISTS(SELECT FROM memberships m JOIN public_final_submissions f USING(intake_id)
 WHERE f.registration_id=NEW.registration_id) THEN RAISE EXCEPTION 'Use membership management'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION member_duplicate_guard() FROM PUBLIC;
CREATE TRIGGER member_duplicate_guard BEFORE INSERT ON commerce_growth_payments FOR EACH ROW EXECUTE FUNCTION member_duplicate_guard();
SELECT pg_temp.change_member_fn('commerce_selling_active(text)',
 'AND EXISTS(',
 $a$AND CASE WHEN EXISTS(SELECT FROM teyza_registration.memberships m JOIN teyza_registration.public_final_submissions f USING(intake_id)
 JOIN teyza_registration.membership_attempts p USING(intake_id)
 WHERE f.registration_id=p_reg AND m.tier='plus' AND p.state='paid' AND p.cycle=m.cycle-1 AND m.due_at>statement_timestamp())
 THEN true ELSE false END OR teyza_registration.commerce_listing_active(p_reg) AND EXISTS($a$);

CREATE VIEW teyza_registration.member_eligible AS
 SELECT m.intake_id,f.registration_id,o.verified_email,o.auth_uid
 FROM memberships m JOIN public_final_submissions f USING(intake_id)
 JOIN applications a ON a.registration_id=f.registration_id
 JOIN owner_intake o ON o.intake_id=m.intake_id AND o.canonical_owner_id=a.owner_id
 JOIN teyza.accounts u ON u.id=a.owner_id
 WHERE f.state='approved' AND a.status='approved' AND u.status='active' AND m.approved_at IS NOT NULL
 AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text
 AND NOT EXISTS(SELECT FROM public_listing_entitlements e WHERE e.registration_id=a.registration_id AND (e.source<>'membership' OR e.revoked_at IS NOT NULL))
 AND combined_history_ready();

-- Claim one due payment. A committed dispatch is reconciled by reference, never repeated.
CREATE FUNCTION teyza_registration.member_claim() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
DECLARE m memberships%ROWTYPE; a membership_attempts%ROWTYPE; recipient text;
BEGIN
 SELECT x.* INTO m FROM memberships x JOIN member_eligible e USING(intake_id)
 WHERE x.cancelled_at IS NULL AND x.due_at<=clock_timestamp()
 AND (x.cycle>0 OR (x.zero_proof IS NOT NULL AND x.authorization_email=lower(btrim(e.verified_email)) AND x.authorization_box IS NOT NULL))
 AND NOT EXISTS(SELECT FROM membership_attempts p WHERE p.intake_id=x.intake_id AND p.cycle=x.cycle)
 ORDER BY x.due_at LIMIT 1 FOR UPDATE OF x SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT lower(btrim(verified_email)) INTO STRICT recipient FROM member_eligible WHERE intake_id=m.intake_id;
 INSERT INTO membership_attempts(intake_id,cycle,cents,state,email,checked_at)
 VALUES(m.intake_id,m.cycle,CASE WHEN m.cycle=0 OR m.tier='listing' THEN 5900 ELSE 9900 END,'processing',recipient,clock_timestamp())
 RETURNING * INTO a;
 RETURN to_jsonb(a)||jsonb_build_object('box',CASE WHEN m.authorization_email=recipient THEN m.authorization_box END);
END $$;
CREATE FUNCTION teyza_registration.member_paid(ref text,amount integer,recipient text,tid text,ts timestamptz,box text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
DECLARE a membership_attempts%ROWTYPE; m memberships%ROWTYPE; reg text; until_at timestamptz;
BEGIN
 SELECT * INTO a FROM membership_attempts WHERE reference=ref FOR UPDATE;
 IF NOT FOUND OR a.state NOT IN ('processing','checkout') OR amount IS DISTINCT FROM a.cents OR recipient IS DISTINCT FROM a.email
 OR tid IS NULL OR tid !~ '^[0-9]{1,20}$' OR ts IS NULL OR ts<a.created_at-interval '2 minutes' OR ts>now()+interval '2 minutes' THEN RETURN false; END IF;
 SELECT * INTO STRICT m FROM memberships WHERE intake_id=a.intake_id FOR UPDATE;
 SELECT registration_id INTO reg FROM member_eligible WHERE intake_id=m.intake_id AND lower(btrim(verified_email))=recipient;
 IF reg IS NULL OR m.cycle<>a.cycle OR ts<m.approved_at OR m.cancelled_at IS NOT NULL THEN
  UPDATE membership_attempts SET state='review',checkout_url=NULL WHERE reference=ref;
  RETURN false;
 END IF;
 until_at:=((ts AT TIME ZONE 'Africa/Johannesburg')+interval '1 month') AT TIME ZONE 'Africa/Johannesburg';
 INSERT INTO public_listing_entitlements(registration_id,source,starts_at,ends_at)
 VALUES(reg,'membership',ts,until_at) ON CONFLICT(registration_id) DO UPDATE SET starts_at=excluded.starts_at,ends_at=excluded.ends_at
 WHERE public_listing_entitlements.source='membership' AND public_listing_entitlements.revoked_at IS NULL AND public_listing_entitlements.ends_at<=ts;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conflicting listing period'; END IF;
 UPDATE membership_attempts SET state='paid',checkout_url=NULL,paid_at=ts,transaction_id=tid WHERE reference=ref;
 UPDATE memberships SET cycle=cycle+1,due_at=until_at,authorization_box=box,
 authorization_email=CASE WHEN box IS NOT NULL THEN recipient END WHERE intake_id=m.intake_id;
 INSERT INTO membership_events VALUES(ref||'-paid',m.intake_id,'paid',amount);
 RETURN true;
END $$;
CREATE FUNCTION teyza_registration.member_manage(uid text,provider text,subject text,email text,op text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
DECLARE who uuid; m memberships%ROWTYPE;
BEGIN
 SELECT intake_id INTO who FROM owner_intake WHERE auth_project='business-lift-3c19c' AND auth_uid=uid
 AND provider_id=provider AND provider_subject=subject AND lower(btrim(verified_email))=lower(btrim(email));
 SELECT * INTO m FROM memberships WHERE intake_id=who AND approved_at IS NOT NULL AND cancelled_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 IF op='cancel' THEN
  UPDATE memberships SET cancelled_at=clock_timestamp(),authorization_box=NULL,authorization_email=NULL WHERE intake_id=who;
  INSERT INTO membership_events VALUES(who||'-cancelled',who,'cancelled',0);
 ELSIF op='retry' THEN
  IF NOT EXISTS(SELECT FROM membership_attempts WHERE intake_id=who AND cycle=m.cycle AND state='failed')
  OR EXISTS(SELECT FROM membership_attempts WHERE intake_id=who AND cycle=m.cycle AND state<>'failed')
  THEN RETURN jsonb_build_object('status',409); END IF;
  UPDATE memberships SET authorization_box=NULL,authorization_email=NULL WHERE intake_id=who;
  INSERT INTO membership_attempts(intake_id,cycle,cents,state,email) VALUES(who,m.cycle,
   CASE WHEN m.cycle=0 OR m.tier='listing' THEN 5900 ELSE 9900 END,'queued',lower(btrim(email)));
 ELSE RETURN jsonb_build_object('status',400); END IF;
 RETURN public_final_status(uid,provider,subject,email);
END $$;
REVOKE ALL ON FUNCTION member_manage(text,text,text,text,text),member_claim(),member_paid(text,integer,text,text,timestamptz,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION member_manage(text,text,text,text,text) TO teyza_public_evidence;
GRANT EXECUTE ON FUNCTION member_claim(),member_paid(text,integer,text,text,timestamptz,text) TO teyza_registration_payment;
GRANT SELECT ON member_eligible,membership_events,membership_attempts TO teyza_registration_payment;
GRANT SELECT(intake_id,tier,due_at,cycle,cancelled_at) ON memberships TO teyza_registration_payment;
GRANT UPDATE(state,checkout_url,checked_at) ON membership_attempts TO teyza_registration_payment;
GRANT INSERT,UPDATE(delivered_at) ON membership_events TO teyza_registration_payment;
SELECT pg_temp.change_member_fn('card_begin(text,text,text,text,uuid,text,text,boolean,boolean,boolean)',
 $a$IF m.intake_id IS NULL OR m.mode<>'card'$a$,
 $a$IF m.intake_id IS NULL OR m.terms_version='za-membership-59-v1' OR m.mode<>'card'$a$);
SELECT pg_temp.change_member_fn('public_membership_choose(text,text,text,text,text,text,text,boolean)',
 'IF p_mode IS NULL OR p_mode NOT IN',
 $a$IF p_mode='card' THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_mode IS NULL OR p_mode NOT IN$a$);
GRANT EXECUTE ON FUNCTION combined_history_ready() TO teyza_registration_payment;
SELECT pg_temp.change_member_fn('public_membership_projection(uuid,jsonb)',
 $a$'welcomeReference',welcome_reference$a$,
 $a$'paidPlan',coalesce(m.terms_version='za-membership-59-v1',false),'welcomeReference',welcome_reference$a$);

-- Transactional email for the new memberships only. Keep earlier decisions and
-- all WhatsApp jobs outside this worker, including already-queued legacy rows.
CREATE ROLE teyza_member_mail NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB
 NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 1;
GRANT CONNECT ON DATABASE teyza_staff TO teyza_member_mail;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_member_mail;
CREATE FUNCTION teyza_registration.member_claim_mail(p_channel text,p_start timestamptz,p_attempt uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
DECLARE e record;
BEGIN
 IF p_channel IS DISTINCT FROM 'email' OR p_attempt IS NULL OR p_start IS NULL OR p_start>clock_timestamp()
 THEN RETURN jsonb_build_object('status','invalid'); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT o.intake_id,o.decision_revision,m.tier,i.verified_email AS recipient,
        coalesce(a.record#>>'{business,name}',o.payload->>'businessName') AS name
 INTO e FROM decision_notification_outbox o
 JOIN memberships m USING(intake_id) JOIN public_final_submissions f USING(intake_id)
 JOIN owner_intake i USING(intake_id) JOIN applications a ON a.registration_id=f.registration_id
 WHERE o.status='held' AND o.channel='email' AND o.created_at>=p_start
 AND o.decision='approved' AND f.revision=o.decision_revision AND f.state='approved'
 AND m.approved_at IS NOT NULL AND m.zero_proof IS NOT NULL AND a.status='approved'
 AND i.canonical_owner_id=a.owner_id AND EXISTS(SELECT FROM member_card_setups z
 WHERE z.intake_id=m.intake_id AND z.access_hash=m.zero_proof AND z.email=lower(btrim(i.verified_email)))
 ORDER BY o.created_at,o.intake_id LIMIT 1 FOR UPDATE OF o SKIP LOCKED;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','empty'); END IF;
 UPDATE decision_notification_outbox SET status='sending',attempt_token=p_attempt,attempted_at=clock_timestamp()
 WHERE intake_id=e.intake_id AND decision_revision=e.decision_revision AND channel='email';
 RETURN jsonb_build_object('status','claimed','channel','email','decision','approved',
  'attempt',p_attempt,'recipient',e.recipient,'businessName',e.name,'tier',e.tier);
END $$;
REVOKE ALL ON FUNCTION member_claim_mail(text,timestamptz,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION member_claim_mail(text,timestamptz,uuid),
 settle_registration_decision(uuid,text,text) TO teyza_member_mail;
