-- 020: durable R10 verification and refund ledger. No live enrollment or
-- recurring charging grant. Payment records survive evidence expiry/withdrawal
-- so a paid verification must still be refunded even if registration stops.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR to_regclass('teyza_registration.public_membership_intents') IS NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_registration_payment')
 THEN RAISE EXCEPTION 'Expected locked VPS membership integration'; END IF;
END $guard$;
CREATE ROLE teyza_registration_payment NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
ALTER ROLE teyza_registration_payment SET statement_timeout='8s';
GRANT CONNECT ON DATABASE teyza_staff TO teyza_registration_payment;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_registration_payment;
CREATE TABLE teyza_registration.public_card_verifications (
 payment_id uuid PRIMARY KEY,
 intake_id uuid NOT NULL REFERENCES teyza_registration.public_contact_admissions(intake_id) ON DELETE RESTRICT,
 snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
 review_revision integer NOT NULL CHECK(review_revision>0),
 environment text NOT NULL CHECK(environment IN ('test','live')),
 reference text NOT NULL UNIQUE CHECK(reference ~ '^TZV-[a-f0-9]{32}$'),
 refund_reference text NOT NULL UNIQUE CHECK(refund_reference ~ '^TZR-[a-f0-9]{32}$'),
 owner_email text NOT NULL CHECK(length(owner_email) BETWEEN 3 AND 254),
 terms_version text NOT NULL CHECK(terms_version='enhanced-listing-card-verification-v1-20261203'),
 consent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL CHECK(state IN ('initializing','checkout','refund_required','refunded')),
 checkout_url text CHECK(checkout_url ~ '^https://checkout[.]paystack[.]com/[A-Za-z0-9_-]+$' AND length(checkout_url)<=300),
 provider_transaction_id text UNIQUE CHECK(provider_transaction_id ~ '^[0-9]{1,20}$'),
 paid_at timestamptz,
 verified_at timestamptz,
 refund_dispatched_at timestamptz,
 refund_processed_at timestamptz,
 -- Encrypted reusable authorization only, never PAN/CVV/card expiry.
 -- An ineligible or non-reusable authorization must still be refunded.
 authorization_sealed bytea CHECK(octet_length(authorization_sealed) BETWEEN 30 AND 4096),
 key_version integer CHECK(key_version>=1),
 eligible boolean NOT NULL DEFAULT false,
 last_checked_at timestamptz,
 UNIQUE(intake_id,environment),
 CHECK((authorization_sealed IS NOT NULL)=(key_version IS NOT NULL)),
 CHECK(eligible=(authorization_sealed IS NOT NULL)),
 CHECK((state IN ('refund_required','refunded'))=(provider_transaction_id IS NOT NULL AND paid_at IS NOT NULL AND verified_at IS NOT NULL)),
 CHECK((state='refunded')=(refund_processed_at IS NOT NULL)),
 CHECK(refund_processed_at IS NULL OR refund_dispatched_at IS NOT NULL)
);
REVOKE ALL ON TABLE teyza_registration.public_card_verifications FROM PUBLIC;
CREATE INDEX public_card_reconcile ON teyza_registration.public_card_verifications(environment,state,last_checked_at);

CREATE FUNCTION teyza_registration.card_internal_projection(p teyza_registration.public_card_verifications)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT jsonb_build_object('paymentId',p.payment_id,'reference',p.reference,'refundReference',p.refund_reference,
  'email',p.owner_email,'environment',p.environment,'consentAt',floor(extract(epoch FROM p.consent_at)*1000)::bigint,
  'state',p.state,'checkoutUrl',p.checkout_url,'transactionId',p.provider_transaction_id,'eligible',p.eligible,
  'refundDispatched',p.refund_dispatched_at IS NOT NULL)
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.card_internal_projection(teyza_registration.public_card_verifications) FROM PUBLIC;

