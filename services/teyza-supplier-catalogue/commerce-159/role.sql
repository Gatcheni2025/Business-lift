
BEGIN;

DO $$
BEGIN
 IF NOT EXISTS (
  SELECT 1 FROM pg_roles
  WHERE rolname='teyza_supplier_checkout_api'
 ) THEN
  CREATE ROLE teyza_supplier_checkout_api
   NOLOGIN NOSUPERUSER NOCREATEDB
   NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 END IF;
END
$$;

GRANT USAGE ON SCHEMA teyza_supplier_commerce
 TO teyza_supplier_checkout_api;

GRANT SELECT ON teyza_supplier_commerce.settings
 TO teyza_supplier_checkout_api;

REVOKE ALL ON ALL TABLES IN SCHEMA
 teyza_supplier_commerce FROM PUBLIC;

REVOKE ALL ON ALL SEQUENCES IN SCHEMA
 teyza_supplier_commerce FROM PUBLIC;

COMMIT;
