-- Explicit owner cash preference only. No membership, orders, card eligibility,
-- payouts, approvals, payment attempts or provider credentials are changed.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='25s';
LOCK TABLE teyza_registration.owner_operation_preferences IN SHARE ROW EXCLUSIVE MODE;
DO $guard$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='teyza_registration' AND table_name='owner_operation_preferences' AND column_name='preferences' AND data_type='jsonb')
 OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='teyza_registration' AND table_name='owner_operation_preferences' AND column_name='revision' AND data_type IN ('integer','bigint'))
 OR EXISTS (SELECT 1 FROM teyza_registration.owner_operation_preferences WHERE jsonb_typeof(preferences) IS DISTINCT FROM 'object' OR jsonb_typeof(preferences->'cashAccepted') IS DISTINCT FROM 'boolean' OR revision IS NULL OR revision<0 OR revision>=999999999)
 THEN RAISE EXCEPTION 'Unexpected owner preferences schema or values; no changes made'; END IF;
 IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='teyza_registration.owner_operation_preferences'::regclass AND NOT tgisinternal AND tgname='teyza_owner_cash_default_123')
 THEN RAISE EXCEPTION 'Cash default already installed; stop rather than replace'; END IF;
END $guard$;
CREATE FUNCTION teyza_registration.owner_cash_default_123() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $function$
BEGIN
 IF jsonb_typeof(NEW.preferences)='object' AND jsonb_typeof(NEW.preferences->'cashAccepted')='boolean'
 THEN NEW.preferences=jsonb_set(NEW.preferences,'{cashAccepted}','true'::jsonb,false);
 END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION teyza_registration.owner_cash_default_123() FROM PUBLIC;
CREATE TRIGGER teyza_owner_cash_default_123 BEFORE INSERT OR UPDATE OF preferences
ON teyza_registration.owner_operation_preferences FOR EACH ROW
EXECUTE FUNCTION teyza_registration.owner_cash_default_123();
UPDATE teyza_registration.owner_operation_preferences p
 SET preferences=jsonb_set(p.preferences,'{cashAccepted}','true'::jsonb,false),
     revision=p.revision+1
 WHERE p.preferences->'cashAccepted'='false'::jsonb
 AND EXISTS(SELECT 1 FROM teyza_registration.applications a WHERE a.registration_id=p.registration_id AND a.status='approved');
SELECT count(*) FILTER(WHERE p.preferences->>'cashAccepted'='true') AS approved_saved_cash_on,
       count(*) FILTER(WHERE p.preferences->>'cashAccepted'='false') AS approved_saved_cash_off
FROM teyza_registration.owner_operation_preferences p JOIN teyza_registration.applications a USING(registration_id)
WHERE a.status='approved';
\if :apply_cash
COMMIT;
\else
ROLLBACK;
\endif
