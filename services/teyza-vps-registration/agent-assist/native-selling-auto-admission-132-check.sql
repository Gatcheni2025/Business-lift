-- Rollback-only verification using current server-side owner sessions.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $$
DECLARE session_hash text; a jsonb; b jsonb; no_consent jsonb; old_ref text;
BEGIN
 SELECT s.token_hash INTO session_hash FROM teyza_agent_assist.native_sessions s
 JOIN teyza_agent_assist.native_billing_contacts c ON c.uid=s.owner_uid
 WHERE s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND s.credential_version IS NOT NULL AND s.proof_id IS NULL
 AND teyza_agent_assist.native_commerce_owner(s.token_hash)=s.owner_uid
 AND teyza_agent_assist.native_selling_auto_eligible(s.owner_uid,teyza_agent_assist.native_commerce_registration(s.owner_uid))
 ORDER BY s.created_at DESC LIMIT 1;
 IF session_hash IS NULL THEN
  RAISE NOTICE 'No conflict-free verified owner session available for rollback claim fixture';
  RETURN;
 END IF;
 no_consent:=teyza_registration.native_selling_claim(session_hash,gen_random_uuid(),'live','PLN_jh46mc7utp2v2kh','teyza-selling-r99-monthly-v1',true,false);
 IF no_consent->>'status' IS DISTINCT FROM '400' THEN RAISE EXCEPTION 'Consent gate failed'; END IF;
 a:=teyza_registration.native_billing_status_route(session_hash);
 IF a#>>'{result,sellingAvailable}' IS DISTINCT FROM 'true'
 OR a#>>'{result,billingEmailVerificationRequired}' IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'Verified clean owner does not project checkout readiness'; END IF;
 a:=teyza_registration.native_selling_claim(session_hash,gen_random_uuid(),'live','PLN_jh46mc7utp2v2kh','teyza-selling-r99-monthly-v1',true,true);
 IF a->>'status' IS DISTINCT FROM '200' OR a#>>'{result,created}' IS DISTINCT FROM 'true'
 OR a#>>'{result,state}' IS DISTINCT FROM 'initializing' OR a#>>'{result,amountCents}' IS DISTINCT FROM '9900'
 THEN RAISE EXCEPTION 'Automatic R99 reservation fixture failed'; END IF;
 old_ref:=a#>>'{result,reference}';
 b:=teyza_registration.native_selling_claim(session_hash,gen_random_uuid(),'live','PLN_jh46mc7utp2v2kh','teyza-selling-r99-monthly-v1',true,true);
 IF b->>'status' IS DISTINCT FROM '200' OR b#>>'{result,created}' IS DISTINCT FROM 'false'
 OR b#>>'{result,reference}' IS DISTINCT FROM old_ref THEN RAISE EXCEPTION 'Duplicate reservation fixture failed'; END IF;
 RAISE NOTICE 'PASS: verified owner, consent gate, automatic R99 reservation, duplicate idempotency';
END $$;
ROLLBACK;
