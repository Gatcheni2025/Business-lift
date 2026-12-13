-- Private national shipping foundation. No public route, booking or payment activation.
-- Do not change local R37 constraints, current orders or subscriptions.
BEGIN;
SET LOCAL lock_timeout='8s';
CREATE TABLE teyza_registration.courier_quotes(
 quote_id uuid PRIMARY KEY,
 carrier text NOT NULL CHECK(carrier IN ('courier_guy','paxi')),
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 shopper_uid text NOT NULL CHECK(length(shopper_uid) BETWEEN 1 AND 128),
 fulfilment_fingerprint text NOT NULL CHECK(fulfilment_fingerprint ~ '^[a-f0-9]{64}$'),
 service_code text NOT NULL CHECK(service_code ~ '^[A-Za-z0-9 _-]{1,60}$'),
 currency text NOT NULL DEFAULT 'ZAR' CHECK(currency='ZAR'),
 subtotal_cents integer NOT NULL CHECK(subtotal_cents BETWEEN 1 AND 5000000),
 delivery_fee_cents integer NOT NULL CHECK(delivery_fee_cents BETWEEN 1 AND 5000000),
 total_cents integer GENERATED ALWAYS AS (subtotal_cents+delivery_fee_cents) STORED CHECK(total_cents BETWEEN 10000 AND 5000000),
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 order_id uuid UNIQUE REFERENCES teyza_registration.commerce_orders(order_id) ON DELETE RESTRICT,
 accepted_at timestamptz,
 CHECK(expires_at>issued_at AND expires_at<=issued_at+interval '5 minutes'),
 CHECK((order_id IS NULL AND accepted_at IS NULL) OR
       (order_id IS NOT NULL AND accepted_at IS NOT NULL AND accepted_at>=issued_at AND accepted_at<expires_at))
);
CREATE INDEX courier_quotes_expiry ON teyza_registration.courier_quotes(expires_at) WHERE order_id IS NULL;
CREATE TABLE teyza_registration.courier_shipments(
 order_id uuid PRIMARY KEY REFERENCES teyza_registration.commerce_orders(order_id) ON DELETE RESTRICT,
 quote_id uuid NOT NULL UNIQUE REFERENCES teyza_registration.courier_quotes(quote_id) ON DELETE RESTRICT,
 booking_reference text NOT NULL UNIQUE CHECK(booking_reference ~ '^TZS-[a-f0-9]{32}$'),
 state text NOT NULL DEFAULT 'awaiting_booking' CHECK(state IN ('awaiting_booking','booking_claimed','booking_review','booked','in_transit','delivered','cancelled','returned')),
 provider_shipment_id text CHECK(length(provider_shipment_id) BETWEEN 1 AND 160),
 tracking_reference text CHECK(length(tracking_reference) BETWEEN 1 AND 160),
 carrier_charge_cents integer CHECK(carrier_charge_cents BETWEEN 1 AND 5000000),
 claimed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((provider_shipment_id IS NULL)=(tracking_reference IS NULL)),
 CHECK(state NOT IN ('booked','in_transit','delivered','returned') OR
       (provider_shipment_id IS NOT NULL AND carrier_charge_cents IS NOT NULL AND claimed_at IS NOT NULL))
);
CREATE TABLE teyza_registration.courier_shipment_events(
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES teyza_registration.courier_shipments(order_id) ON DELETE RESTRICT,
 event_fingerprint text NOT NULL CHECK(event_fingerprint ~ '^[a-f0-9]{64}$'),
 status text NOT NULL CHECK(length(status) BETWEEN 1 AND 80),
 occurred_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(order_id,event_fingerprint)
);
-- Fail closed: only a matching, paid card order with exact courier allocation
-- can enter booking. Existing local orders cannot use this national ledger:
-- their existing quote_id belongs to the local quote functions.
CREATE FUNCTION teyza_registration.courier_shipment_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE q teyza_registration.courier_quotes%ROWTYPE;
 o teyza_registration.commerce_orders%ROWTYPE;
 p teyza_registration.shopper_order_payments%ROWTYPE;
