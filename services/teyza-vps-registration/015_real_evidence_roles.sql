-- Stage private roles without opening any owner or Admin routes.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR to_regclass('teyza_registration.real_capture_permits') IS NULL
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('teyza_real_evidence','teyza_real_review'))
 THEN RAISE EXCEPTION 'Unexpected real evidence deployment state'; END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.real_capture_permits)
 OR EXISTS(SELECT 1 FROM teyza_registration.real_evidence_assets)
 OR EXISTS(SELECT 1 FROM teyza_registration.real_review_requests)
 OR EXISTS(SELECT 1 FROM teyza_registration.real_location_requests)
 OR EXISTS(SELECT 1 FROM teyza_registration.real_evidence_access)
 THEN RAISE EXCEPTION 'Real evidence storage must be empty'; END IF;
END $guard$;
CREATE ROLE teyza_real_evidence NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
CREATE ROLE teyza_real_review NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
GRANT CONNECT ON DATABASE teyza_staff TO teyza_real_evidence,teyza_real_review;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_real_evidence,teyza_real_review;
GRANT EXECUTE ON FUNCTION teyza_registration.real_evidence_context(text,text,text,text) TO teyza_real_evidence;
GRANT EXECUTE ON FUNCTION teyza_registration.real_evidence_save(text,text,text,text,text,uuid,text,text,bytea,bytea,bytea,integer,boolean) TO teyza_real_evidence;
GRANT EXECUTE ON FUNCTION teyza_registration.real_location_save(text,text,text,text,text,uuid[],jsonb,text,text) TO teyza_real_evidence;
GRANT EXECUTE ON FUNCTION teyza_registration.real_review_submit(text,text,text,text,boolean) TO teyza_real_evidence;
GRANT EXECUTE ON FUNCTION teyza_registration.real_review_status(text,text,text,text) TO teyza_real_evidence;
GRANT EXECUTE ON FUNCTION teyza_registration.real_capture_withdraw(text,text,text,text,boolean) TO teyza_real_evidence;
-- The review role is staged with NOLOGIN and without the capture-grant
-- permission. It cannot accept a new permit, review or retrieve anything yet.
-- The future, separately accepted Admin transport must enable exact grants.
-- No existing staff, intake, synthetic or public role is modified.
ALTER ROLE teyza_real_evidence LOGIN;
