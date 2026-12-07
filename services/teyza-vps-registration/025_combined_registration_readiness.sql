-- Read-only combined release readiness. No acceptance flags or logins change.
-- This projection deliberately returns no owner, voucher or provider data.
CREATE FUNCTION teyza_registration.combined_history_ready()
RETURNS boolean LANGUAGE sql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT coalesce((teyza_registration.legacy_registration_verdict(
  'unregistered-test-only','google.com','unregistered-test-only',
  'unregistered@example.invalid',NULL)->>'complete')='true',false);
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.combined_history_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.combined_history_ready() TO
 teyza_public_contact,teyza_public_evidence,teyza_real_review,teyza_registration_payment;
