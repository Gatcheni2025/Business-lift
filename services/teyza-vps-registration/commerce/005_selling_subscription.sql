-- Independent R99 selling subscriptions. Never mutate listing payment records.
-- The private payment role is the only runtime role allowed to call these functions.
BEGIN;
CREATE TABLE teyza_registration.commerce_selling_subscriptions(
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 environment text NOT NULL CHECK(environment IN ('test','live')),
 payment_id uuid NOT NULL UNIQUE REFERENCES teyza_registration.commerce_growth_payments(payment_id) ON DELETE RESTRICT,
 plan_code text NOT NULL CHECK(plan_code~'^PLN_[A-Za-z0-9]+$'),
 email text NOT NULL CHECK(length(email) BETWEEN 3 AND 254),
 owner_uid text NOT NULL,
 provider_id text NOT NULL CHECK(provider_id IN ('google.com','apple.com','facebook.com')),
 provider_subject text NOT NULL,
 terms_version text NOT NULL CHECK(terms_version='teyza-selling-r99-monthly-v1'),
 consented_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'awaiting_payment' CHECK(state IN ('awaiting_payment','setup_required','creating','scheduled','action_required','non_renewing','cancelled','payment_failed','refund_review')),
 customer_code text CHECK(customer_code~'^CUS_[A-Za-z0-9]+$'),
 subscription_code text CHECK(subscription_code~'^SUB_[A-Za-z0-9]+$'),
 paid_until timestamptz,
 next_billing_at timestamptz,
 last_paid_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(registration_id,environment),
 UNIQUE(environment,email),
 UNIQUE(environment,customer_code),
 UNIQUE(environment,subscription_code),
 CHECK((paid_until IS NULL)=(last_paid_at IS NULL)),
 CHECK(subscription_code IS NULL OR customer_code IS NOT NULL)
);
CREATE TABLE teyza_registration.commerce_selling_renewals(
 environment text NOT NULL CHECK(environment IN ('test','live')),
 registration_id text NOT NULL,
 subscription_code text NOT NULL,
 invoice_code text NOT NULL CHECK(invoice_code~'^INV_[A-Za-z0-9]+$'),
 reference text NOT NULL CHECK(reference~'^[A-Za-z0-9=._-]{4,100}$'),
 transaction_id text NOT NULL CHECK(transaction_id~'^[0-9]{1,20}$'),
 paid_at timestamptz NOT NULL,
 amount_cents integer NOT NULL CHECK(amount_cents=9900),
 period_end timestamptz NOT NULL CHECK(period_end>paid_at),
 state text NOT NULL CHECK(state IN ('test_paid','paid','refund_review')),
 PRIMARY KEY(environment,reference),
 UNIQUE(environment,transaction_id),
 UNIQUE(environment,invoice_code),
 FOREIGN KEY(registration_id,environment) REFERENCES teyza_registration.commerce_selling_subscriptions(registration_id,environment)
);
CREATE FUNCTION teyza_registration.commerce_selling_projection(s teyza_registration.commerce_selling_subscriptions,p_created boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT teyza_registration.commerce_growth_projection(p,p_created)||jsonb_build_object(
 'planCode',s.plan_code,'renewalState',s.state,'customerCode',s.customer_code,'subscriptionCode',s.subscription_code,
 'paidUntil',CASE WHEN s.paid_until IS NOT NULL THEN floor(extract(epoch from s.paid_until)*1000)::bigint END,
 'nextBillingAt',CASE WHEN s.next_billing_at IS NOT NULL THEN floor(extract(epoch from s.next_billing_at)*1000)::bigint END)
 FROM teyza_registration.commerce_growth_payments p WHERE p.payment_id=s.payment_id
$fn$;
CREATE FUNCTION teyza_registration.commerce_selling_claim(p_uid text,p_provider text,p_subject text,p_email text,
 p_revision integer,p_id uuid,p_env text,p_plan text,p_terms text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE owner jsonb; reg text; s teyza_registration.commerce_selling_subscriptions%ROWTYPE;
BEGIN
 IF p_revision IS NULL OR p_revision NOT BETWEEN 1 AND 1000000000 OR p_id IS NULL OR p_env IS NULL OR p_env NOT IN ('test','live')
 OR coalesce(p_plan,'')!~'^PLN_[A-Za-z0-9]+$' OR p_terms IS DISTINCT FROM 'teyza-selling-r99-monthly-v1' THEN RETURN jsonb_build_object('status',400); END IF;
 owner:=teyza_registration.public_owner_growth(p_uid,p_provider,p_subject,p_email,NULL,NULL);
 IF owner->>'status' IS DISTINCT FROM '200' THEN RETURN jsonb_build_object('status',403); END IF;
 reg:=owner#>>'{result,registrationId}';
 IF NOT teyza_registration.commerce_listing_active(reg) THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-selling:'||reg||':'||p_env,0));
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance WHERE registration_id=reg AND service='sell' AND environment=p_env AND revoked_at IS NULL)
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO s FROM teyza_registration.commerce_selling_subscriptions WHERE registration_id=reg AND environment=p_env;
 IF FOUND THEN
  IF s.plan_code<>p_plan OR s.owner_uid<>p_uid OR s.provider_id<>p_provider OR s.provider_subject<>p_subject OR s.email<>lower(btrim(p_email))
   OR NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments WHERE payment_id=s.payment_id AND draft_revision=p_revision)
  THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_selling_projection(s,false));
 END IF;
 IF owner#>>'{result,sell,revision}' IS DISTINCT FROM p_revision::text OR owner#>'{result,sell,details}' IS DISTINCT FROM '{"interested":true}'::jsonb
 OR EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments WHERE registration_id=reg AND service='sell' AND environment=p_env)
 OR EXISTS(SELECT 1 FROM teyza_registration.commerce_selling_subscriptions WHERE environment=p_env AND email=lower(btrim(p_email)))
 THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.commerce_growth_payments(payment_id,registration_id,service,environment,reference,email,draft_revision,draft,blocks,amount_cents)
 VALUES(p_id,reg,'sell',p_env,'TZG-'||replace(p_id::text,'-',''),lower(btrim(p_email)),p_revision,
 jsonb_build_object('interested',true,'termsVersion',p_terms,'planCode',p_plan,'recurringConsent',true),1,9900);
 INSERT INTO teyza_registration.commerce_selling_subscriptions(registration_id,environment,payment_id,plan_code,email,owner_uid,provider_id,provider_subject,terms_version)
 VALUES(reg,p_env,p_id,p_plan,lower(btrim(p_email)),p_uid,p_provider,p_subject,p_terms) RETURNING * INTO s;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_selling_projection(s,true));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;
