-- Staged commerce checkout only. Apply in an isolated database before production review.
-- No changes to listing membership, legacy finance, registration, or provider credentials.
BEGIN;
CREATE TABLE teyza_registration.commerce_growth_clearance(
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 service text NOT NULL CHECK(service IN ('sell','advertise')),
 environment text NOT NULL CHECK(environment IN ('test','live')),
 reconciled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reconciliation_reference text NOT NULL CHECK(length(btrim(reconciliation_reference)) BETWEEN 1 AND 200),
 revoked_at timestamptz,
 PRIMARY KEY(registration_id,service,environment)
);
CREATE TABLE teyza_registration.commerce_growth_payments(
 payment_id uuid PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 service text NOT NULL CHECK(service IN ('sell','advertise')),
 environment text NOT NULL CHECK(environment IN ('test','live')),
 reference text NOT NULL UNIQUE CHECK(reference='TZG-'||replace(payment_id::text,'-','')),
 email text NOT NULL CHECK(length(email) BETWEEN 3 AND 254),
 draft_revision integer NOT NULL CHECK(draft_revision BETWEEN 1 AND 1000000000),
 draft jsonb NOT NULL CHECK(jsonb_typeof(draft)='object'),
 blocks integer NOT NULL CHECK(blocks BETWEEN 1 AND 52),
 amount_cents integer NOT NULL CHECK((service='sell' AND blocks=1 AND amount_cents=9900) OR (service='advertise' AND amount_cents=2900*blocks)),
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'initializing' CHECK(state IN ('initializing','pending','test_paid','paid','refund_review')),
 authorization_url text CHECK(authorization_url ~ '^https://checkout[.]paystack[.]com/[A-Za-z0-9/_-]+$' AND length(authorization_url)<=300),
 provider_transaction_id text CHECK(provider_transaction_id ~ '^[0-9]{1,20}$'),
 paid_at timestamptz,
 UNIQUE(environment,provider_transaction_id),
 CHECK((state='pending')=(authorization_url IS NOT NULL)),
 CHECK((state IN ('test_paid','paid','refund_review'))=(provider_transaction_id IS NOT NULL AND paid_at IS NOT NULL))
);
CREATE UNIQUE INDEX commerce_one_unresolved_growth_payment ON teyza_registration.commerce_growth_payments(registration_id,service,environment)
 WHERE state IN ('initializing','pending','refund_review');
CREATE TABLE teyza_registration.commerce_selling_entitlements(
 payment_id uuid PRIMARY KEY REFERENCES teyza_registration.commerce_growth_payments(payment_id) ON DELETE RESTRICT,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL CHECK(ends_at>starts_at)
);
-- This is payment evidence, NOT a publication feed. A later publication worker
-- must verify the active listing, location, moderation, dates and campaign eligibility.
CREATE TABLE teyza_registration.commerce_advertising_campaigns(
 payment_id uuid PRIMARY KEY REFERENCES teyza_registration.commerce_growth_payments(payment_id) ON DELETE RESTRICT,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 title text NOT NULL CHECK(length(title) BETWEEN 5 AND 80),
 message text NOT NULL CHECK(length(message) BETWEEN 12 AND 240),
 starts_at timestamptz NOT NULL,
 ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
 publication_state text NOT NULL DEFAULT 'paid_pending_publication' CHECK(publication_state IN ('paid_pending_publication','published','withdrawn'))
);
REVOKE ALL ON TABLE teyza_registration.commerce_growth_clearance,teyza_registration.commerce_growth_payments,
 teyza_registration.commerce_selling_entitlements,teyza_registration.commerce_advertising_campaigns FROM PUBLIC;
