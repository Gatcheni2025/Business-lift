
BEGIN;

CREATE SCHEMA IF NOT EXISTS teyza_supplier_commerce;

REVOKE ALL ON SCHEMA teyza_supplier_commerce FROM PUBLIC;

CREATE TABLE IF NOT EXISTS
teyza_supplier_commerce.settings (
    id integer PRIMARY KEY CHECK (id = 1),
    checkout_enabled boolean NOT NULL DEFAULT false,
    live_payments_enabled boolean NOT NULL DEFAULT false,
    fulfilment_enabled boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO teyza_supplier_commerce.settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS
teyza_supplier_commerce.quotes (
    quote_id uuid PRIMARY KEY,
    shopper_uid text NOT NULL,
    postal_code text NOT NULL,
    items jsonb NOT NULL,
    subtotal_cents bigint NOT NULL CHECK (subtotal_cents >= 0),
    shipping_cents bigint NOT NULL CHECK (shipping_cents >= 0),
    import_cents bigint NOT NULL CHECK (import_cents >= 0),
    total_cents bigint NOT NULL CHECK (
      total_cents = subtotal_cents + shipping_cents + import_cents
    ),
    currency text NOT NULL DEFAULT 'ZAR'
      CHECK (currency = 'ZAR'),
    estimated_arrival_from date NOT NULL,
    estimated_arrival_to date NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    CHECK (expires_at > created_at),
    CHECK (estimated_arrival_to >= estimated_arrival_from)
);

CREATE TABLE IF NOT EXISTS
teyza_supplier_commerce.orders (
    order_id uuid PRIMARY KEY,
    quote_id uuid NOT NULL UNIQUE REFERENCES
      teyza_supplier_commerce.quotes(quote_id),
    shopper_uid text NOT NULL,
    request_id text NOT NULL,
    delivery_address jsonb NOT NULL,
    total_cents bigint NOT NULL CHECK (total_cents > 0),
    currency text NOT NULL DEFAULT 'ZAR'
      CHECK (currency = 'ZAR'),
    status text NOT NULL DEFAULT 'awaiting_payment',
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(shopper_uid,request_id)
);

CREATE TABLE IF NOT EXISTS
teyza_supplier_commerce.payments (
    payment_id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES
      teyza_supplier_commerce.orders(order_id),
    reference text NOT NULL UNIQUE,
    environment text NOT NULL
      CHECK (environment IN ('test','live')),
    amount_cents bigint NOT NULL CHECK (amount_cents > 0),
    currency text NOT NULL DEFAULT 'ZAR'
      CHECK (currency = 'ZAR'),
    state text NOT NULL DEFAULT 'pending',
    provider_transaction_id text UNIQUE,
    verified_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS
teyza_supplier_commerce.fulfilment_jobs (
    job_id uuid PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES
      teyza_supplier_commerce.orders(order_id),
    supplier text NOT NULL,
    idempotency_key text NOT NULL UNIQUE,
    supplier_order_id text,
    state text NOT NULL DEFAULT 'pending',
    tracking_number text,
    attempts integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(order_id,supplier)
);

CREATE TABLE IF NOT EXISTS
teyza_supplier_commerce.order_events (
    event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    order_id uuid NOT NULL REFERENCES
      teyza_supplier_commerce.orders(order_id),
    event_type text NOT NULL,
    details jsonb NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS
teyza_supplier_commerce.refunds (
    refund_id uuid PRIMARY KEY,
    payment_id uuid NOT NULL REFERENCES
      teyza_supplier_commerce.payments(payment_id),
    request_reference text NOT NULL UNIQUE,
    amount_cents bigint NOT NULL CHECK (amount_cents > 0),
    reason text NOT NULL,
    state text NOT NULL DEFAULT 'pending',
    provider_refund_id text UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
