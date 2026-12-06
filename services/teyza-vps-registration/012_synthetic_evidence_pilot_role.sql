-- Only the synthetic browser pilot may use these separate tables/functions.
-- No staff, canonical registration, publication, evidence retrieval or approval grants.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR to_regclass('teyza_registration.pilot_evidence_assets') IS NULL
 THEN RAISE EXCEPTION 'Evidence migration required'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_evidence_pilot')
 THEN RAISE EXCEPTION 'Unexpected existing evidence role'; END IF;
END $guard$;
ALTER TABLE teyza_registration.pilot_evidence_assets ADD COLUMN synthetic_only boolean NOT NULL DEFAULT true CHECK(synthetic_only);
ALTER TABLE teyza_registration.pilot_location_requests ADD COLUMN synthetic_only boolean NOT NULL DEFAULT true CHECK(synthetic_only);
CREATE ROLE teyza_evidence_pilot LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION CONNECTION LIMIT 3;
GRANT CONNECT ON DATABASE teyza_staff TO teyza_evidence_pilot;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_evidence_pilot;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_evidence_context(text,text,text,text) TO teyza_evidence_pilot;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_evidence_save(text,text,text,text,text,uuid,text,text,bytea,bytea,bytea,integer,boolean) TO teyza_evidence_pilot;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_location_save(text,text,text,text,text,uuid[],jsonb,text,text) TO teyza_evidence_pilot;
