-- Owner-authenticated encrypted bank intake. No bank validation charges or subaccount creation.
BEGIN;
CREATE TABLE teyza_registration.seller_bank_intake(
 request_id uuid PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id),
 bank_code text NOT NULL CHECK(bank_code~'^[0-9]{3,12}$'),
 bank_last4 text NOT NULL CHECK(bank_last4~'^[0-9]{4}$'),
 sealed_details bytea CHECK(octet_length(sealed_details) BETWEEN 32 AND 8192),
 request_fingerprint text NOT NULL CHECK(request_fingerprint~'^[a-f0-9]{64}$'),
 state text NOT NULL DEFAULT 'pending_review' CHECK(state IN ('pending_review','rejected','verified','expired')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '7 days'),
 reviewed_at timestamptz,
 CHECK((state='pending_review')=(sealed_details IS NOT NULL))
);
CREATE UNIQUE INDEX seller_bank_one_pending ON teyza_registration.seller_bank_intake(registration_id) WHERE state='pending_review';
REVOKE ALL ON TABLE teyza_registration.seller_bank_intake FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app;
CREATE FUNCTION teyza_registration.seller_bank_submit(p_uid text,p_provider text,p_subject text,p_email text,p_reg text,p_request uuid,p_bank text,p_last4 text,p_sealed bytea,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE reg text; own uuid; old teyza_registration.seller_bank_intake%ROWTYPE;
BEGIN
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL OR reg IS DISTINCT FROM p_reg OR NOT teyza_registration.commerce_listing_active(reg) THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_request IS NULL OR coalesce(p_bank,'')!~'^[0-9]{3,12}$' OR coalesce(p_last4,'')!~'^[0-9]{4}$'
 OR p_sealed IS NULL OR octet_length(p_sealed) NOT BETWEEN 32 AND 8192 OR coalesce(p_hash,'')!~'^[a-f0-9]{64}$'
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT owner_id INTO own FROM teyza_registration.applications WHERE registration_id=reg AND status='approved' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.seller_settlement_reviews WHERE registration_id=reg) THEN
  RETURN jsonb_build_object('status',409); END IF;
 UPDATE teyza_registration.seller_bank_intake SET state='expired',sealed_details=NULL
 WHERE registration_id=reg AND state='pending_review' AND expires_at<=clock_timestamp();
 SELECT * INTO old FROM teyza_registration.seller_bank_intake WHERE request_id=p_request;
 IF FOUND THEN
  IF old.registration_id<>reg OR old.owner_id<>own OR old.request_fingerprint<>p_hash THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'bankStatus',old.state,'bankLast4',old.bank_last4)); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.seller_bank_intake WHERE registration_id=reg AND state='pending_review') THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.seller_bank_intake(request_id,registration_id,owner_id,bank_code,bank_last4,sealed_details,request_fingerprint)
 VALUES(p_request,reg,own,p_bank,p_last4,p_sealed,p_hash);
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'bankStatus','pending_review','bankLast4',p_last4));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.shopper_card_bank_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE reg text; review teyza_registration.seller_settlement_reviews%ROWTYPE; b teyza_registration.seller_bank_intake%ROWTYPE;
BEGIN
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO review FROM teyza_registration.seller_settlement_reviews WHERE registration_id=reg;
 SELECT * INTO b FROM teyza_registration.seller_bank_intake WHERE registration_id=reg ORDER BY created_at DESC LIMIT 1;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object(
 'registrationId',reg,'sellingActive',teyza_registration.commerce_selling_active(reg),
 'bankStatus',CASE WHEN review.registration_id IS NOT NULL THEN CASE WHEN review.revoked_at IS NOT NULL THEN 'review_required' ELSE 'verified' END
  WHEN b.state='pending_review' AND b.expires_at<=clock_timestamp() THEN 'expired'
  ELSE coalesce(b.state,'not_submitted') END,
 'bankLast4',CASE WHEN review.registration_id IS NOT NULL THEN review.bank_last4 ELSE b.bank_last4 END,
 'cardPaymentsEligible',teyza_registration.shopper_card_seller_ready(reg)));
END $fn$;
-- Only a private operator may expire or inspect encrypted evidence until the separate Admin review service is installed.
CREATE FUNCTION teyza_registration.seller_bank_purge_expired()
RETURNS integer LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE n integer;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'Access denied'; END IF;
 UPDATE teyza_registration.seller_bank_intake SET state='expired',sealed_details=NULL WHERE state='pending_review' AND expires_at<=clock_timestamp();
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.seller_bank_submit(text,text,text,text,text,uuid,text,text,bytea,text),
 teyza_registration.seller_bank_purge_expired() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.seller_bank_submit(text,text,text,text,text,uuid,text,text,bytea,text),
 teyza_registration.shopper_card_bank_status(text,text,text,text) TO teyza_commerce_payment;
COMMIT;
