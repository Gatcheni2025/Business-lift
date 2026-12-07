-- 023: recurring card listing, one durable dispatch per due period.
-- Existing voucher records remain unchanged. No provider I/O in SQL.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR to_regclass('teyza_registration.public_listing_entitlements') IS NULL
 OR EXISTS(SELECT 1 FROM teyza_registration.public_final_submissions WHERE state='approved' AND mode='card')
 THEN RAISE EXCEPTION 'Reconcile pre-existing card approvals before installing billing'; END IF;
END $guard$;

ALTER TABLE teyza_registration.public_listing_entitlements DROP CONSTRAINT public_listing_entitlements_source_check;
ALTER TABLE teyza_registration.public_listing_entitlements ALTER COLUMN voucher_reference DROP NOT NULL;
ALTER TABLE teyza_registration.public_listing_entitlements ADD COLUMN card_payment_id uuid UNIQUE REFERENCES teyza_registration.public_card_verifications(payment_id) ON DELETE RESTRICT;
ALTER TABLE teyza_registration.public_listing_entitlements ADD CONSTRAINT listing_entitlement_source_check CHECK(
 (source='voucher' AND voucher_reference IS NOT NULL AND card_payment_id IS NULL) OR
 (source='card' AND voucher_reference IS NULL AND card_payment_id IS NOT NULL));

CREATE TABLE teyza_registration.public_listing_billing (
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 payment_id uuid NOT NULL UNIQUE REFERENCES teyza_registration.public_card_verifications(payment_id) ON DELETE RESTRICT,
 enrolled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 next_due_at timestamptz NOT NULL,
 cancelled_at timestamptz,
 CHECK(next_due_at>=enrolled_at),
 CHECK(cancelled_at IS NULL OR cancelled_at>=enrolled_at)
);
CREATE TABLE teyza_registration.public_listing_charges (
 charge_id uuid PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.public_listing_billing(registration_id) ON DELETE RESTRICT,
 due_at timestamptz NOT NULL,
 reference text NOT NULL UNIQUE CHECK(reference='TZL-'||replace(charge_id::text,'-','')),
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'dispatched' CHECK(state IN ('dispatched','paid')),
 provider_transaction_id text UNIQUE CHECK(provider_transaction_id ~ '^[0-9]{1,20}$'),
 paid_at timestamptz,
 last_checked_at timestamptz,
 authorization_url text CHECK(authorization_url ~ '^https://checkout[.]paystack[.]com/resume/[A-Za-z0-9_-]+$' AND length(authorization_url)<=300),
 UNIQUE(registration_id,due_at),
 CHECK((state='paid')=(provider_transaction_id IS NOT NULL AND paid_at IS NOT NULL)),
 CHECK(state<>'paid' OR authorization_url IS NULL)
);
CREATE UNIQUE INDEX listing_charge_one_unresolved ON teyza_registration.public_listing_charges(registration_id) WHERE state='dispatched';
REVOKE ALL ON TABLE teyza_registration.public_listing_billing,teyza_registration.public_listing_charges FROM PUBLIC;

