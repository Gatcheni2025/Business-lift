-- Private operator-reviewed settlement binding; not a payment activation.
-- Raw bank account numbers and identity documents never enter these tables.
BEGIN;
CREATE TABLE teyza_registration.seller_settlement_reviews(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 provider_subaccount text NOT NULL UNIQUE CHECK(provider_subaccount~'^ACCT_[A-Za-z0-9]{1,100}$'),
 provider_id bigint NOT NULL UNIQUE CHECK(provider_id>0),
 provider_fingerprint text NOT NULL UNIQUE CHECK(provider_fingerprint~'^[a-f0-9]{64}$'),
 bank_fingerprint text NOT NULL UNIQUE CHECK(bank_fingerprint~'^[a-f0-9]{64}$'),
 bank_last4 text NOT NULL CHECK(bank_last4~'^[0-9]{4}$'),
 commission_bps integer NOT NULL CHECK(commission_bps BETWEEN 0 AND 10000),
 provider_verified_at timestamptz NOT NULL,
 consent_reference uuid NOT NULL UNIQUE,
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz,
 CHECK(owner_id<>reviewer_id)
);
REVOKE ALL ON TABLE teyza_registration.seller_settlement_reviews FROM PUBLIC,teyza_real_review,teyza_staff_app,teyza_commerce_api,teyza_commerce_payment,teyza_commerce_moderator;

CREATE FUNCTION teyza_registration.seller_settlement_review_record(
 p_reg text,p_code text,p_id bigint,p_fingerprint text,p_bank_fingerprint text,p_last4 text,p_bps integer,
 p_checked timestamptz,p_consent uuid,p_reviewer text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE a teyza_registration.applications%ROWTYPE; who uuid; previous teyza_registration.seller_settlement_reviews%ROWTYPE;
BEGIN
 IF current_user<>'postgres' THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_confirm IS DISTINCT FROM true OR coalesce(p_code,'')!~'^ACCT_[A-Za-z0-9]{1,100}$'
  OR p_id IS NULL OR p_id<=0 OR coalesce(p_fingerprint,'')!~'^[a-f0-9]{64}$'
  OR coalesce(p_bank_fingerprint,'')!~'^[a-f0-9]{64}$' OR coalesce(p_last4,'')!~'^[0-9]{4}$'
  OR p_bps IS NULL OR p_bps NOT BETWEEN 0 AND 10000 OR p_consent IS NULL
  OR p_checked IS NULL OR p_checked<clock_timestamp()-interval '5 minutes' OR p_checked>clock_timestamp()+interval '30 seconds'
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT u.id INTO who FROM teyza.accounts u JOIN teyza.staff_credentials c ON c.account_id=u.id
 WHERE lower(btrim(c.login_email))=lower(btrim(p_reviewer)) AND c.enabled AND u.status='active' AND u.email_verified
 AND EXISTS(SELECT 1 FROM teyza.staff_assignments f WHERE f.account_id=u.id AND f.role='admin' AND f.status='active');
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=p_reg FOR UPDATE;
 IF NOT FOUND OR a.owner_id=who OR NOT teyza_registration.commerce_listing_active(p_reg)
 OR NOT teyza_registration.commerce_selling_active(p_reg)
 OR EXISTS(SELECT 1 FROM teyza_registration.owner_intake o JOIN teyza_registration.public_final_submissions f USING(intake_id)
   JOIN teyza.accounts u ON u.id=who WHERE f.registration_id=p_reg AND lower(btrim(o.verified_email))=lower(btrim(u.email)))
 THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO previous FROM teyza_registration.seller_settlement_reviews WHERE registration_id=p_reg;
 IF FOUND THEN
  IF previous.revoked_at IS NOT NULL OR previous.owner_id<>a.owner_id OR previous.provider_subaccount<>p_code
   OR previous.provider_id<>p_id OR previous.provider_fingerprint<>p_fingerprint OR previous.bank_fingerprint<>p_bank_fingerprint
   OR previous.bank_last4<>p_last4 OR previous.commission_bps<>p_bps OR previous.consent_reference<>p_consent
  THEN RETURN jsonb_build_object('status',409); END IF;
  -- Repetition is read-only. A changed account always needs a new reviewed
  -- migration, never an overwrite of an existing payout destination.
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','reviewed','created',false,'cardCheckoutEnabled',false));
 END IF;
 INSERT INTO teyza_registration.seller_settlement_reviews(registration_id,owner_id,provider_subaccount,provider_id,
  provider_fingerprint,bank_fingerprint,bank_last4,commission_bps,provider_verified_at,consent_reference,reviewer_id)
 VALUES(p_reg,a.owner_id,p_code,p_id,p_fingerprint,p_bank_fingerprint,p_last4,p_bps,p_checked,p_consent,who);
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','reviewed','created',true,'cardCheckoutEnabled',false));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.seller_settlement_review_record(text,text,bigint,text,text,text,integer,timestamptz,uuid,text,boolean) FROM PUBLIC,teyza_real_review,teyza_staff_app,teyza_commerce_api,teyza_commerce_payment,teyza_commerce_moderator;
COMMIT;
