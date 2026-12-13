-- Seller settlement review, explicit policy consent, durable provider claims.
-- No default fee policy. No charges or provider operations are triggered by migration.
BEGIN;
CREATE ROLE teyza_seller_bank_reviewer LOGIN NOINHERIT;
CREATE ROLE teyza_seller_bank_api LOGIN NOINHERIT;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_seller_bank_reviewer,teyza_seller_bank_api;
CREATE TABLE teyza_registration.seller_settlement_policy(
 policy_id uuid PRIMARY KEY,
 commission_bps integer NOT NULL CHECK(commission_bps BETWEEN 0 AND 9999),
 fee_bearer text NOT NULL CHECK(fee_bearer IN ('account','subaccount')),
 validation_fee_cents integer NOT NULL CHECK(validation_fee_cents BETWEEN 0 AND 300),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 retired_at timestamptz
);
CREATE UNIQUE INDEX seller_settlement_one_policy ON teyza_registration.seller_settlement_policy((true)) WHERE retired_at IS NULL;
CREATE TABLE teyza_registration.seller_bank_terms_consent(
 request_id uuid PRIMARY KEY REFERENCES teyza_registration.seller_bank_intake(request_id) ON DELETE RESTRICT,
 policy_id uuid NOT NULL REFERENCES teyza_registration.seller_settlement_policy(policy_id),
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id),
 consented_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE teyza_registration.seller_settlement_attempts(
 request_id uuid PRIMARY KEY REFERENCES teyza_registration.seller_bank_intake(request_id),
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id),
 state text NOT NULL CHECK(state IN ('validation_claimed','validation_passed','validation_failed','subaccount_claimed','provider_review_required','linked','review_required')),
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id),
 provider_code text UNIQUE CHECK(provider_code~'^ACCT_[A-Za-z0-9]{1,100}$'),
 provider_id bigint UNIQUE CHECK(provider_id>0),
 validation_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((provider_code IS NULL)=(provider_id IS NULL)),
 CHECK(state NOT IN ('provider_review_required','linked') OR provider_code IS NOT NULL)
);
CREATE UNIQUE INDEX seller_settlement_one_unresolved ON teyza_registration.seller_settlement_attempts(registration_id)
 WHERE state NOT IN ('validation_failed','linked');
CREATE TABLE teyza_registration.seller_settlement_audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 request_id uuid NOT NULL REFERENCES teyza_registration.seller_bank_intake(request_id),
 actor uuid NOT NULL REFERENCES teyza.accounts(id),
 operation text NOT NULL CHECK(operation IN ('validation_claimed','validation_passed','validation_failed','subaccount_claimed','provider_review_required','linked','rejected','review_required')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE teyza_registration.seller_settlement_policy,teyza_registration.seller_bank_terms_consent,
 teyza_registration.seller_settlement_attempts,teyza_registration.seller_settlement_audit FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app,teyza_seller_bank_reviewer,teyza_seller_bank_api;

CREATE FUNCTION teyza_registration.seller_bank_policy(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE reg text; policy jsonb;
BEGIN
 reg:=commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT jsonb_build_object('id',policy_id,'commissionBps',commission_bps,'feeBearer',fee_bearer,'validationFeeCents',validation_fee_cents)
 INTO policy FROM seller_settlement_policy WHERE retired_at IS NULL;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'policy',policy));
END $fn$;
CREATE FUNCTION teyza_registration.seller_bank_submit_v2(p_uid text,p_provider text,p_subject text,p_email text,p_reg text,p_request uuid,p_bank text,p_last4 text,p_sealed bytea,p_hash text,p_policy uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE r jsonb; own uuid; old uuid;
BEGIN
 PERFORM 1 FROM seller_settlement_policy WHERE policy_id=p_policy AND retired_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT policy_id INTO old FROM seller_bank_terms_consent WHERE request_id=p_request;
 IF FOUND AND old<>p_policy THEN RETURN jsonb_build_object('status',409); END IF;
 IF EXISTS(SELECT 1 FROM seller_settlement_attempts WHERE registration_id=p_reg AND state NOT IN ('validation_failed','linked')) THEN
  RETURN jsonb_build_object('status',409); END IF;
 r:=seller_bank_submit(p_uid,p_provider,p_subject,p_email,p_reg,p_request,p_bank,p_last4,p_sealed,p_hash);
 IF r->>'status'<>'200' THEN RETURN r; END IF;
 SELECT owner_id INTO own FROM seller_bank_intake WHERE request_id=p_request AND registration_id=p_reg;
 IF NOT FOUND THEN RAISE EXCEPTION 'Bank consent consistency error'; END IF;
 INSERT INTO seller_bank_terms_consent(request_id,policy_id,owner_id) VALUES(p_request,p_policy,own) ON CONFLICT(request_id) DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM seller_bank_terms_consent WHERE request_id=p_request AND policy_id=p_policy AND owner_id=own)
 THEN RAISE EXCEPTION 'Bank consent consistency error'; END IF;
 RETURN r;
