-- Narrow permission grant for the existing authenticated staff gateway.
-- No direct table access, no intake submission or public route grant.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR
    to_regprocedure('teyza_registration.admin_owner_intake_queue(bytea,integer)') IS NULL OR
    to_regprocedure('teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)') IS NULL OR
    NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_staff_app')
 THEN RAISE EXCEPTION 'Expected identity-review functions and staff role required'; END IF;
 IF has_table_privilege('teyza_staff_app','teyza_registration.owner_intake','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('teyza_staff_app','teyza_registration.owner_identity_review_audit','SELECT,INSERT,UPDATE,DELETE')
 OR has_function_privilege('teyza_staff_app','teyza_registration.record_owner_intake(uuid,text,text,text,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Unsafe existing owner intake privileges'; END IF;
END $guard$;
GRANT EXECUTE ON FUNCTION teyza_registration.admin_owner_intake_queue(bytea,integer) TO teyza_staff_app;
-- Release remains locked until authenticated intake and assisted recovery
-- have been connected and accepted. Do not grant release to staff yet.
