-- Root-only commercial onboarding for genuinely NEW approvals after the
-- recorded launch cutoff. Never reclassify existing/held historical owners.
-- Requires psql -X -1 -v ON_ERROR_STOP=1 -v launch_cutoff=<UTC timestamp>.
SET LOCAL lock_timeout='8s';
SET LOCAL statement_timeout='30s';
SELECT pg_advisory_xact_lock(hashtextextended('teyza-commerce-history-execution-v1',0));
LOCK TABLE teyza_registration.legacy_review_registry,
           teyza_registration.finance_provider_snapshot IN SHARE MODE;
DO $guard$
BEGIN
 IF current_user<>'postgres' OR teyza_registration.combined_history_ready() IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'Current accepted history and authorized operator required'; END IF;
END $guard$;

WITH candidate AS MATERIALIZED (
 SELECT a.registration_id,o.intake_id,o.auth_uid,o.provider_id,o.provider_subject,
        lower(btrim(o.verified_email)) AS email,l.place_id,
        h.source_sha256,s.observed_at,
        teyza_registration.legacy_registration_verdict(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email,l.place_id) AS verdict
 FROM teyza_registration.applications a
 JOIN teyza_registration.public_final_submissions f USING(registration_id)
 JOIN teyza_registration.owner_intake o ON o.intake_id=f.intake_id AND o.canonical_owner_id=a.owner_id
 JOIN teyza_registration.real_location_requests l ON l.intake_id=o.intake_id
 JOIN teyza_registration.approved_claims c USING(registration_id)
 CROSS JOIN teyza_registration.legacy_review_registry h
 CROSS JOIN teyza_registration.finance_provider_snapshot s
 WHERE c.approved_at>=:'launch_cutoff'::timestamptz
   AND c.approved_at<=clock_timestamp()
   AND f.state='approved' AND a.status='approved'
   AND teyza_registration.commerce_listing_active(a.registration_id)
   AND o.auth_project='business-lift-3c19c' AND o.state='ready_to_register'
   AND h.singleton AND h.coverage_accepted AND h.source_freeze_accepted AND s.singleton
   AND o.verified_email IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM teyza_registration.owner_intake other
       WHERE other.intake_id<>o.intake_id AND other.state='ready_to_register'
        AND (other.auth_uid=o.auth_uid OR lower(btrim(other.verified_email))=lower(btrim(o.verified_email))
          OR (other.provider_id=o.provider_id AND other.provider_subject=o.provider_subject)))
   -- Existing clearance, including a revoked one, or payment activity is
   -- never modified by this automatic new-account process.
   AND NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance g
       WHERE g.registration_id=a.registration_id AND g.environment='live')
   AND NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments g
       WHERE g.registration_id=a.registration_id AND g.environment='live')
   AND NOT EXISTS(SELECT 1 FROM teyza_registration.pending_legacy_registration_audit k
       WHERE k.intake_id=o.intake_id OR k.registration_id=a.registration_id)
   AND NOT EXISTS(SELECT 1 FROM teyza_registration.legacy_migration_approval_audit k
       WHERE k.intake_id=o.intake_id OR k.registration_id=a.registration_id)
), eligible AS MATERIALIZED (
 SELECT registration_id,'accepted-history-v1:'||source_sha256||':'||
       to_char(observed_at AT TIME ZONE 'UTC','YYYYMMDDHH24MISS') AS audit_ref
 FROM candidate
 WHERE verdict->'complete'='true'::jsonb AND verdict->'hasRegistration'='false'::jsonb
   AND verdict->'identityConflict'='false'::jsonb
), inserted AS (
 INSERT INTO teyza_registration.commerce_growth_clearance(registration_id,service,environment,reconciliation_reference)
 SELECT e.registration_id,s.service,'live',e.audit_ref
 FROM eligible e CROSS JOIN (VALUES ('sell'),('advertise')) AS s(service)
 ON CONFLICT (registration_id,service,environment) DO NOTHING
 RETURNING registration_id,service
)
SELECT jsonb_build_object(
 'newAccountsExamined',(SELECT count(*) FROM candidate),
 'newAccountsCleared',(SELECT count(DISTINCT registration_id) FROM inserted),
 'newSellingClearances',(SELECT count(*) FROM inserted WHERE service='sell'),
 'newAdvertisingClearances',(SELECT count(*) FROM inserted WHERE service='advertise'),
 'historicalSubscriptionsModified',0,'chargesInitiated',0)::text AS result;