-- Atomically enroll a card business at the end of the existing independent
-- approval transaction. No enrollment or charge for a voucher business.
CREATE FUNCTION teyza_registration.enrol_approved_card_listing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE p teyza_registration.public_card_verifications%ROWTYPE; enrolled timestamptz:=clock_timestamp();
BEGIN
 IF NEW.state<>'approved' OR NEW.mode<>'card' OR OLD.state='approved' THEN RETURN NEW; END IF;
 SELECT * INTO p FROM teyza_registration.public_card_verifications
 WHERE intake_id=NEW.intake_id AND environment='live' AND state='refunded' AND eligible AND refund_processed_at IS NOT NULL
 AND snapshot_hash=NEW.snapshot_hash AND review_revision=NEW.review_revision;
 IF NOT FOUND OR NEW.registration_id IS NULL OR NOT EXISTS(
  SELECT 1 FROM teyza_registration.applications a WHERE a.registration_id=NEW.registration_id AND a.status='approved'
  AND a.record#>>'{card,privateAuthorizationRef}'=p.payment_id::text AND a.record#>>'{card,recurringAfterApproval}'='true')
 THEN RAISE EXCEPTION 'Card enrollment prerequisites not satisfied'; END IF;
 INSERT INTO teyza_registration.public_listing_billing(registration_id,payment_id,enrolled_at,next_due_at)
 VALUES(NEW.registration_id,p.payment_id,enrolled,enrolled);
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.enrol_approved_card_listing() FROM PUBLIC;
CREATE TRIGGER enrol_approved_card_listing AFTER UPDATE OF state ON teyza_registration.public_final_submissions
 FOR EACH ROW EXECUTE FUNCTION teyza_registration.enrol_approved_card_listing();

CREATE FUNCTION teyza_registration.listing_billing_candidates()
RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT b.registration_id FROM teyza_registration.public_listing_billing b
 JOIN teyza_registration.applications a USING(registration_id)
 WHERE b.cancelled_at IS NULL AND b.next_due_at<=clock_timestamp() AND a.status='approved'
 AND NOT EXISTS(SELECT 1 FROM teyza_registration.public_listing_charges c WHERE c.registration_id=b.registration_id AND c.state='dispatched')
 AND NOT EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=b.registration_id AND (e.revoked_at IS NOT NULL OR e.source<>'card'))
 ORDER BY b.next_due_at,b.registration_id LIMIT 5
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.listing_billing_candidates() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.listing_billing_candidates() TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.listing_billing_claim(p_reg text,p_charge uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE b teyza_registration.public_listing_billing%ROWTYPE; p teyza_registration.public_card_verifications%ROWTYPE; c teyza_registration.public_listing_charges%ROWTYPE;
BEGIN
 IF p_reg IS NULL OR p_charge IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO b FROM teyza_registration.public_listing_billing WHERE registration_id=p_reg FOR UPDATE;
 IF NOT FOUND OR b.cancelled_at IS NOT NULL OR b.next_due_at>clock_timestamp() OR EXISTS(
  SELECT 1 FROM teyza_registration.public_listing_charges WHERE registration_id=p_reg AND (state='dispatched' OR due_at=b.next_due_at))
 OR NOT EXISTS(SELECT 1 FROM teyza_registration.applications a JOIN teyza_registration.public_final_submissions f USING(registration_id)
 WHERE a.registration_id=p_reg AND a.status='approved' AND f.state='approved' AND f.mode='card')
 OR EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=p_reg AND (e.revoked_at IS NOT NULL OR e.source<>'card' OR e.ends_at>clock_timestamp()))
 THEN RETURN NULL; END IF;
 SELECT * INTO p FROM teyza_registration.public_card_verifications WHERE payment_id=b.payment_id
 AND environment='live' AND state='refunded' AND eligible AND refund_processed_at IS NOT NULL;
 IF NOT FOUND THEN RETURN NULL; END IF;
 INSERT INTO teyza_registration.public_listing_charges(charge_id,registration_id,due_at,reference)
 VALUES(p_charge,p_reg,b.next_due_at,'TZL-'||replace(p_charge::text,'-','')) RETURNING * INTO c;
 RETURN jsonb_build_object('registrationId',p_reg,'reference',c.reference,'claimedAt',teyza_registration.final_epoch(c.claimed_at),
 'paymentId',p.payment_id,'verificationReference',p.reference,'email',p.owner_email,'keyVersion',p.key_version,'sealed',encode(p.authorization_sealed,'hex'));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.listing_billing_claim(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.listing_billing_claim(text,uuid) TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.listing_billing_reconcile()
RETURNS SETOF jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 WITH picked AS (
  SELECT c.charge_id FROM teyza_registration.public_listing_charges c WHERE c.state='dispatched'
  AND (c.last_checked_at IS NULL OR c.last_checked_at<=clock_timestamp()-interval '1 minute')
  ORDER BY c.last_checked_at NULLS FIRST,c.claimed_at LIMIT 5 FOR UPDATE SKIP LOCKED
 ), touched AS (
  UPDATE teyza_registration.public_listing_charges c SET last_checked_at=clock_timestamp()
  FROM picked WHERE c.charge_id=picked.charge_id RETURNING c.registration_id,c.reference,c.claimed_at
 )
 SELECT jsonb_build_object('registrationId',t.registration_id,'reference',t.reference,
 'claimedAt',teyza_registration.final_epoch(t.claimed_at),'email',p.owner_email)
 FROM touched t JOIN teyza_registration.public_listing_billing b USING(registration_id)
 JOIN teyza_registration.public_card_verifications p ON p.payment_id=b.payment_id
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.listing_billing_reconcile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.listing_billing_reconcile() TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.listing_billing_pause(p_ref text,p_url text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF p_url IS NULL OR p_url !~ '^https://checkout[.]paystack[.]com/resume/[A-Za-z0-9_-]+$' OR length(p_url)>300 THEN RETURN false; END IF;
 UPDATE teyza_registration.public_listing_charges SET authorization_url=p_url WHERE reference=p_ref AND state='dispatched';
 RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.listing_billing_pause(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.listing_billing_pause(text,text) TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.listing_billing_paid(p_ref text,p_tx text,p_paid timestamptz,p_amount integer,p_currency text,p_environment text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reg text; b teyza_registration.public_listing_billing%ROWTYPE; c teyza_registration.public_listing_charges%ROWTYPE; start_at timestamptz; end_at timestamptz;
BEGIN
 IF p_amount IS DISTINCT FROM 9900 OR p_currency IS DISTINCT FROM 'ZAR' OR p_environment IS DISTINCT FROM 'live'
 OR p_tx IS NULL OR p_tx !~ '^[0-9]{1,20}$' OR p_paid IS NULL OR p_paid>clock_timestamp()+interval '30 seconds' THEN RETURN false; END IF;
 SELECT registration_id INTO reg FROM teyza_registration.public_listing_charges WHERE reference=p_ref;
 IF reg IS NULL THEN RETURN false; END IF;
 SELECT * INTO b FROM teyza_registration.public_listing_billing WHERE registration_id=reg FOR UPDATE;
 SELECT * INTO c FROM teyza_registration.public_listing_charges WHERE reference=p_ref FOR UPDATE;
 IF c.state='paid' THEN RETURN c.provider_transaction_id=p_tx; END IF;
 IF c.state<>'dispatched' OR c.due_at IS DISTINCT FROM b.next_due_at OR p_paid<date_trunc('second',c.claimed_at)
 OR EXISTS(SELECT 1 FROM teyza_registration.public_card_verifications WHERE provider_transaction_id=p_tx)
 OR EXISTS(SELECT 1 FROM teyza_registration.public_listing_charges WHERE provider_transaction_id=p_tx AND reference<>p_ref)
 OR NOT EXISTS(SELECT 1 FROM teyza_registration.applications a JOIN teyza_registration.public_final_submissions f USING(registration_id)
 WHERE a.registration_id=reg AND a.status='approved' AND f.state='approved' AND f.mode='card')
 OR EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=reg AND (e.revoked_at IS NOT NULL OR e.source<>'card' OR e.ends_at>clock_timestamp()))
 THEN RETURN false; END IF;
 -- Start the paid period at confirmed activation; no backdated or catch-up
 -- charges. Cancellation after a dispatch never schedules another charge.
 start_at:=clock_timestamp();
 end_at:=((start_at AT TIME ZONE 'Africa/Johannesburg')+interval '1 month') AT TIME ZONE 'Africa/Johannesburg';
 INSERT INTO teyza_registration.public_listing_entitlements(registration_id,source,starts_at,ends_at,card_payment_id)
 VALUES(reg,'card',start_at,end_at,b.payment_id)
 ON CONFLICT(registration_id) DO UPDATE SET starts_at=excluded.starts_at,ends_at=excluded.ends_at
 WHERE public_listing_entitlements.source='card' AND public_listing_entitlements.card_payment_id=b.payment_id AND public_listing_entitlements.revoked_at IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE teyza_registration.public_listing_charges SET state='paid',provider_transaction_id=p_tx,paid_at=p_paid,authorization_url=NULL WHERE reference=p_ref;
 UPDATE teyza_registration.public_listing_billing SET next_due_at=end_at WHERE registration_id=reg;
 RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.listing_billing_paid(text,text,timestamptz,integer,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.listing_billing_paid(text,text,timestamptz,integer,text,text) TO teyza_registration_payment;

CREATE FUNCTION teyza_registration.listing_billing_owner(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS text LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT f.registration_id FROM teyza_registration.owner_intake o JOIN teyza_registration.public_contact_admissions a USING(intake_id)
 JOIN teyza_registration.public_final_submissions f USING(intake_id)
 WHERE o.auth_project='business-lift-3c19c' AND o.auth_uid=p_uid AND o.provider_id=p_provider AND o.provider_subject=p_subject
 AND lower(btrim(o.verified_email))=lower(btrim(p_email)) AND f.state='approved'
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.listing_billing_owner(text,text,text,text) FROM PUBLIC;
CREATE FUNCTION teyza_registration.listing_billing_projection(p_reg text)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE b teyza_registration.public_listing_billing%ROWTYPE; e teyza_registration.public_listing_entitlements%ROWTYPE; c teyza_registration.public_listing_charges%ROWTYPE; active boolean:=false;
BEGIN
 SELECT * INTO e FROM teyza_registration.public_listing_entitlements WHERE registration_id=p_reg;
 active:=FOUND AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp();
 SELECT * INTO b FROM teyza_registration.public_listing_billing WHERE registration_id=p_reg;
 IF NOT FOUND THEN
  IF e.source IS DISTINCT FROM 'voucher' THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('schema',1,'mode','voucher','monthlyCents',9900,'currency','ZAR','automaticRenewal',false,'active',active,
  'paidUntil',teyza_registration.final_epoch(e.ends_at),'nextChargeAt',NULL,'chargeInProgress',false,'authorizationUrl',NULL);
 END IF;
 SELECT * INTO c FROM teyza_registration.public_listing_charges WHERE registration_id=p_reg AND state='dispatched';
 RETURN jsonb_build_object('schema',1,'mode','card','monthlyCents',9900,'currency','ZAR','automaticRenewal',b.cancelled_at IS NULL AND e.revoked_at IS NULL,'active',active,
 'paidUntil',teyza_registration.final_epoch(e.ends_at),'nextChargeAt',CASE WHEN b.cancelled_at IS NULL AND e.revoked_at IS NULL AND c.charge_id IS NULL THEN teyza_registration.final_epoch(b.next_due_at) END,
 'chargeInProgress',c.charge_id IS NOT NULL,'authorizationUrl',CASE WHEN b.cancelled_at IS NULL AND e.revoked_at IS NULL THEN c.authorization_url END);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.listing_billing_projection(text) FROM PUBLIC;
CREATE FUNCTION teyza_registration.public_listing_billing_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reg text; x jsonb;
BEGIN
 reg:=teyza_registration.listing_billing_owner(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 x:=teyza_registration.listing_billing_projection(reg);
 IF x IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'result',x);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_listing_billing_status(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_listing_billing_status(text,text,text,text) TO teyza_public_evidence;
CREATE FUNCTION teyza_registration.public_listing_billing_cancel(p_uid text,p_provider text,p_subject text,p_email text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reg text;
BEGIN
 IF p_confirm IS DISTINCT FROM true THEN RETURN jsonb_build_object('status',400); END IF;
 reg:=teyza_registration.listing_billing_owner(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 -- Same row lock as charge claim: cancellation forbids a future claim,
 -- but an already dispatched transaction must still be reconciled.
 UPDATE teyza_registration.public_listing_billing SET cancelled_at=coalesce(cancelled_at,clock_timestamp()) WHERE registration_id=reg;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.listing_billing_projection(reg));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_listing_billing_cancel(text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_listing_billing_cancel(text,text,text,text,boolean) TO teyza_public_evidence;