CREATE FUNCTION teyza_registration.commerce_growth_projection(p teyza_registration.commerce_growth_payments,p_created boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT jsonb_build_object('paymentId',p.payment_id,'registrationId',p.registration_id,'service',p.service,
 'environment',p.environment,'reference',p.reference,'email',p.email,'draftRevision',p.draft_revision,
 'blocks',p.blocks,'amountCents',p.amount_cents,'claimedAt',floor(extract(epoch from p.claimed_at)*1000)::bigint,
 'state',p.state,'authorizationUrl',p.authorization_url,'created',p_created)
$fn$;
CREATE FUNCTION teyza_registration.commerce_growth_claim(p_uid text,p_provider text,p_subject text,p_email text,
 p_service text,p_revision integer,p_id uuid,p_environment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE owner jsonb; reg text; d jsonb; n integer; p teyza_registration.commerce_growth_payments%ROWTYPE;
BEGIN
 IF p_service IS NULL OR p_service NOT IN ('sell','advertise') OR p_environment IS NULL OR p_environment NOT IN ('test','live')
  OR p_revision IS NULL OR p_revision<1 OR p_id IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 -- Monthly auto-renewal is not yet integrated. Never sell a one-off charge as a live subscription.
 IF p_service='sell' AND p_environment='live' THEN RETURN jsonb_build_object('status',503); END IF;
 owner:=teyza_registration.public_owner_growth(p_uid,p_provider,p_subject,p_email,NULL,NULL);
 IF owner->>'status' IS DISTINCT FROM '200' THEN RETURN jsonb_build_object('status',403); END IF;
 reg:=owner#>>'{result,registrationId}';
 PERFORM 1 FROM teyza_registration.applications WHERE registration_id=reg FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 owner:=teyza_registration.public_owner_growth(p_uid,p_provider,p_subject,p_email,NULL,NULL);
 IF owner->>'status' IS DISTINCT FROM '200' OR owner#>>'{result,registrationId}' IS DISTINCT FROM reg THEN RETURN jsonb_build_object('status',403); END IF;
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance c WHERE c.registration_id=reg
  AND c.service=p_service AND c.environment=p_environment AND c.revoked_at IS NULL) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO p FROM teyza_registration.commerce_growth_payments WHERE registration_id=reg
  AND service=p_service AND environment=p_environment AND state IN ('initializing','pending','refund_review');
 IF FOUND THEN
  IF p.draft_revision<>p_revision OR p.state='refund_review' THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_growth_projection(p,false));
 END IF;
 d:=owner->'result'->p_service;
 IF d IS NULL OR d->>'revision' IS DISTINCT FROM p_revision::text THEN RETURN jsonb_build_object('status',409); END IF;
 d:=d->'details';
 IF p_service='sell' THEN
  IF d IS DISTINCT FROM '{"interested":true}'::jsonb THEN RETURN jsonb_build_object('status',400); END IF;
  n:=1;
 ELSE
  IF d->>'mode' IS DISTINCT FROM 'once' OR d->>'capped' IS DISTINCT FROM 'true'
   OR coalesce(d->>'blocks','') !~ '^([1-9]|[1-4][0-9]|5[0-2])$'
   OR length(coalesce(d->>'title','')) NOT BETWEEN 5 AND 80
   OR length(coalesce(d->>'message','')) NOT BETWEEN 12 AND 240 THEN RETURN jsonb_build_object('status',400); END IF;
  n:=(d->>'blocks')::integer;
 END IF;
 IF p_environment='live' AND (
  (p_service='advertise' AND EXISTS(SELECT 1 FROM teyza_registration.commerce_advertising_campaigns WHERE registration_id=reg AND ends_at>clock_timestamp() AND publication_state<>'withdrawn'))
  OR (p_service='sell' AND EXISTS(SELECT 1 FROM teyza_registration.commerce_selling_entitlements WHERE registration_id=reg AND ends_at>clock_timestamp()))
 ) THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.commerce_growth_payments(payment_id,registration_id,service,environment,reference,email,draft_revision,draft,blocks,amount_cents)
 VALUES(p_id,reg,p_service,p_environment,'TZG-'||replace(p_id::text,'-',''),lower(btrim(p_email)),p_revision,d,n,
  CASE WHEN p_service='sell' THEN 9900 ELSE 2900*n END) RETURNING * INTO p;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_growth_projection(p,true));
