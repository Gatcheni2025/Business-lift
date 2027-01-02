-- Seven-day R99 selling trial. Apply after 005_selling_subscription.sql.
-- The first card check is a refunded R1 authorization. The R99 plan starts after day 7.
BEGIN;
CREATE TABLE teyza_registration.commerce_selling_trials(
 registration_id text NOT NULL,
 environment text NOT NULL CHECK(environment IN ('test','live')),
 payment_reference text NOT NULL CHECK(payment_reference~'^TZG-[a-f0-9]{32}$'),
 auth_reference text NOT NULL UNIQUE CHECK(auth_reference~'^TZT-[a-f0-9]{32}$'),
 email text NOT NULL CHECK(length(email) BETWEEN 3 AND 254),
 auth_transaction_id text CHECK(auth_transaction_id~'^[0-9]{1,20}$'),
 card_signature text CHECK(card_signature~'^[A-Za-z0-9+/=_-]{8,200}$'),
 authorization_url text CHECK(authorization_url ~ '^https://checkout[.]paystack[.]com/[A-Za-z0-9/_-]+$' AND length(authorization_url)<=300),
 state text NOT NULL CHECK(state IN ('awaiting_card','refund_pending','active','cancelled','converted','grace','paused')),
 started_at timestamptz,
 ends_at timestamptz,
 grace_until timestamptz,
 listing_paused_at timestamptz,
 reminder_sent_at timestamptz,
 start_mail_sent_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(registration_id,environment),
 UNIQUE(environment,email),
 CHECK((state IN ('active','grace','converted','paused'))=(started_at IS NOT NULL AND ends_at IS NOT NULL)),
 CHECK(ends_at IS NULL OR ends_at=started_at+interval '7 days')
);
CREATE UNIQUE INDEX commerce_selling_trial_one_card
 ON teyza_registration.commerce_selling_trials(environment,card_signature)
 WHERE card_signature IS NOT NULL;

CREATE FUNCTION teyza_registration.commerce_selling_trial_eligible(p_reg text,p_env text,p_email text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT NOT EXISTS(
  SELECT 1 FROM teyza_registration.commerce_selling_trials t
  WHERE t.environment=p_env AND (t.registration_id=p_reg OR t.email=lower(btrim(p_email)))
 )
$fn$;

CREATE FUNCTION teyza_registration.commerce_selling_trial_claim(p_ref text,p_env text,p_auth text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE s teyza_registration.commerce_selling_subscriptions%ROWTYPE; t teyza_registration.commerce_selling_trials%ROWTYPE;
BEGIN
 IF p_auth IS NULL OR p_auth!~'^TZT-[a-f0-9]{32}$' THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT sp.* INTO s FROM teyza_registration.commerce_selling_subscriptions sp
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE p.reference=p_ref AND sp.environment=p_env FOR UPDATE OF sp;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 SELECT * INTO t FROM teyza_registration.commerce_selling_trials WHERE registration_id=s.registration_id AND environment=p_env;
 IF FOUND THEN
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('authReference',t.auth_reference,'state',t.state,'authorizationUrl',t.authorization_url,'endsAt',CASE WHEN t.ends_at IS NULL THEN NULL ELSE floor(extract(epoch from t.ends_at)*1000)::bigint END,'created',false));
 END IF;
 IF NOT teyza_registration.commerce_selling_trial_eligible(s.registration_id,p_env,s.email) THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.commerce_selling_trials(registration_id,environment,payment_reference,auth_reference,email,state)
 VALUES(s.registration_id,p_env,p_ref,p_auth,s.email,'awaiting_card') RETURNING * INTO t;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('authReference',t.auth_reference,'state',t.state,'authorizationUrl',t.authorization_url,'endsAt',NULL,'created',true));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;