END $fn$;

-- Private reviewer only. Existing session/role checks are reused, including
-- prohibition on self-review and review by another account with the owner's email.
CREATE FUNCTION teyza_registration.seller_bank_review_actor(p_token bytea,p_request uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE u record; b seller_bank_intake%ROWTYPE;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR u.actor_role IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO b FROM seller_bank_intake WHERE request_id=p_request;
 IF NOT FOUND OR b.owner_id=u.actor OR EXISTS(
  SELECT 1 FROM owner_intake i JOIN public_final_submissions f USING(intake_id)
   JOIN teyza.accounts a ON a.id=u.actor
   WHERE f.registration_id=b.registration_id AND lower(btrim(i.verified_email))=lower(btrim(a.email)))
 THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN u.actor;
END $fn$;
CREATE FUNCTION teyza_registration.seller_bank_review_queue(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE u record;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR u.actor_role IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Access denied' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT jsonb_agg(to_jsonb(q)) FROM(
 SELECT b.request_id,b.registration_id,a.record#>>'{business,name}' AS business,b.bank_code,b.bank_last4,
 b.state AS bank_state,coalesce(t.state,'pending_review') AS review_state,t.provider_code,
 p.commission_bps,p.fee_bearer,p.validation_fee_cents,b.created_at,b.expires_at,
 commerce_selling_active(b.registration_id) AS selling_active,
 b.owner_id<>u.actor AS can_review
 FROM seller_bank_intake b JOIN applications a USING(registration_id)
 LEFT JOIN seller_settlement_attempts t USING(request_id)
 LEFT JOIN seller_bank_terms_consent c USING(request_id)
 LEFT JOIN seller_settlement_policy p USING(policy_id)
 WHERE b.state='pending_review' AND (b.expires_at>clock_timestamp() OR t.request_id IS NOT NULL)
 ORDER BY b.created_at,b.request_id LIMIT 200) q),'[]'::jsonb);