END $fn$;
CREATE FUNCTION teyza_registration.commerce_growth_lookup(p_uid text,p_provider text,p_subject text,p_email text,p_reference text,p_environment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE o jsonb; p teyza_registration.commerce_growth_payments%ROWTYPE;
BEGIN
 o:=teyza_registration.public_owner_growth(p_uid,p_provider,p_subject,p_email,NULL,NULL);
 IF o->>'status' IS DISTINCT FROM '200' THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO p FROM teyza_registration.commerce_growth_payments WHERE reference=p_reference AND environment=p_environment
  AND registration_id=o#>>'{result,registrationId}';
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_growth_projection(p,false));
END $fn$;
CREATE FUNCTION teyza_registration.commerce_growth_save_checkout(p_reference text,p_environment text,p_url text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 IF p_url IS NULL OR p_url !~ '^https://checkout[.]paystack[.]com/[A-Za-z0-9/_-]+$' OR length(p_url)>300 THEN RETURN false; END IF;
 UPDATE teyza_registration.commerce_growth_payments SET state='pending',authorization_url=p_url
 WHERE reference=p_reference AND environment=p_environment AND state='initializing';
 RETURN FOUND;
END $fn$;
-- This function is callable only by a future private verifier role, never a browser.
CREATE FUNCTION teyza_registration.commerce_growth_record_paid(p_reference text,p_environment text,p_transaction text,
 p_paid timestamptz,p_amount integer,p_currency text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE p teyza_registration.commerce_growth_payments%ROWTYPE; reg text; eligible boolean; next_state text;
BEGIN
 SELECT registration_id INTO reg FROM teyza_registration.commerce_growth_payments WHERE reference=p_reference AND environment=p_environment;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 PERFORM 1 FROM teyza_registration.applications WHERE registration_id=reg FOR UPDATE;
 SELECT * INTO p FROM teyza_registration.commerce_growth_payments WHERE reference=p_reference AND environment=p_environment FOR UPDATE;
 IF p_amount IS DISTINCT FROM p.amount_cents OR p_currency IS DISTINCT FROM 'ZAR' OR coalesce(p_transaction,'') !~ '^[0-9]{1,20}$'
 OR p_paid IS NULL OR p_paid<date_trunc('second',p.claimed_at) OR p_paid>clock_timestamp()+interval '30 seconds' THEN RETURN jsonb_build_object('status',409); END IF;
 IF p.state IN ('test_paid','paid','refund_review') THEN
  IF p.provider_transaction_id IS DISTINCT FROM p_transaction THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_growth_projection(p,false));
 END IF;
 SELECT EXISTS(SELECT 1 FROM teyza_registration.applications a
  JOIN teyza_registration.public_final_submissions f USING(registration_id)
  JOIN teyza_registration.public_listing_entitlements e USING(registration_id)
  JOIN teyza_registration.commerce_growth_clearance c ON c.registration_id=a.registration_id AND c.service=p.service AND c.environment=p.environment
  WHERE a.registration_id=reg AND a.status='approved' AND f.state='approved'
  AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text
  AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp() AND c.revoked_at IS NULL) INTO eligible;
 -- Test funds cannot create production entitlements. Revoked or ineligible payments require refund review.
 next_state:=CASE WHEN NOT eligible THEN 'refund_review' WHEN p.environment='test' THEN 'test_paid'
  WHEN p.service='advertise' THEN 'paid' ELSE 'refund_review' END;
 UPDATE teyza_registration.commerce_growth_payments SET state=next_state,authorization_url=NULL,
  provider_transaction_id=p_transaction,paid_at=p_paid WHERE payment_id=p.payment_id RETURNING * INTO p;
 IF next_state='paid' AND p.service='advertise' THEN
  INSERT INTO teyza_registration.commerce_advertising_campaigns(payment_id,registration_id,title,message,starts_at,ends_at)
  VALUES(p.payment_id,reg,btrim(p.draft->>'title'),btrim(p.draft->>'message'),p_paid,p_paid+make_interval(days=>7*p.blocks));
 END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_growth_projection(p,false));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.commerce_growth_projection(teyza_registration.commerce_growth_payments,boolean),
 teyza_registration.commerce_growth_claim(text,text,text,text,text,integer,uuid,text),
 teyza_registration.commerce_growth_lookup(text,text,text,text,text,text),
 teyza_registration.commerce_growth_save_checkout(text,text,text),
 teyza_registration.commerce_growth_record_paid(text,text,text,timestamptz,integer,text) FROM PUBLIC;
-- No runtime grants, triggers, timers, credentials or route changes are made by this migration.
COMMIT;