-- Stored provider identity permits management of an existing subscription even if listing expires.
CREATE FUNCTION teyza_registration.commerce_selling_read(p_uid text,p_provider text,p_subject text,p_email text,p_ref text,p_env text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT coalesce((SELECT jsonb_build_object('status',200,'result',teyza_registration.commerce_selling_projection(s,false))
 FROM teyza_registration.commerce_selling_subscriptions s JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE s.environment=p_env AND p.reference=p_ref AND s.owner_uid=p_uid AND s.provider_id=p_provider
 AND s.provider_subject=p_subject AND s.email=lower(btrim(p_email))),jsonb_build_object('status',404))
$fn$;
CREATE FUNCTION teyza_registration.commerce_selling_by_provider(p_env text,p_ref text,p_sub text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT coalesce((SELECT jsonb_build_object('status',200,'result',teyza_registration.commerce_selling_projection(s,false))
 FROM teyza_registration.commerce_selling_subscriptions s JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE s.environment=p_env AND ((p_ref IS NOT NULL AND p_sub IS NULL AND p.reference=p_ref) OR
 (p_ref IS NULL AND p_sub IS NOT NULL AND s.subscription_code=p_sub))),jsonb_build_object('status',404))
$fn$;
CREATE FUNCTION teyza_registration.commerce_selling_first_paid(p_ref text,p_env text,p_tx text,p_paid timestamptz,p_customer text,p_amount integer,p_currency text,p_next timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE s teyza_registration.commerce_selling_subscriptions%ROWTYPE; p teyza_registration.commerce_growth_payments%ROWTYPE; eligible boolean;
BEGIN
 SELECT sp.* INTO s FROM teyza_registration.commerce_selling_subscriptions sp JOIN teyza_registration.commerce_growth_payments gp USING(payment_id)
 WHERE gp.reference=p_ref AND sp.environment=p_env FOR UPDATE OF sp;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 SELECT * INTO p FROM teyza_registration.commerce_growth_payments WHERE payment_id=s.payment_id FOR UPDATE;
 IF coalesce(p_tx,'')!~'^[0-9]{1,20}$' OR coalesce(p_customer,'')!~'^CUS_[A-Za-z0-9]+$' OR p_amount IS DISTINCT FROM 9900 OR p_currency IS DISTINCT FROM 'ZAR'
 OR p_paid IS NULL OR p_paid<date_trunc('second',p.claimed_at) OR p_paid>clock_timestamp()+interval '30 seconds'
 OR p_next IS NULL OR p_next<p_paid+interval '25 days' OR p_next>p_paid+interval '35 days'
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF p.state IN ('paid','test_paid','refund_review') THEN
  IF p.provider_transaction_id IS DISTINCT FROM p_tx OR (s.customer_code IS NOT NULL AND s.customer_code IS DISTINCT FROM p_customer) THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_selling_projection(s,false));
 END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.commerce_selling_renewals WHERE environment=p_env AND transaction_id=p_tx) THEN RETURN jsonb_build_object('status',409); END IF;
 eligible:=teyza_registration.commerce_listing_active(s.registration_id)
  AND EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance WHERE registration_id=s.registration_id AND service='sell' AND environment=p_env AND revoked_at IS NULL)
  AND NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_selling_subscriptions other WHERE other.environment=p_env AND other.customer_code=p_customer AND other.registration_id<>s.registration_id);
 UPDATE teyza_registration.commerce_growth_payments SET state=CASE WHEN NOT eligible THEN 'refund_review' WHEN p_env='test' THEN 'test_paid' ELSE 'paid' END,
 authorization_url=NULL,provider_transaction_id=p_tx,paid_at=p_paid WHERE payment_id=s.payment_id;
 UPDATE teyza_registration.commerce_selling_subscriptions SET state=CASE WHEN eligible THEN 'setup_required' ELSE 'refund_review' END,
 customer_code=CASE WHEN eligible THEN p_customer ELSE NULL END,paid_until=CASE WHEN eligible THEN p_next END,last_paid_at=CASE WHEN eligible THEN p_paid END,
 updated_at=clock_timestamp() WHERE registration_id=s.registration_id AND environment=p_env RETURNING * INTO s;
 IF eligible AND p_env='live' THEN
  INSERT INTO teyza_registration.commerce_selling_entitlements(payment_id,registration_id,starts_at,ends_at) VALUES(s.payment_id,s.registration_id,p_paid,p_next);
 END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_selling_projection(s,false));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;
