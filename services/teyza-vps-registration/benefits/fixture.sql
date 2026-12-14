-- Disposable test database only, never included in the installer.
CREATE SCHEMA teyza_registration;
SET search_path=teyza_registration;
CREATE TABLE applications(registration_id text PRIMARY KEY,status text,record jsonb);
CREATE TABLE owner_operation_preferences(registration_id text,preferences jsonb);
CREATE TABLE commerce_products(product_id uuid,registration_id text,name text,category text,price_cents int,stock int,published bool,updated_at timestamptz DEFAULT now());
CREATE TABLE commerce_orders(order_id uuid PRIMARY KEY,registration_id text,shopper_uid text,items jsonb,total_cents int,subtotal_cents int,status text,mode text,payment_method text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
CREATE TABLE shopper_order_payments(order_id uuid,state text,environment text,amount_cents int);
CREATE FUNCTION commerce_listing_active(text) RETURNS boolean LANGUAGE SQL AS $$SELECT EXISTS(SELECT FROM teyza_registration.applications WHERE registration_id=$1 AND status='approved')$$;
CREATE FUNCTION commerce_selling_active(text) RETURNS boolean LANGUAGE SQL AS $$SELECT $1 NOT LIKE '3%'$$;
CREATE FUNCTION listing_card_public_fields(text) RETURNS jsonb LANGUAGE SQL AS $$SELECT '{}'::jsonb$$;
CREATE FUNCTION commerce_owner_registration(text,text,text,text) RETURNS text LANGUAGE SQL AS $$SELECT CASE WHEN $1 IN ('a','b','c') THEN repeat((ascii($1)-96)::text,8)||'-0000-0000-0000-000000000001' END$$;
INSERT INTO applications
 SELECT commerce_owner_registration(chr(96+n),'','',''),'approved',jsonb_build_object('business',jsonb_build_object('name','Durban '||n,'locationPublicationConsent',true),'location',jsonb_build_object('latitude',-29.85+n*0.001,'longitude',31.02,'area','Durban')) FROM generate_series(1,3) n;
INSERT INTO commerce_products SELECT gen_random_uuid(),registration_id,'Rice 2kg','Grocery',5000,0,true,now() FROM applications;
