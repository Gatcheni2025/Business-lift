-- Disposable synthetic database only. Exact table definitions copied from commerce 002,003,009,021.
CREATE SCHEMA teyza;
CREATE SCHEMA teyza_registration;
CREATE ROLE teyza_commerce_api;
CREATE ROLE teyza_commerce_payment;
CREATE ROLE teyza_staff_app;
CREATE TABLE teyza.accounts(id uuid PRIMARY KEY);
CREATE TABLE teyza_registration.applications(registration_id text PRIMARY KEY,owner_id uuid REFERENCES teyza.accounts(id),status text NOT NULL,record jsonb NOT NULL);
CREATE TABLE teyza_registration.commerce_products(
 product_id uuid PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 120),
 category text NOT NULL CHECK(length(btrim(category)) BETWEEN 1 AND 80),
 price_cents integer NOT NULL CHECK(price_cents BETWEEN 1 AND 5000000),
 stock integer NOT NULL CHECK(stock BETWEEN 0 AND 1000000),
 published boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1 CHECK(revision BETWEEN 1 AND 1000000000),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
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
CREATE TABLE teyza_registration.commerce_orders(
 order_id uuid PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 shopper_uid text NOT NULL CHECK(length(shopper_uid) BETWEEN 1 AND 128),
 request_id text NOT NULL CHECK(request_id ~ '^[A-Za-z0-9_-]{1,100}$'),
 request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
 quote_id text NOT NULL CHECK(quote_id ~ '^[a-f0-9]{64}$'),
 mode text NOT NULL CHECK(mode IN ('collection','delivery')),
 address text NOT NULL CHECK(length(address)<=300),
 phone text NOT NULL CHECK(length(phone) BETWEEN 9 AND 25),
 delivery_lat double precision,
 delivery_lon double precision,
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 40),
 subtotal_cents integer NOT NULL CHECK(subtotal_cents BETWEEN 1 AND 5000000),
 delivery_fee_cents integer NOT NULL CHECK(delivery_fee_cents=CASE mode WHEN 'delivery' THEN 3700 ELSE 0 END),
 total_cents integer NOT NULL CHECK(total_cents=subtotal_cents+delivery_fee_cents AND total_cents<=5000000),
 status text NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','confirmed','preparing','ready','out_for_delivery','completed','cancelled')),
 reserved boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(shopper_uid,request_id),
 CHECK((mode='collection' AND address='' AND delivery_lat IS NULL AND delivery_lon IS NULL) OR
  (mode='delivery' AND length(btrim(address))>=8 AND delivery_lat IS NOT NULL AND delivery_lon IS NOT NULL AND delivery_lat BETWEEN -35 AND -22 AND delivery_lon BETWEEN 16 AND 34)),
 CHECK(reserved=(status IN ('confirmed','preparing','ready','out_for_delivery')))
);
CREATE TABLE teyza_registration.commerce_order_events(
 order_id uuid NOT NULL REFERENCES teyza_registration.commerce_orders(order_id) ON DELETE RESTRICT,
 status text NOT NULL CHECK(status IN ('requested','confirmed','preparing','ready','out_for_delivery','completed','cancelled')),
 actor_kind text NOT NULL CHECK(actor_kind IN ('shopper','seller')),
 actor_uid text NOT NULL CHECK(length(actor_uid) BETWEEN 1 AND 128),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(order_id,status)
);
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
CREATE TABLE teyza_registration.shopper_card_terms(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.seller_settlement_reviews(registration_id) ON DELETE RESTRICT,
 consent_reference uuid NOT NULL UNIQUE,
 commission_bps integer NOT NULL CHECK(commission_bps BETWEEN 0 AND 9999),
 fee_bearer text NOT NULL CHECK(fee_bearer IN ('account','subaccount')),
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_at timestamptz
);
ALTER TABLE teyza_registration.commerce_orders ADD COLUMN payment_method text NOT NULL DEFAULT 'cash' CHECK(payment_method IN ('cash','card'));
CREATE FUNCTION teyza_registration.shopper_card_release_ready() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION teyza_registration.commerce_selling_active(text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION teyza_registration.shopper_card_minimum_met(bigint) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce($1>=10000,false) $$;
CREATE FUNCTION teyza_registration.shopper_card_seller_ready(p_reg text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT teyza_registration.shopper_card_release_ready() AND EXISTS(
  SELECT 1 FROM teyza_registration.seller_settlement_reviews s
  JOIN teyza_registration.shopper_card_terms t USING(registration_id)
  JOIN teyza_registration.applications a USING(registration_id)
  WHERE s.registration_id=p_reg AND s.owner_id=a.owner_id AND a.status='approved'
   AND s.revoked_at IS NULL AND t.revoked_at IS NULL AND t.commission_bps=s.commission_bps
   AND teyza_registration.commerce_selling_active(p_reg))
$fn$;
CREATE FUNCTION teyza_registration.commerce_order_projection(o teyza_registration.commerce_orders)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT jsonb_build_object('id',o.order_id,'shopId',o.registration_id,'ownerUid',o.registration_id,
  'shopName',a.record#>>'{business,name}','shopperName','Customer','mode',o.mode,'address',o.address,'phone',o.phone,
  'items',o.items,'subtotalCents',o.subtotal_cents,'deliveryFeeCents',o.delivery_fee_cents,'totalCents',o.total_cents,
  'currency','ZAR','paymentMethod',CASE o.payment_method WHEN 'card' THEN 'card_online' ELSE 'cash' END,
  'paymentStatus',CASE WHEN o.payment_method='cash' THEN 'arrange_with_shop'
    WHEN p.state IN ('initializing','pending') THEN 'checkout_pending'
    ELSE coalesce(p.state,'awaiting_payment') END,
  'paymentReference',p.reference,'paymentCheckoutReady',coalesce(p.checkout_url IS NOT NULL AND p.state IN ('pending','payment_failed'),false),
  'orderType','retail','status',o.status,
  'createdAt',floor(extract(epoch from o.created_at)*1000)::bigint,'updatedAt',floor(extract(epoch from o.updated_at)*1000)::bigint)
 FROM teyza_registration.applications a LEFT JOIN teyza_registration.shopper_order_payments p ON p.order_id=o.order_id WHERE a.registration_id=o.registration_id
$fn$;
CREATE FUNCTION teyza_registration.shopper_card_payment_projection(p teyza_registration.shopper_order_payments,o teyza_registration.commerce_orders,claimed boolean)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT jsonb_build_object('orderId',o.order_id,'registrationId',o.registration_id,'reference',p.reference,
 'environment',p.environment,'email',p.shopper_email,'amountCents',p.amount_cents,'currency','ZAR',
 'subaccount',p.subaccount,'subaccountId',p.subaccount_id,'settlementFingerprint',p.settlement_fingerprint,
 'platformCents',p.platform_cents,'feeBearer',p.fee_bearer,'state',p.state,'checkoutUrl',p.checkout_url,
 'orderStatus',o.status,'stockReserved',o.reserved,'sellerVerified',teyza_registration.shopper_card_seller_ready(o.registration_id),
 'initializationClaimed',claimed)
$fn$;