CREATE FUNCTION teyza_registration.commerce_selling_reserve_setup(p_ref text,p_env text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 UPDATE teyza_registration.commerce_selling_subscriptions s SET state='creating',updated_at=clock_timestamp()
 FROM teyza_registration.commerce_growth_payments p WHERE s.payment_id=p.payment_id AND p.reference=p_ref AND s.environment=p_env
 AND s.state='setup_required' AND p.state IN ('test_paid','paid') AND s.paid_until>clock_timestamp()+interval '5 minutes'
 AND teyza_registration.commerce_listing_active(s.registration_id)
 AND EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance c WHERE c.registration_id=s.registration_id AND c.service='sell' AND c.environment=p_env AND c.revoked_at IS NULL);
 RETURN FOUND;
END $fn$;
CREATE FUNCTION teyza_registration.commerce_selling_finish_setup(p_ref text,p_env text,p_sub text,p_next timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE s teyza_registration.commerce_selling_subscriptions%ROWTYPE;
BEGIN
 IF p_sub IS NOT NULL AND (p_sub!~'^SUB_[A-Za-z0-9]+$' OR p_next IS NULL) THEN RETURN false; END IF;
 UPDATE teyza_registration.commerce_selling_subscriptions x SET state=CASE WHEN p_sub IS NULL THEN 'action_required' ELSE 'scheduled' END,
 subscription_code=p_sub,next_billing_at=p_next,paid_until=CASE WHEN p_sub IS NULL THEN x.paid_until ELSE p_next END,updated_at=clock_timestamp()
 FROM teyza_registration.commerce_growth_payments p WHERE x.payment_id=p.payment_id AND p.reference=p_ref AND x.environment=p_env AND x.state='creating'
 AND (p_sub IS NULL AND p_next IS NULL OR p_sub IS NOT NULL AND p_next>clock_timestamp() AND (p_next AT TIME ZONE 'UTC')::date=(x.paid_until AT TIME ZONE 'UTC')::date)
 RETURNING x.* INTO s;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_sub IS NOT NULL AND p_env='live' THEN UPDATE teyza_registration.commerce_selling_entitlements SET ends_at=p_next WHERE payment_id=s.payment_id; END IF;
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $fn$;
CREATE FUNCTION teyza_registration.commerce_selling_renew(p_env text,p_sub text,p_invoice text,p_ref text,p_tx text,p_paid timestamptz,p_next timestamptz,p_amount integer,p_currency text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE s teyza_registration.commerce_selling_subscriptions%ROWTYPE; previous teyza_registration.commerce_selling_renewals%ROWTYPE; eligible boolean; result text;
BEGIN
 SELECT * INTO s FROM teyza_registration.commerce_selling_subscriptions WHERE environment=p_env AND subscription_code=p_sub FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 IF coalesce(p_invoice,'')!~'^INV_[A-Za-z0-9]+$' OR coalesce(p_ref,'')!~'^[A-Za-z0-9=._-]{4,100}$' OR coalesce(p_tx,'')!~'^[0-9]{1,20}$'
 OR p_amount IS DISTINCT FROM 9900 OR p_currency IS DISTINCT FROM 'ZAR' OR p_paid IS NULL OR p_next IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO previous FROM teyza_registration.commerce_selling_renewals WHERE environment=p_env AND reference=p_ref;
 IF FOUND THEN
  IF previous.subscription_code<>p_sub OR previous.transaction_id<>p_tx OR previous.invoice_code<>p_invoice THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_selling_projection(s,false));
 END IF;
 IF s.state NOT IN ('scheduled','payment_failed','non_renewing','cancelled') OR s.last_paid_at IS NULL OR s.next_billing_at IS NULL
 OR p_paid<=s.last_paid_at OR p_paid<s.next_billing_at-interval '1 day' OR p_paid>clock_timestamp()+interval '30 seconds'
 OR p_next<p_paid+interval '25 days' OR p_next>p_paid+interval '35 days' OR p_next<=s.paid_until
 OR EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments WHERE environment=p_env AND (provider_transaction_id=p_tx OR reference=p_ref))
 THEN RETURN jsonb_build_object('status',409); END IF;
 eligible:=teyza_registration.commerce_listing_active(s.registration_id) AND s.state NOT IN ('non_renewing','cancelled')
 AND EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance WHERE registration_id=s.registration_id AND service='sell' AND environment=p_env AND revoked_at IS NULL);
 result:=CASE WHEN NOT eligible THEN 'refund_review' WHEN p_env='test' THEN 'test_paid' ELSE 'paid' END;
 INSERT INTO teyza_registration.commerce_selling_renewals(environment,registration_id,subscription_code,invoice_code,reference,transaction_id,paid_at,amount_cents,period_end,state)
 VALUES(p_env,s.registration_id,p_sub,p_invoice,p_ref,p_tx,p_paid,9900,p_next,result);
 UPDATE teyza_registration.commerce_selling_subscriptions SET state=CASE WHEN eligible THEN 'scheduled' ELSE 'refund_review' END,
 paid_until=CASE WHEN eligible THEN p_next ELSE paid_until END,next_billing_at=p_next,last_paid_at=p_paid,updated_at=clock_timestamp()
 WHERE registration_id=s.registration_id AND environment=p_env RETURNING * INTO s;
 IF eligible AND p_env='live' THEN UPDATE teyza_registration.commerce_selling_entitlements SET ends_at=p_next WHERE payment_id=s.payment_id; END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_selling_projection(s,false));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;
