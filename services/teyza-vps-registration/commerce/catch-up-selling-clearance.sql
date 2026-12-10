-- Selling-only catch-up for previously missed approved accounts; derived from the accepted historical execution policy.
-- Operator transaction, not a schema migration. Run as postgres with
-- psql -X -1 -v ON_ERROR_STOP=1. Reuse the accepted frozen historical
-- registry and read-only live Paystack finance snapshot. Do not charge,
-- renew, cancel, migrate, or grant any entitlement to a historical account.
SET LOCAL lock_timeout='8s';
SET LOCAL statement_timeout='45s';
SELECT pg_advisory_xact_lock(hashtextextended('teyza-commerce-history-execution-v1',0));
LOCK TABLE teyza_registration.legacy_review_registry,
           teyza_registration.finance_provider_snapshot IN SHARE MODE;

DO $guard$
BEGIN
 IF current_user <> 'postgres' THEN
  RAISE EXCEPTION 'Restricted root-operator execution required';
 END IF;
 IF teyza_registration.combined_history_ready() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Accepted historical inventory must be current';
 END IF;
END $guard$;

WITH approved AS MATERIALIZED (
 SELECT a.registration_id,o.intake_id,o.auth_uid,o.provider_id,o.provider_subject,
        lower(btrim(o.verified_email)) AS email,l.place_id,
        h.source_sha256,h.data AS history,f.observed_at,f.data AS finance,
        teyza_registration.legacy_registration_verdict(
          o.auth_uid,o.provider_id,o.provider_subject,o.verified_email,l.place_id) AS verdict
 FROM teyza_registration.applications a
 JOIN teyza_registration.public_final_submissions s USING(registration_id)
 JOIN teyza_registration.owner_intake o ON o.intake_id=s.intake_id AND o.canonical_owner_id=a.owner_id
 JOIN teyza_registration.real_location_requests l ON l.intake_id=o.intake_id
 CROSS JOIN teyza_registration.legacy_review_registry h
 CROSS JOIN teyza_registration.finance_provider_snapshot f
 WHERE h.singleton AND f.singleton AND h.coverage_accepted AND h.source_freeze_accepted
 AND o.auth_project='business-lift-3c19c' AND o.state='ready_to_register'
 AND a.status='approved' AND s.state='approved'
 AND EXISTS(SELECT 1 FROM teyza_registration.approved_claims ac WHERE ac.registration_id=a.registration_id)
 AND teyza_registration.commerce_listing_active(a.registration_id)
 AND o.verified_email IS NOT NULL
 AND NOT EXISTS (
   SELECT 1 FROM teyza_registration.owner_intake other
   WHERE other.intake_id<>o.intake_id
   AND other.state='ready_to_register'
   AND (other.auth_uid=o.auth_uid OR
        lower(btrim(other.verified_email))=lower(btrim(o.verified_email)) OR
        (other.provider_id=o.provider_id AND other.provider_subject=o.provider_subject))
 )
), eligible AS MATERIALIZED (
 SELECT p.registration_id,
        'accepted-history-v1:'||p.source_sha256||':'||
          to_char(p.observed_at AT TIME ZONE 'UTC','YYYYMMDDHH24MISS') AS audit_ref
 FROM approved p
 WHERE p.verdict->'complete'='true'::jsonb
 AND NOT EXISTS (
   SELECT 1 FROM jsonb_array_elements(p.finance->'subscriptions') AS sub
   WHERE lower(btrim(sub->>'email'))=p.email
 )
 -- Existing paid or ambiguous businesses stay with the historical
 -- reconciliation process. A prior migration approval is not payment consent.
 AND NOT EXISTS (
   SELECT 1 FROM teyza_registration.legacy_migration_approval_audit m
   WHERE m.intake_id=p.intake_id OR m.registration_id=p.registration_id
 )
 AND NOT EXISTS (
   SELECT 1 FROM teyza_registration.commerce_growth_payments g
   WHERE g.registration_id=p.registration_id AND g.environment='live'
 )
 AND (
  (
   p.verdict->'hasRegistration'='false'::jsonb AND p.verdict->'identityConflict'='false'::jsonb
   AND NOT EXISTS(SELECT 1 FROM teyza_registration.pending_legacy_registration_audit k
                  WHERE k.intake_id=p.intake_id OR k.registration_id=p.registration_id)
  )
  OR
  (
   -- Reuse only the existing approved continuation audit for a previously
   -- unfinished, payment-free legacy application. Require exact frozen
   -- source and owner binding. No historical payment-review flag accepted.
   p.verdict->'hasRegistration'='true'::jsonb AND p.verdict->'identityConflict'='false'::jsonb
   AND p.place_id IS NULL
   AND EXISTS(SELECT 1 FROM teyza_registration.pending_legacy_registration_audit k
       WHERE k.intake_id=p.intake_id AND k.registration_id=p.registration_id
         AND k.historical_uid=p.auth_uid AND k.source_sha256=p.source_sha256)
   AND (p.history->'ownerIds') ? p.auth_uid
   AND (p.history->'emails') ? p.email
   AND (p.history->'subjects') ? (p.provider_id||':'||p.provider_subject)
   AND (SELECT count(*) FROM jsonb_array_elements(p.history->'accounts') acc
        WHERE acc->>'uid'=p.auth_uid OR lower(btrim(acc->>'email'))=p.email)=1
   AND EXISTS(SELECT 1 FROM jsonb_array_elements(p.history->'accounts') acc
       WHERE acc->>'uid'=p.auth_uid AND lower(btrim(acc->>'email'))=p.email
         AND acc->>'approvalStatus'='pending' AND acc->'authMatched'='true'::jsonb
         AND acc->'flags'='[]'::jsonb AND acc->>'disposition'='candidate_for_independent_review')
  )
 )
), inserted AS (
 INSERT INTO teyza_registration.commerce_growth_clearance
        (registration_id,service,environment,reconciliation_reference)
 SELECT e.registration_id,'sell','live',e.audit_ref
 FROM eligible e
 ON CONFLICT (registration_id,service,environment) DO NOTHING
 RETURNING registration_id,service
)
SELECT jsonb_build_object(
 'approvedAccountsChecked',(SELECT count(*) FROM approved),
 'eligibleAccounts',(SELECT count(*) FROM eligible),
 'accountsHeld',(SELECT count(*) FROM approved)-(SELECT count(*) FROM eligible),
 'newSellingClearances',(SELECT count(*) FROM inserted WHERE service='sell'),
 'newAdvertisingClearances',(SELECT count(*) FROM inserted WHERE service='advertise'),
 'historicalSubscriptionsModified',0,
 'customerChargesInitiated',0
) AS result;