CREATE FUNCTION teyza_registration.commerce_selling_trial_save_checkout(p_auth text,p_env text,p_url text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 IF p_url IS NULL OR p_url!~'^https://checkout[.]paystack[.]com/[A-Za-z0-9/_-]+$' OR length(p_url)>300 THEN RETURN false; END IF;
 UPDATE teyza_registration.commerce_selling_trials SET authorization_url=p_url,updated_at=clock_timestamp()
 WHERE auth_reference=p_auth AND environment=p_env AND state='awaiting_card';
 RETURN FOUND;
END $fn$;

CREATE FUNCTION teyza_registration.commerce_selling_trial_activate(p_auth text,p_env text,p_tx text,p_signature text,p_started timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE t teyza_registration.commerce_selling_trials%ROWTYPE;
BEGIN
 IF coalesce(p_tx,'')!~'^[0-9]{1,20}$' OR coalesce(p_signature,'')!~'^[A-Za-z0-9+/=_-]{8,200}$' OR p_started IS NULL
 OR p_started>clock_timestamp()+interval '30 seconds' THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO t FROM teyza_registration.commerce_selling_trials WHERE auth_reference=p_auth AND environment=p_env FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 IF t.state IN ('active','grace','converted') THEN
  IF t.auth_transaction_id IS DISTINCT FROM p_tx OR t.card_signature IS DISTINCT FROM p_signature THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',t.state,'endsAt',floor(extract(epoch from t.ends_at)*1000)::bigint,'email',t.email,'paymentReference',t.payment_reference));
 END IF;
 IF t.state<>'refund_pending' THEN RETURN jsonb_build_object('status',409); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.commerce_selling_trials other WHERE other.environment=p_env AND other.card_signature=p_signature AND other.registration_id<>t.registration_id)
 THEN RETURN jsonb_build_object('status',409); END IF;
 UPDATE teyza_registration.commerce_selling_trials SET state='active',auth_transaction_id=p_tx,card_signature=p_signature,
  started_at=p_started,ends_at=p_started+interval '7 days',authorization_url=NULL,updated_at=clock_timestamp()
 WHERE auth_reference=p_auth AND environment=p_env RETURNING * INTO t;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',t.state,'endsAt',floor(extract(epoch from t.ends_at)*1000)::bigint,'email',t.email,'paymentReference',t.payment_reference));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;

CREATE FUNCTION teyza_registration.commerce_selling_trial_mark_refund(p_auth text,p_env text,p_tx text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 UPDATE teyza_registration.commerce_selling_trials SET state='refund_pending',auth_transaction_id=p_tx,updated_at=clock_timestamp()
 WHERE auth_reference=p_auth AND environment=p_env AND state='awaiting_card' AND coalesce(p_tx,'')~'^[0-9]{1,20}$';
 RETURN FOUND;
END $fn$;

CREATE FUNCTION teyza_registration.commerce_selling_trial_cancel(p_uid text,p_ref text,p_env text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE t teyza_registration.commerce_selling_trials%ROWTYPE;
BEGIN
 SELECT tr.* INTO t FROM teyza_registration.commerce_selling_trials tr
 JOIN teyza_registration.commerce_selling_subscriptions s ON s.registration_id=tr.registration_id AND s.environment=tr.environment
 WHERE tr.payment_reference=p_ref AND tr.environment=p_env AND (p_uid='' OR s.owner_uid=p_uid) FOR UPDATE OF tr;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 IF t.state='cancelled' THEN RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','cancelled','charged',false)); END IF;
 IF t.state<>'active' OR t.ends_at<=clock_timestamp() THEN RETURN jsonb_build_object('status',409); END IF;
 UPDATE teyza_registration.commerce_selling_trials SET state='cancelled',listing_paused_at=NULL,updated_at=clock_timestamp()
 WHERE registration_id=t.registration_id AND environment=p_env;
 UPDATE teyza_registration.commerce_selling_subscriptions SET state='cancelled',updated_at=clock_timestamp()
 WHERE registration_id=t.registration_id AND environment=p_env AND state IN ('awaiting_payment','setup_required','creating','scheduled','action_required');
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','cancelled','charged',false,'subscriptionCode',(SELECT subscription_code FROM teyza_registration.commerce_selling_subscriptions WHERE registration_id=t.registration_id AND environment=p_env)));
END $fn$;

CREATE FUNCTION teyza_registration.commerce_selling_trial_grace(p_env text,p_sub text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 UPDATE teyza_registration.commerce_selling_trials t SET state='grace',grace_until=clock_timestamp()+interval '3 days',updated_at=clock_timestamp()
 FROM teyza_registration.commerce_selling_subscriptions s
 WHERE s.environment=p_env AND s.subscription_code=p_sub AND t.registration_id=s.registration_id AND t.environment=s.environment
 AND t.state IN ('active','grace') AND t.ends_at<=clock_timestamp()+interval '1 day';
 RETURN FOUND;
END $fn$;

CREATE FUNCTION teyza_registration.commerce_selling_trial_sweep()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE n integer;
BEGIN
 UPDATE teyza_registration.commerce_selling_trials SET state='paused',listing_paused_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE state='grace' AND grace_until<=clock_timestamp();
 GET DIAGNOSTICS n=ROW_COUNT;
 UPDATE teyza_registration.commerce_selling_trials SET state='converted',updated_at=clock_timestamp()
 WHERE state='active' AND ends_at<=clock_timestamp()
 AND EXISTS(SELECT 1 FROM teyza_registration.commerce_selling_subscriptions s
  WHERE s.registration_id=commerce_selling_trials.registration_id AND s.environment=commerce_selling_trials.environment AND s.last_paid_at IS NOT NULL AND s.last_paid_at>=commerce_selling_trials.ends_at-interval '1 day');
 RETURN n;
END $fn$;

CREATE FUNCTION teyza_registration.commerce_selling_trial_by_auth(p_auth text,p_env text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT coalesce((SELECT jsonb_build_object('status',200,'result',jsonb_build_object('paymentReference',t.payment_reference,'authReference',t.auth_reference,'state',t.state))
 FROM teyza_registration.commerce_selling_trials t WHERE t.auth_reference=p_auth AND t.environment=p_env),jsonb_build_object('status',404))
$fn$;
CREATE FUNCTION teyza_registration.commerce_selling_trial_save_subscription(p_ref text,p_env text,p_sub text,p_next timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 IF p_sub IS NULL OR p_sub!~'^SUB_[A-Za-z0-9]+$' OR p_next IS NULL OR p_next<=clock_timestamp() THEN RETURN false; END IF;
 UPDATE teyza_registration.commerce_selling_subscriptions SET subscription_code=p_sub,next_billing_at=p_next,state='scheduled',updated_at=clock_timestamp()
 WHERE environment=p_env AND payment_id=(SELECT payment_id FROM teyza_registration.commerce_growth_payments WHERE reference=p_ref AND environment=p_env)
 AND state IN ('awaiting_payment','setup_required','creating','action_required','scheduled');
 RETURN FOUND;
END $fn$;
CREATE FUNCTION teyza_registration.commerce_selling_trial_read(p_ref text,p_env text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT coalesce((SELECT jsonb_build_object('status',200,'result',jsonb_build_object(
  'authReference',t.auth_reference,'state',t.state,'authorizationUrl',t.authorization_url,
  'endsAt',CASE WHEN t.ends_at IS NULL THEN NULL ELSE floor(extract(epoch from t.ends_at)*1000)::bigint END,
  'graceUntil',CASE WHEN t.grace_until IS NULL THEN NULL ELSE floor(extract(epoch from t.grace_until)*1000)::bigint END,
  'email',t.email,'paymentReference',t.payment_reference,'eligible',false))
 FROM teyza_registration.commerce_selling_trials t WHERE t.payment_reference=p_ref AND t.environment=p_env),
 jsonb_build_object('status',404))
$fn$;

CREATE OR REPLACE FUNCTION teyza_registration.commerce_listing_active(p_reg text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT EXISTS(SELECT 1 FROM teyza_registration.applications a
 JOIN teyza_registration.public_final_submissions f USING(registration_id)
 JOIN teyza_registration.public_listing_entitlements e USING(registration_id)
 JOIN teyza.accounts u ON u.id=a.owner_id
 WHERE a.registration_id=p_reg AND a.status='approved' AND f.state='approved' AND u.status='active'
 AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text
 AND e.revoked_at IS NULL AND e.starts_at<=statement_timestamp() AND e.ends_at>statement_timestamp())
 AND NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_selling_trials t WHERE t.registration_id=p_reg AND t.listing_paused_at IS NOT NULL)
$fn$;

CREATE OR REPLACE FUNCTION teyza_registration.commerce_selling_active(p_reg text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT teyza_registration.commerce_listing_active(p_reg) AND (
  EXISTS(
   SELECT 1 FROM teyza_registration.commerce_selling_entitlements e
   JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
   WHERE e.registration_id=p_reg AND p.registration_id=p_reg AND p.service='sell'
   AND p.environment='live' AND p.state='paid' AND e.starts_at<=statement_timestamp() AND e.ends_at>statement_timestamp())
  OR EXISTS(
   SELECT 1 FROM teyza_registration.commerce_selling_trials t
   WHERE t.registration_id=p_reg AND t.environment='live' AND t.listing_paused_at IS NULL
   AND ((t.state='active' AND t.ends_at>statement_timestamp()) OR (t.state='grace' AND t.grace_until>statement_timestamp())))
 )
$fn$;

REVOKE ALL ON TABLE teyza_registration.commerce_selling_trials FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.commerce_selling_trial_eligible(text,text,text),
 teyza_registration.commerce_selling_trial_claim(text,text,text),
 teyza_registration.commerce_selling_trial_save_checkout(text,text,text),
 teyza_registration.commerce_selling_trial_activate(text,text,text,text,timestamptz),
 teyza_registration.commerce_selling_trial_mark_refund(text,text,text),
 teyza_registration.commerce_selling_trial_cancel(text,text,text),
 teyza_registration.commerce_selling_trial_grace(text,text),
 teyza_registration.commerce_selling_trial_sweep(),
 teyza_registration.commerce_selling_trial_read(text,text),
 teyza_registration.commerce_selling_trial_by_auth(text,text),
 teyza_registration.commerce_selling_trial_save_subscription(text,text,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.commerce_selling_trial_eligible(text,text,text),
 teyza_registration.commerce_selling_trial_claim(text,text,text),
 teyza_registration.commerce_selling_trial_save_checkout(text,text,text),
 teyza_registration.commerce_selling_trial_activate(text,text,text,text,timestamptz),
 teyza_registration.commerce_selling_trial_mark_refund(text,text,text),
 teyza_registration.commerce_selling_trial_cancel(text,text,text),
 teyza_registration.commerce_selling_trial_grace(text,text),
 teyza_registration.commerce_selling_trial_sweep(),
 teyza_registration.commerce_selling_trial_read(text,text),
 teyza_registration.commerce_selling_trial_by_auth(text,text),
 teyza_registration.commerce_selling_trial_save_subscription(text,text,text,timestamptz) TO teyza_commerce_payment;
COMMIT;