CREATE FUNCTION teyza_registration.commerce_selling_status(p_env text,p_sub text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('non_renewing','cancelled','payment_failed') THEN RETURN false; END IF;
 UPDATE teyza_registration.commerce_selling_subscriptions SET state=p_state,updated_at=clock_timestamp()
 WHERE environment=p_env AND subscription_code=p_sub
 AND (state IN ('scheduled','payment_failed') OR state='non_renewing' AND p_state='cancelled');
 RETURN FOUND;
END $fn$;
REVOKE ALL ON TABLE teyza_registration.commerce_selling_subscriptions,teyza_registration.commerce_selling_renewals FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment;
REVOKE ALL ON FUNCTION teyza_registration.commerce_selling_projection(teyza_registration.commerce_selling_subscriptions,boolean),
 teyza_registration.commerce_selling_claim(text,text,text,text,integer,uuid,text,text,text),
 teyza_registration.commerce_selling_read(text,text,text,text,text,text),
 teyza_registration.commerce_selling_by_provider(text,text,text),
 teyza_registration.commerce_selling_first_paid(text,text,text,timestamptz,text,integer,text,timestamptz),
 teyza_registration.commerce_selling_reserve_setup(text,text),teyza_registration.commerce_selling_finish_setup(text,text,text,timestamptz),
 teyza_registration.commerce_selling_renew(text,text,text,text,text,timestamptz,timestamptz,integer,text),
 teyza_registration.commerce_selling_status(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.commerce_selling_claim(text,text,text,text,integer,uuid,text,text,text),
 teyza_registration.commerce_selling_read(text,text,text,text,text,text),teyza_registration.commerce_selling_by_provider(text,text,text),
 teyza_registration.commerce_selling_first_paid(text,text,text,timestamptz,text,integer,text,timestamptz),
 teyza_registration.commerce_selling_reserve_setup(text,text),teyza_registration.commerce_selling_finish_setup(text,text,text,timestamptz),
 teyza_registration.commerce_selling_renew(text,text,text,text,text,timestamptz,timestamptz,integer,text),
 teyza_registration.commerce_selling_status(text,text,text) TO teyza_commerce_payment;
COMMIT;
