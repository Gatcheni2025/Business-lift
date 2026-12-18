-- Add private sourcing products without modifying the public selling catalogue.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE tz_local.sourcing_products (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 shop text NOT NULL,
 catalogue_product uuid,
 name text NOT NULL CHECK(length(name) BETWEEN 3 AND 120),
 category text NOT NULL CHECK(length(category) BETWEEN 1 AND 80),
 selling_cents integer NOT NULL CHECK(selling_cents BETWEEN 1 AND 5000000),
 cost_cents integer NOT NULL CHECK(cost_cents BETWEEN 0 AND 5000000),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(shop,catalogue_product)
);
CREATE INDEX sourcing_products_shop ON tz_local.sourcing_products(shop);
REVOKE ALL ON tz_local.sourcing_products FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON tz_local.sourcing_products TO teyza_local_api;
COMMIT;