END $fn$;
CREATE FUNCTION teyza_registration.seller_bank_review_claim(p_token bytea,p_request uuid,p_action text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; b seller_bank_intake%ROWTYPE; a applications%ROWTYPE; t seller_settlement_attempts%ROWTYPE; p seller_settlement_policy%ROWTYPE; next_state text;
BEGIN
 who:=seller_bank_review_actor(p_token,p_request);
 IF p_confirm IS DISTINCT FROM true OR p_action NOT IN ('validate','create','link','reject') THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO b FROM seller_bank_intake WHERE request_id=p_request;
 SELECT * INTO a FROM applications WHERE registration_id=b.registration_id FOR UPDATE;
 SELECT * INTO b FROM seller_bank_intake WHERE request_id=p_request FOR UPDATE;
 IF b.state<>'pending_review' OR b.sealed_details IS NULL OR a.owner_id<>b.owner_id OR a.status<>'approved'
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO t FROM seller_settlement_attempts WHERE request_id=p_request FOR UPDATE;
 SELECT pol.* INTO p FROM seller_bank_terms_consent c JOIN seller_settlement_policy pol USING(policy_id)
 WHERE c.request_id=p_request AND c.owner_id=b.owner_id;
 IF p_action='reject' THEN
  IF t.request_id IS NOT NULL THEN RETURN jsonb_build_object('status',409); END IF;
  UPDATE seller_bank_intake SET state='rejected',sealed_details=NULL,reviewed_at=clock_timestamp() WHERE request_id=p_request;
  INSERT INTO seller_settlement_audit(request_id,actor,operation) VALUES(p_request,who,'rejected');
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','rejected'));
 END IF;
 IF p.policy_id IS NULL OR NOT commerce_selling_active(b.registration_id)
  OR EXISTS(SELECT 1 FROM seller_settlement_reviews WHERE registration_id=b.registration_id)
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_action='validate' THEN
  IF t.request_id IS NOT NULL OR b.expires_at<=clock_timestamp() OR p.retired_at IS NOT NULL THEN RETURN jsonb_build_object('status',409); END IF;
  INSERT INTO seller_settlement_attempts(request_id,registration_id,state,reviewer_id)
  VALUES(p_request,b.registration_id,'validation_claimed',who) RETURNING * INTO t;
  next_state:='validation_claimed';
 ELSIF p_action='create' THEN
  IF t.state IS DISTINCT FROM 'validation_passed' OR t.validation_at<clock_timestamp()-interval '7 days' OR p.retired_at IS NOT NULL
  THEN RETURN jsonb_build_object('status',409); END IF;
  UPDATE seller_settlement_attempts SET state='subaccount_claimed',reviewer_id=who,updated_at=clock_timestamp()
  WHERE request_id=p_request RETURNING * INTO t;
  next_state:='subaccount_claimed';
 ELSE
  IF t.state IS DISTINCT FROM 'provider_review_required' THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 -- Preserve evidence while a provider request is unresolved. No automatic new claim.
 UPDATE seller_bank_intake SET expires_at=greatest(expires_at,clock_timestamp()+interval '30 days') WHERE request_id=p_request;
 IF next_state IS NOT NULL THEN INSERT INTO seller_settlement_audit(request_id,actor,operation) VALUES(p_request,who,next_state); END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('requestId',p_request,'registrationId',b.registration_id,
 'ownerId',b.owner_id,'reviewerId',who,'businessName',a.record#>>'{business,name}',
 'termsConsentReference',p_request,'policyId',p.policy_id,'commissionBps',p.commission_bps,'feeBearer',p.fee_bearer,'validationFeeCents',p.validation_fee_cents,
 'bankCode',b.bank_code,'bankLast4',b.bank_last4,'sealed',encode(b.sealed_details,'base64'),
 'state',t.state,'providerCode',t.provider_code,'providerId',t.provider_id));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;