CREATE FUNCTION teyza_registration.card_begin(p_uid text,p_provider text,p_subject text,p_email text,p_id uuid,p_environment text,p_terms text,p_refund boolean,p_recurring boolean,p_cancel boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; g jsonb; m teyza_registration.public_membership_intents%ROWTYPE; p teyza_registration.public_card_verifications%ROWTYPE;
BEGIN
 IF p_id IS NULL OR p_environment IS NULL OR p_environment NOT IN ('live','test')
 OR p_terms IS DISTINCT FROM 'enhanced-listing-card-verification-v1-20261203'
 OR p_refund IS DISTINCT FROM true OR p_recurring IS DISTINCT FROM true OR p_cancel IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 g:=teyza_registration.public_membership_context(who);
 IF g IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO m FROM teyza_registration.public_membership_intents WHERE intake_id=who;
 IF m.intake_id IS NULL OR m.mode<>'card' OR m.review_revision::text IS DISTINCT FROM g->>'revision'
 OR m.snapshot_hash IS DISTINCT FROM g->>'hash' OR m.expires_at<=clock_timestamp()
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO p FROM teyza_registration.public_card_verifications WHERE intake_id=who AND environment=p_environment FOR UPDATE;
 IF FOUND THEN
  IF p.snapshot_hash IS DISTINCT FROM m.snapshot_hash OR p.review_revision<>m.review_revision
   OR lower(btrim(p.owner_email))<>lower(btrim(p_email)) THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'dispatch',false,'result',teyza_registration.card_internal_projection(p));
 END IF;
 INSERT INTO teyza_registration.public_card_verifications(payment_id,intake_id,snapshot_hash,review_revision,environment,reference,refund_reference,owner_email,terms_version,state)
 VALUES(p_id,who,m.snapshot_hash,m.review_revision,p_environment,'TZV-'||replace(p_id::text,'-',''),'TZR-'||replace(p_id::text,'-',''),p_email,p_terms,'initializing') RETURNING * INTO p;
 RETURN jsonb_build_object('status',200,'dispatch',true,'result',teyza_registration.card_internal_projection(p));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.card_begin(text,text,text,text,uuid,text,text,boolean,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.card_begin(text,text,text,text,uuid,text,text,boolean,boolean,boolean) TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.card_owner_lookup(p_uid text,p_provider text,p_subject text,p_email text,p_environment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; p teyza_registration.public_card_verifications%ROWTYPE;
BEGIN
 -- Lookup remains possible after expiry/withdrawal and after canonical owner release.
 SELECT o.intake_id INTO who FROM teyza_registration.owner_intake o JOIN teyza_registration.public_contact_admissions a USING(intake_id)
 WHERE o.auth_project='business-lift-3c19c' AND o.auth_uid=p_uid AND o.provider_id=p_provider AND o.provider_subject=p_subject
 AND lower(btrim(o.verified_email))=lower(btrim(p_email));
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO p FROM teyza_registration.public_card_verifications WHERE intake_id=who AND environment=p_environment;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.card_internal_projection(p));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.card_owner_lookup(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.card_owner_lookup(text,text,text,text,text) TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.card_save_checkout(p_id uuid,p_ref text,p_url text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF p_url IS NULL OR p_url !~ '^https://checkout[.]paystack[.]com/[A-Za-z0-9_-]+$' OR length(p_url)>300 THEN RETURN false; END IF;
 UPDATE teyza_registration.public_card_verifications SET state='checkout',checkout_url=p_url
 WHERE payment_id=p_id AND reference=p_ref AND state='initializing';
 RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.card_save_checkout(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.card_save_checkout(uuid,text,text) TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.card_reconcile_candidates(p_environment text)
RETURNS SETOF jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE p teyza_registration.public_card_verifications%ROWTYPE;
BEGIN
 IF p_environment IS NULL OR p_environment NOT IN ('test','live') THEN RETURN; END IF;
 FOR p IN SELECT * FROM teyza_registration.public_card_verifications
 WHERE environment=p_environment AND state<>'refunded' AND (last_checked_at IS NULL OR last_checked_at<clock_timestamp()-interval '1 minute')
 ORDER BY (state='refund_required') DESC,last_checked_at NULLS FIRST,consent_at LIMIT 10 FOR UPDATE SKIP LOCKED LOOP
  UPDATE teyza_registration.public_card_verifications SET last_checked_at=clock_timestamp() WHERE payment_id=p.payment_id;
  RETURN NEXT teyza_registration.card_internal_projection(p);
 END LOOP;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.card_reconcile_candidates(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.card_reconcile_candidates(text) TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.card_record_paid(p_id uuid,p_ref text,p_tx text,p_paid timestamptz,p_sealed bytea,p_version integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF p_tx IS NULL OR p_tx !~ '^[0-9]{1,20}$' OR p_paid IS NULL OR p_paid>clock_timestamp()+interval '30 seconds'
 OR (p_sealed IS NULL)<>(p_version IS NULL) THEN RETURN false; END IF;
 UPDATE teyza_registration.public_card_verifications SET state='refund_required',provider_transaction_id=p_tx,paid_at=p_paid,verified_at=clock_timestamp(),
  authorization_sealed=p_sealed,key_version=p_version,eligible=(p_sealed IS NOT NULL),checkout_url=NULL
 WHERE payment_id=p_id AND reference=p_ref AND state IN ('initializing','checkout')
 AND p_paid>=date_trunc('second',consent_at);
 RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.card_record_paid(uuid,text,text,timestamptz,bytea,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.card_record_paid(uuid,text,text,timestamptz,bytea,integer) TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.card_claim_refund(p_id uuid,p_ref text,p_tx text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 UPDATE teyza_registration.public_card_verifications SET refund_dispatched_at=clock_timestamp()
 WHERE payment_id=p_id AND refund_reference=p_ref AND provider_transaction_id=p_tx AND state='refund_required' AND refund_dispatched_at IS NULL;
 RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.card_claim_refund(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.card_claim_refund(uuid,text,text) TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.card_record_refunded(p_id uuid,p_ref text,p_tx text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 UPDATE teyza_registration.public_card_verifications SET state='refunded',refund_processed_at=clock_timestamp()
 WHERE payment_id=p_id AND refund_reference=p_ref AND provider_transaction_id=p_tx AND state='refund_required' AND refund_dispatched_at IS NOT NULL;
 RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.card_record_refunded(uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.card_record_refunded(uuid,text,text) TO teyza_registration_payment;

-- A final approval transaction may use this assertion internally only.
-- Test payments, missing refunds, stale evidence and ineligible cards fail.
CREATE FUNCTION teyza_registration.card_approval_ready(p_intake uuid,p_snapshot text,p_revision integer)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT EXISTS(SELECT 1 FROM teyza_registration.public_card_verifications p
 WHERE p.intake_id=p_intake AND p.snapshot_hash=p_snapshot AND p.review_revision=p_revision
 AND p.environment='live' AND p.state='refunded' AND p.eligible AND p.refund_processed_at IS NOT NULL)
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.card_approval_ready(uuid,text,integer) FROM PUBLIC;
