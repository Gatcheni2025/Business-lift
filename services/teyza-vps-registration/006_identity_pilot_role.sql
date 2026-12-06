-- Only the isolated pilot service may call the verified identity intake
-- function. The permanent staff and Stage 1 read-only roles are unchanged.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR
    to_regprocedure('teyza_registration.record_owner_intake(uuid,text,text,text,text,text)') IS NULL OR
    to_regprocedure('teyza_registration.admin_owner_intake_queue(bytea,integer)') IS NULL OR
    NOT has_function_privilege('teyza_staff_app','teyza_registration.admin_owner_intake_queue(bytea,integer)','EXECUTE') OR
    EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_registration_intake')
 THEN RAISE EXCEPTION 'Expected installed Admin identity queue and unused pilot role required'; END IF;
END $guard$;
CREATE ROLE teyza_registration_intake LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE teyza_registration_intake SET statement_timeout='5s';
GRANT CONNECT ON DATABASE teyza_staff TO teyza_registration_intake;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_registration_intake;
GRANT EXECUTE ON FUNCTION teyza_registration.record_owner_intake(uuid,text,text,text,text,text) TO teyza_registration_intake;
-- No table grants. No staff review, evidence, billing or registration writes.