CREATE FUNCTION teyza_registration.seller_bank_review_result(p_token bytea,p_request uuid,p_state text,p_code text,p_id bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE who uuid; t seller_settlement_attempts%ROWTYPE;
BEGIN
 who:=seller_bank_review_actor(p_token,p_request);
 SELECT * INTO t FROM seller_settlement_attempts WHERE request_id=p_request FOR UPDATE;
 IF NOT FOUND OR t.reviewer_id<>who THEN RETURN false; END IF;
 IF t.state='validation_claimed' AND p_state IN ('validation_passed','validation_failed','review_required') AND p_code IS NULL AND p_id IS NULL THEN
  UPDATE seller_settlement_attempts SET state=p_state,validation_at=CASE WHEN p_state='validation_passed' THEN clock_timestamp() ELSE NULL END,updated_at=clock_timestamp() WHERE request_id=p_request;
  IF p_state='validation_failed' THEN UPDATE seller_bank_intake SET state='rejected',sealed_details=NULL,reviewed_at=clock_timestamp() WHERE request_id=p_request; END IF;
 ELSIF t.state='subaccount_claimed' AND p_state='provider_review_required' AND p_code~'^ACCT_[A-Za-z0-9]{1,100}$' AND p_id>0 THEN
  UPDATE seller_settlement_attempts SET state=p_state,provider_code=p_code,provider_id=p_id,updated_at=clock_timestamp() WHERE request_id=p_request;
 ELSE RETURN false; END IF;
 INSERT INTO seller_settlement_audit(request_id,actor,operation) VALUES(p_request,who,p_state);
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $fn$;
-- Link only a provider-confirmed destination. The trusted isolated reviewer
-- independently computes the exact existing provider and bank fingerprints.
CREATE FUNCTION teyza_registration.seller_bank_review_link(p_token bytea,p_request uuid,p_code text,p_id bigint,p_fp text,p_bank_fp text,p_last4 text,p_bps integer,p_checked timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; b seller_bank_intake%ROWTYPE; t seller_settlement_attempts%ROWTYPE; p seller_settlement_policy%ROWTYPE; reviewer text; result jsonb;
BEGIN
 who:=seller_bank_review_actor(p_token,p_request);
 SELECT * INTO b FROM seller_bank_intake WHERE request_id=p_request FOR UPDATE;
 SELECT * INTO t FROM seller_settlement_attempts WHERE request_id=p_request FOR UPDATE;
 SELECT pol.* INTO p FROM seller_bank_terms_consent c JOIN seller_settlement_policy pol USING(policy_id) WHERE c.request_id=p_request AND c.owner_id=b.owner_id;
 IF b.state<>'pending_review' OR t.state IS DISTINCT FROM 'provider_review_required' OR p.policy_id IS NULL
 OR p.retired_at IS NOT NULL OR t.provider_code IS DISTINCT FROM p_code OR t.provider_id IS DISTINCT FROM p_id
 OR b.bank_last4 IS DISTINCT FROM p_last4 OR p.commission_bps IS DISTINCT FROM p_bps THEN RETURN false; END IF;
 SELECT login_email INTO reviewer FROM teyza.staff_credentials WHERE account_id=who AND enabled;
 IF reviewer IS NULL THEN RETURN false; END IF;
 result:=seller_settlement_review_record(b.registration_id,p_code,p_id,p_fp,p_bank_fp,p_last4,p_bps,p_checked,p_request,reviewer,true);
 IF result->>'status' IS DISTINCT FROM '200' THEN RETURN false; END IF;
 INSERT INTO shopper_card_terms(registration_id,consent_reference,commission_bps,fee_bearer)
 VALUES(b.registration_id,p_request,p.commission_bps,p.fee_bearer);
 UPDATE seller_bank_intake SET state='verified',sealed_details=NULL,reviewed_at=clock_timestamp() WHERE request_id=p_request;
 UPDATE seller_settlement_attempts SET state='linked',reviewer_id=who,updated_at=clock_timestamp() WHERE request_id=p_request;
 INSERT INTO seller_settlement_audit(request_id,actor,operation) VALUES(p_request,who,'linked');
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $fn$;
-- Do not discard evidence for an unresolved provider operation. Root cleanup only.
CREATE OR REPLACE FUNCTION teyza_registration.seller_bank_purge_expired()
RETURNS integer LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE n integer;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'Access denied'; END IF;
 UPDATE seller_bank_intake b SET state='expired',sealed_details=NULL WHERE state='pending_review' AND expires_at<=clock_timestamp()
 AND NOT EXISTS(SELECT 1 FROM seller_settlement_attempts t WHERE t.request_id=b.request_id AND t.state NOT IN ('linked','validation_failed'));
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.seller_bank_policy(text,text,text,text),
 teyza_registration.seller_bank_submit_v2(text,text,text,text,text,uuid,text,text,bytea,text,uuid),
 teyza_registration.seller_bank_review_actor(bytea,uuid),teyza_registration.seller_bank_review_queue(bytea),
 teyza_registration.seller_bank_review_claim(bytea,uuid,text,boolean),
 teyza_registration.seller_bank_review_result(bytea,uuid,text,text,bigint),
 teyza_registration.seller_bank_review_link(bytea,uuid,text,bigint,text,text,text,integer,timestamptz) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION teyza_registration.seller_bank_submit(text,text,text,text,text,uuid,text,text,bytea,text) FROM teyza_commerce_payment;
GRANT EXECUTE ON FUNCTION teyza_registration.seller_bank_policy(text,text,text,text),
 teyza_registration.seller_bank_submit_v2(text,text,text,text,text,uuid,text,text,bytea,text,uuid),
 teyza_registration.shopper_card_bank_status(text,text,text,text) TO teyza_seller_bank_api;
GRANT EXECUTE ON FUNCTION teyza_registration.seller_bank_review_queue(bytea),
 teyza_registration.seller_bank_review_claim(bytea,uuid,text,boolean),
 teyza_registration.seller_bank_review_result(bytea,uuid,text,text,bigint),
 teyza_registration.seller_bank_review_link(bytea,uuid,text,bigint,text,text,text,integer,timestamptz) TO teyza_seller_bank_reviewer;
COMMIT;