BEGIN
 IF TG_OP='INSERT' AND (NEW.state<>'awaiting_booking' OR NEW.claimed_at IS NOT NULL OR NEW.provider_shipment_id IS NOT NULL OR NEW.carrier_charge_cents IS NOT NULL) THEN
  RAISE EXCEPTION 'Shipment must start without a provider booking' USING ERRCODE='23514';
 END IF;
 IF TG_OP='UPDATE' THEN
  IF NEW.order_id IS DISTINCT FROM OLD.order_id OR NEW.quote_id IS DISTINCT FROM OLD.quote_id
     OR NEW.booking_reference IS DISTINCT FROM OLD.booking_reference
     OR (OLD.provider_shipment_id IS NOT NULL AND NEW.provider_shipment_id IS DISTINCT FROM OLD.provider_shipment_id)
     OR (OLD.tracking_reference IS NOT NULL AND NEW.tracking_reference IS DISTINCT FROM OLD.tracking_reference)
     OR (OLD.claimed_at IS NOT NULL AND NEW.claimed_at IS DISTINCT FROM OLD.claimed_at)
     OR (OLD.carrier_charge_cents IS NOT NULL AND NEW.carrier_charge_cents IS DISTINCT FROM OLD.carrier_charge_cents)
  THEN RAISE EXCEPTION 'Shipment identity is immutable' USING ERRCODE='23514'; END IF;
  IF NEW.state IS DISTINCT FROM OLD.state AND NOT NEW.state=ANY(CASE OLD.state
    WHEN 'awaiting_booking' THEN ARRAY['booking_claimed','cancelled']
    WHEN 'booking_claimed' THEN ARRAY['booking_review','booked']
    WHEN 'booking_review' THEN ARRAY['booked','cancelled']
    WHEN 'booked' THEN ARRAY['in_transit','delivered','cancelled','returned']
    WHEN 'in_transit' THEN ARRAY['delivered','returned']
    ELSE ARRAY[]::text[] END)
  THEN RAISE EXCEPTION 'Invalid shipment transition' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT * INTO q FROM teyza_registration.courier_quotes WHERE quote_id=NEW.quote_id FOR SHARE;
 SELECT * INTO o FROM teyza_registration.commerce_orders WHERE order_id=NEW.order_id FOR UPDATE;
 IF q.quote_id IS NULL OR o.order_id IS NULL OR q.order_id IS DISTINCT FROM o.order_id OR q.accepted_at IS NULL
 OR q.registration_id<>o.registration_id OR q.shopper_uid<>o.shopper_uid OR q.subtotal_cents<>o.subtotal_cents
 OR q.delivery_fee_cents<>o.delivery_fee_cents OR q.total_cents<>o.total_cents
 OR o.payment_method<>'card' OR o.quote_id<>encode(sha256(convert_to('courier-v1:'||q.quote_id::text,'UTF8')),'hex')
 THEN RAISE EXCEPTION 'Shipment requires a matching accepted national quote' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' OR (TG_OP='UPDATE' AND OLD.state='awaiting_booking' AND NEW.state='booking_claimed') THEN
  SELECT * INTO p FROM teyza_registration.shopper_order_payments WHERE order_id=o.order_id FOR UPDATE;
  IF o.status NOT IN ('confirmed','preparing') OR NOT o.reserved OR p.order_id IS NULL OR p.environment<>'live'
   OR p.state<>'paid' OR p.amount_cents<>q.total_cents OR p.platform_cents<>q.delivery_fee_cents OR p.fee_bearer<>'subaccount'
  THEN RAISE EXCEPTION 'Shipment requires verified payment and exact carrier allocation' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.state='booking_claimed' AND NEW.claimed_at IS NULL THEN
  RAISE EXCEPTION 'Booking requires a durable claim' USING ERRCODE='23514';
 END IF;
 IF NEW.carrier_charge_cents IS NOT NULL AND NEW.carrier_charge_cents<>q.delivery_fee_cents
 THEN RAISE EXCEPTION 'Carrier charge differs from approved quote; review required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $fn$;
CREATE FUNCTION teyza_registration.courier_quote_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 IF ROW(NEW.quote_id,NEW.carrier,NEW.registration_id,NEW.shopper_uid,NEW.fulfilment_fingerprint,NEW.service_code,NEW.currency,NEW.subtotal_cents,NEW.delivery_fee_cents,NEW.issued_at,NEW.expires_at)
 IS DISTINCT FROM ROW(OLD.quote_id,OLD.carrier,OLD.registration_id,OLD.shopper_uid,OLD.fulfilment_fingerprint,OLD.service_code,OLD.currency,OLD.subtotal_cents,OLD.delivery_fee_cents,OLD.issued_at,OLD.expires_at)
 OR OLD.order_id IS NOT NULL AND (NEW.order_id IS DISTINCT FROM OLD.order_id OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at)
 THEN RAISE EXCEPTION 'Courier quotation is immutable' USING ERRCODE='23514'; END IF;
 IF OLD.order_id IS NULL AND NEW.order_id IS NOT NULL AND (NEW.expires_at<=clock_timestamp() OR NEW.accepted_at>clock_timestamp()) THEN
  RAISE EXCEPTION 'Courier quote expired or invalid' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER courier_quote_guard BEFORE UPDATE ON teyza_registration.courier_quotes
 FOR EACH ROW EXECUTE FUNCTION teyza_registration.courier_quote_guard();
REVOKE ALL ON FUNCTION teyza_registration.courier_quote_guard() FROM PUBLIC;
CREATE TRIGGER courier_shipment_guard BEFORE INSERT OR UPDATE ON teyza_registration.courier_shipments
 FOR EACH ROW EXECUTE FUNCTION teyza_registration.courier_shipment_guard();
REVOKE ALL ON TABLE teyza_registration.courier_quotes,teyza_registration.courier_shipments,teyza_registration.courier_shipment_events
 FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app;
REVOKE ALL ON FUNCTION teyza_registration.courier_shipment_guard() FROM PUBLIC;
DO $verify$ BEGIN
 IF has_table_privilege('teyza_commerce_api','teyza_registration.courier_quotes','INSERT')
 OR has_table_privilege('teyza_commerce_payment','teyza_registration.courier_shipments','INSERT')
 OR has_table_privilege('teyza_staff_app','teyza_registration.courier_shipment_events','INSERT')
 THEN RAISE EXCEPTION 'Courier ledger privilege isolation failed'; END IF;
END $verify$;
COMMIT;
