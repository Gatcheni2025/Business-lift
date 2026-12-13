-- Additive foundation for shopper order payments. No activation, no provider calls.
-- Apply only with the complete merchant/payment runtime release.
BEGIN;
SET LOCAL lock_timeout='8s';
ALTER TABLE teyza_registration.commerce_orders
 ADD COLUMN payment_method text NOT NULL DEFAULT 'cash' CHECK(payment_method IN ('cash','card'));
CREATE TABLE teyza_registration.shopper_order_payments(
 order_id uuid PRIMARY KEY REFERENCES teyza_registration.commerce_orders(order_id) ON DELETE RESTRICT,
 reference text NOT NULL UNIQUE CHECK(reference~'^TZO-[a-f0-9]{32}$'),
 environment text NOT NULL CHECK(environment IN ('test','live')),
 shopper_email text NOT NULL CHECK(length(shopper_email) BETWEEN 3 AND 254),
 amount_cents integer NOT NULL CHECK(amount_cents BETWEEN 1 AND 5000000),
 subaccount text NOT NULL CHECK(subaccount~'^ACCT_[A-Za-z0-9]{1,100}$'),
 subaccount_id bigint NOT NULL CHECK(subaccount_id>0),
 settlement_fingerprint text NOT NULL CHECK(settlement_fingerprint~'^[a-f0-9]{64}$'),
 platform_cents integer NOT NULL CHECK(platform_cents>=0 AND platform_cents<amount_cents),
 fee_bearer text NOT NULL CHECK(fee_bearer IN ('account','subaccount')),
 state text NOT NULL DEFAULT 'initializing' CHECK(state IN ('initializing','pending','payment_failed','review_required','test_paid','paid','refund_review','refunded')),
 checkout_url text CHECK(checkout_url~'^https://checkout\.paystack\.com/[A-Za-z0-9/_-]+$' AND length(checkout_url)<=300),
 provider_transaction_id text CHECK(provider_transaction_id~'^[1-9][0-9]{0,19}$'),
 paid_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(environment,provider_transaction_id),
 CHECK((provider_transaction_id IS NULL)=(paid_at IS NULL)),
 CHECK(state NOT IN ('paid','test_paid','refund_review','refunded') OR provider_transaction_id IS NOT NULL),
 CHECK(state<>'paid' OR environment='live'),
 CHECK(state<>'test_paid' OR environment='test')
);
-- A separately approved fee agreement is necessary before card checkout.
-- No default or silently applied commission. No account can be admitted by this migration.
CREATE TABLE teyza_registration.shopper_card_terms(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.seller_settlement_reviews(registration_id) ON DELETE RESTRICT,
 consent_reference uuid NOT NULL UNIQUE,
 commission_bps integer NOT NULL CHECK(commission_bps BETWEEN 0 AND 9999),
 fee_bearer text NOT NULL CHECK(fee_bearer IN ('account','subaccount')),
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz
);
REVOKE ALL ON TABLE teyza_registration.shopper_order_payments,teyza_registration.shopper_card_terms
 FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app;
-- Readiness is per seller, never inferred from the presence of a bank account.
CREATE FUNCTION teyza_registration.shopper_card_seller_ready(p_reg text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT EXISTS(
  SELECT 1 FROM teyza_registration.seller_settlement_reviews s
  JOIN teyza_registration.shopper_card_terms t USING(registration_id)
  JOIN teyza_registration.applications a USING(registration_id)
  WHERE s.registration_id=p_reg AND s.owner_id=a.owner_id AND a.status='approved'
   AND s.revoked_at IS NULL AND t.revoked_at IS NULL
   AND t.commission_bps=s.commission_bps
   AND teyza_registration.commerce_selling_active(p_reg)
 )
$fn$;
-- Owner-only status: never expose full bank details or provider identifiers.
CREATE FUNCTION teyza_registration.shopper_card_bank_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE reg text; review teyza_registration.seller_settlement_reviews%ROWTYPE;
BEGIN
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO review FROM teyza_registration.seller_settlement_reviews WHERE registration_id=reg;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object(
 'registrationId',reg,'sellingActive',teyza_registration.commerce_selling_active(reg),
 'bankStatus',CASE WHEN review.registration_id IS NULL THEN 'not_submitted'
                   WHEN review.revoked_at IS NOT NULL THEN 'review_required'
                   ELSE 'verified' END,
 'bankLast4',CASE WHEN review.revoked_at IS NULL THEN review.bank_last4 ELSE NULL END,
 'cardPaymentsEligible',teyza_registration.shopper_card_seller_ready(reg)));
END $fn$;
-- Guard at the database boundary, including old seller clients.
CREATE FUNCTION teyza_registration.shopper_card_order_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 IF NEW.payment_method IS DISTINCT FROM OLD.payment_method THEN
  RAISE EXCEPTION 'Order payment method is immutable' USING ERRCODE='23514';
 END IF;
 IF OLD.payment_method='card' AND NEW.status IS DISTINCT FROM OLD.status THEN
  IF NEW.status IN ('preparing','ready','out_for_delivery','completed')
   AND NOT EXISTS(SELECT 1 FROM teyza_registration.shopper_order_payments p
    WHERE p.order_id=OLD.order_id AND p.environment='live' AND p.state='paid'
      AND p.amount_cents=OLD.total_cents)
   THEN RAISE EXCEPTION 'Verified live payment is required' USING ERRCODE='23514'; END IF;
  IF NEW.status='cancelled' THEN
   UPDATE teyza_registration.shopper_order_payments SET state='refund_review',updated_at=clock_timestamp()
   WHERE order_id=OLD.order_id AND state IN ('paid','test_paid');
  END IF;
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER shopper_card_order_guard BEFORE UPDATE ON teyza_registration.commerce_orders
 FOR EACH ROW EXECUTE FUNCTION teyza_registration.shopper_card_order_guard();
-- No direct mutation grants. Only the complete release may create card orders.
REVOKE ALL ON FUNCTION teyza_registration.shopper_card_seller_ready(text),
 teyza_registration.shopper_card_bank_status(text,text,text,text),
 teyza_registration.shopper_card_order_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.shopper_card_seller_ready(text),
 teyza_registration.shopper_card_bank_status(text,text,text,text) TO teyza_commerce_api;
GRANT EXECUTE ON FUNCTION teyza_registration.shopper_card_seller_ready(text) TO teyza_commerce_payment;
COMMIT;
