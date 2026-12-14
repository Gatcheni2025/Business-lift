-- Additive only. No writes, grants or triggers on merchant, order or payment tables.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE ROLE teyza_local_api LOGIN NOINHERIT;
CREATE SCHEMA tz_local;
REVOKE ALL ON SCHEMA tz_local FROM PUBLIC;
GRANT USAGE ON SCHEMA tz_local TO teyza_local_api;
CREATE FUNCTION tz_local.owner_id(text,text,text,text) RETURNS text
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
 SELECT id FROM (SELECT teyza_registration.commerce_owner_registration($1,$2,$3,$4) id) a
 WHERE id IS NOT NULL AND teyza_registration.commerce_listing_active(id)
$$;
REVOKE ALL ON FUNCTION tz_local.owner_id(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tz_local.owner_id(text,text,text,text) TO teyza_local_api;

CREATE FUNCTION tz_local.directory() RETURNS TABLE(id text,name text,area text,city text,province text,address text,category text,
 lat float8,lon float8,phone text,logo text,about text,selling boolean,pickup boolean)
 LANGUAGE sql SECURITY DEFINER STABLE SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
 SELECT a.registration_id::text,a.record#>>'{business,name}',a.record#>>'{location,area}',a.record#>>'{location,city}',a.record#>>'{location,province}',
 a.record#>>'{location,address}',a.record#>>'{business,category}',
 CASE WHEN jsonb_typeof(a.record#>'{location,latitude}')='number' THEN (a.record#>>'{location,latitude}')::float8 END,
 CASE WHEN jsonb_typeof(a.record#>'{location,longitude}')='number' THEN (a.record#>>'{location,longitude}')::float8 END,
 x.r->>'publicPhone',x.r->>'logoUrl',coalesce(x.r->>'about',x.r->>'aboutBusiness'),
 teyza_registration.commerce_selling_active(a.registration_id),coalesce(o.preferences->>'pickupEnabled'='true',false)
 FROM teyza_registration.applications a
 LEFT JOIN teyza_registration.owner_operation_preferences o USING(registration_id)
 CROSS JOIN LATERAL (SELECT teyza_registration.listing_card_public_fields(a.registration_id) r) x
 WHERE a.status='approved' AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND teyza_registration.commerce_listing_active(a.registration_id)
 AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
$$;
REVOKE ALL ON FUNCTION tz_local.directory() FROM PUBLIC;
CREATE VIEW tz_local.shops AS SELECT * FROM tz_local.directory();
GRANT EXECUTE ON FUNCTION tz_local.directory() TO teyza_local_api;

CREATE VIEW tz_local.stock WITH (security_barrier=true) AS
 SELECT p.product_id AS id,p.registration_id AS shop,p.name,p.category,p.price_cents AS price,p.stock,p.updated_at
 FROM teyza_registration.commerce_products p JOIN tz_local.shops s ON s.id=p.registration_id
 WHERE s.selling AND p.published;
-- Excludes address, phone, bank, provider references and payment data.
CREATE VIEW tz_local.orders WITH (security_barrier=true) AS
 SELECT o.order_id AS id,o.registration_id AS shop,o.shopper_uid AS customer,o.items,
 o.total_cents AS total,o.subtotal_cents AS subtotal,o.status,o.mode,o.created_at,o.updated_at,
 coalesce(p.state='paid' AND p.environment='live' AND p.amount_cents=o.total_cents,false) AS paid,
 o.status='completed' AND (o.payment_method='cash' OR
 coalesce(p.state='paid' AND p.environment='live' AND p.amount_cents=o.total_cents,false)) AS eligible
 FROM teyza_registration.commerce_orders o LEFT JOIN teyza_registration.shopper_order_payments p USING(order_id);
GRANT SELECT ON tz_local.shops,tz_local.stock,tz_local.orders TO teyza_local_api;

CREATE TABLE tz_local.settings(
 shop text PRIMARY KEY, opens smallint, closes smallint, days int[] NOT NULL DEFAULT '{}',
 wholesale boolean NOT NULL DEFAULT false, online boolean NOT NULL DEFAULT false,
 alert integer NOT NULL DEFAULT 5 CHECK(alert BETWEEN 0 AND 9999),
 tagline text NOT NULL DEFAULT '', CHECK(opens BETWEEN 0 AND 1439 AND closes BETWEEN 0 AND 1439)
);
CREATE TABLE tz_local.follows(
 customer text NOT NULL,shop text NOT NULL,created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(customer,shop)
);
CREATE TABLE tz_local.watches(
 customer text NOT NULL,product uuid NOT NULL,created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(customer,product)
);
CREATE TABLE tz_local.birthdays(
 customer text PRIMARY KEY, md text NOT NULL, changed timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tz_local.posts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop text NOT NULL,kind text NOT NULL CHECK(kind IN ('deal','status','birthday')),
 title text NOT NULL,price int CHECK(price>0),media bytea,mime text,created timestamptz NOT NULL DEFAULT now(),
 expires timestamptz NOT NULL, withdrawn boolean NOT NULL DEFAULT false,
 CHECK(octet_length(media)<=8388608 AND mime IN ('image/jpeg','video/mp4'))
);
CREATE INDEX active_posts ON tz_local.posts(shop,expires);
CREATE UNIQUE INDEX one_daily_status ON tz_local.posts(shop,((created AT TIME ZONE 'Africa/Johannesburg')::date)) WHERE kind='status';
-- Staff-scheduled placement only. No pricing, checkout, invoice or automatic debit.
CREATE TABLE tz_local.featured(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shop text NOT NULL, product uuid, post uuid REFERENCES tz_local.posts,
 starts timestamptz NOT NULL, ends timestamptz NOT NULL,
 CHECK(ends>starts AND num_nonnulls(product,post)<=1)
);
CREATE TABLE tz_local.requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),customer text NOT NULL, buyer text,
 topic text NOT NULL CHECK(topic IN ('product','service','wholesale')),title text NOT NULL,
 qty int NOT NULL CHECK(qty BETWEEN 1 AND 1000000),budget int,method text NOT NULL,
 created timestamptz NOT NULL DEFAULT now(),expires timestamptz NOT NULL DEFAULT now()+interval '48 hours',
 closed boolean NOT NULL DEFAULT false,selected uuid
);
-- Match once. No shopper coordinates, email addresses or phone numbers stored or returned.
CREATE TABLE tz_local.matches(
 request uuid REFERENCES tz_local.requests ON DELETE CASCADE,shop text,km real NOT NULL,PRIMARY KEY(request,shop)
);
CREATE INDEX nearby_requests ON tz_local.matches(shop,request);
CREATE TABLE tz_local.quotes(
 id uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(), request uuid NOT NULL,shop text NOT NULL,
 amount int NOT NULL CHECK(amount>0),details text NOT NULL, issued timestamptz NOT NULL DEFAULT now(),
 invoiced timestamptz,PRIMARY KEY(request,shop),FOREIGN KEY(request,shop) REFERENCES tz_local.matches(request,shop)
);
CREATE TABLE tz_local.slots(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop text NOT NULL,title text NOT NULL,
 start_at timestamptz NOT NULL,end_at timestamptz NOT NULL,price int NOT NULL CHECK(price>=0),
 customer text,cancelled boolean NOT NULL DEFAULT false, CHECK(start_at<end_at)
);
CREATE INDEX calendar ON tz_local.slots(shop,start_at);
CREATE TABLE tz_local.programs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop text NOT NULL,unit text NOT NULL CHECK(unit IN ('visit','rand')),
 target int NOT NULL CHECK(target BETWEEN 1 AND 100000),reward text NOT NULL,
 started timestamptz NOT NULL DEFAULT now(),ended timestamptz
);
CREATE UNIQUE INDEX one_card ON tz_local.programs(shop) WHERE ended IS NULL;
CREATE TABLE tz_local.stamps(
 program uuid REFERENCES tz_local.programs,order_id uuid UNIQUE NOT NULL,customer text NOT NULL,points int NOT NULL CHECK(points>0),
 PRIMARY KEY(program,order_id)
);
CREATE TABLE tz_local.vouchers(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop text NOT NULL,customer text NOT NULL,
 program uuid REFERENCES tz_local.programs, batch integer, birthday_year int,
 benefit text NOT NULL,created timestamptz NOT NULL DEFAULT now(),used timestamptz,
 UNIQUE(program,customer,batch), UNIQUE(shop,customer,birthday_year),
 CHECK((program IS NULL)=(birthday_year IS NOT NULL))
);
CREATE TABLE tz_local.reviews(
 order_id uuid PRIMARY KEY,shop text NOT NULL,customer text NOT NULL,stars smallint NOT NULL CHECK(stars BETWEEN 1 AND 5),
 detail text NOT NULL,reply text,created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tz_local.warranties(
 order_id uuid PRIMARY KEY,customer text NOT NULL, note text NOT NULL, expires date NOT NULL
);
CREATE TABLE tz_local.pickup(
 order_id uuid PRIMARY KEY, code_hash text NOT NULL UNIQUE, expires timestamptz NOT NULL, used timestamptz
);
CREATE TABLE tz_local.visits(
 shop text NOT NULL,customer text NOT NULL,kind text NOT NULL,
 day date NOT NULL DEFAULT (now() AT TIME ZONE 'Africa/Johannesburg')::date,
 PRIMARY KEY(shop,customer,kind,day)
);
CREATE TABLE tz_local.muted(
 customer text NOT NULL,shop text NOT NULL, PRIMARY KEY(customer,shop)
);
CREATE TABLE tz_local.flags(
 customer text NOT NULL,kind text NOT NULL,object_id uuid NOT NULL,created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(customer,kind,object_id)
);
DO $$ DECLARE name text; BEGIN
 FOREACH name IN ARRAY ARRAY['settings','follows','watches','birthdays','posts','requests','matches','quotes',
 'slots','programs','stamps','vouchers','reviews','warranties','pickup','visits','flags','muted'] LOOP
 EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON tz_local.%I TO teyza_local_api',name);
 END LOOP;
END $$;
GRANT SELECT ON tz_local.featured TO teyza_local_api;
COMMIT;
