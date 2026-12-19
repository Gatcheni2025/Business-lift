-- Native selling reservation, reusing the existing Paystack ledger.
-- No runtime grants, provider calls, payment or automatic history clearance.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp;
DO $$ BEGIN
 IF (SELECT pg_get_constraintdef(oid) FROM pg_constraint
 WHERE conrelid='teyza_registration.commerce_selling_subscriptions'::regclass
 AND conname='commerce_selling_subscriptions_provider_id_check' AND convalidated)
 IS DISTINCT FROM 'CHECK ((provider_id = ANY (ARRAY[''google.com''::text, ''apple.com''::text, ''facebook.com''::text])))'
 THEN RAISE EXCEPTION 'Unexpected existing selling provider constraint'; END IF;
END $$;
ALTER TABLE teyza_registration.commerce_selling_subscriptions
 DROP CONSTRAINT commerce_selling_subscriptions_provider_id_check,
 ADD CONSTRAINT commerce_selling_subscriptions_provider_id_check CHECK(provider_id IN ('google.com','apple.com','facebook.com') OR
 (provider_id='teyza.phone' AND provider_subject=owner_uid AND owner_uid~'^teyza-vps-phone-[0-9a-f-]{36}$'));

-- An operator may run this only after a real owner has verified a billing
-- destination. It reconciles against the existing accepted provider inventory.
-- It never creates a payment or overwrites a revoked clearance.
CREATE FUNCTION teyza_registration.native_selling_reconcile(p_reg text)
RETURNS boolean LANGUAGE plpgsql
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
DECLARE who text; address text;
BEGIN
 IF current_user<>'postgres' OR p_reg IS NULL THEN RETURN false; END IF;
 SELECT o.auth_uid INTO who FROM teyza_registration.public_final_submissions f
 JOIN teyza_registration.owner_intake o USING(intake_id)
 WHERE f.registration_id=p_reg AND f.mode='agent_free' AND f.state='approved';
 IF NOT FOUND OR teyza_agent_assist.native_commerce_registration(who) IS DISTINCT FROM p_reg
 OR teyza_registration.commerce_listing_active(p_reg) IS DISTINCT FROM true
 THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-native-billing:'||who,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-selling:'||p_reg||':live',0));
 SELECT c.email INTO address FROM teyza_agent_assist.native_billing_contacts c
 JOIN teyza_agent_assist.native_billing_challenges h ON h.token_hash=c.proof_hash AND h.uid=c.uid AND h.email=c.email
 WHERE c.uid=who AND h.consumed_at IS NOT NULL AND h.revoked_at IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 LOCK TABLE teyza_registration.finance_provider_snapshot,teyza_registration.legacy_review_registry IN SHARE MODE;
 IF teyza_registration.combined_history_ready() IS DISTINCT FROM true
 OR EXISTS(SELECT FROM teyza_registration.commerce_selling_subscriptions WHERE environment='live' AND (email=address OR registration_id=p_reg))
 OR EXISTS(SELECT FROM teyza_registration.commerce_growth_payments WHERE environment='live' AND service='sell' AND (email=address OR registration_id=p_reg))
 OR EXISTS(SELECT FROM teyza_registration.finance_provider_snapshot f
   CROSS JOIN LATERAL jsonb_array_elements(f.data->'subscriptions') x
   WHERE f.singleton AND lower(btrim(x->>'email'))=address
   AND coalesce(x->>'planCode','') NOT IN ('PLN_ud5m0sza4kmr31f','PLN_b5od8uoz1vf4u4m'))
 OR NOT EXISTS(SELECT FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=p_reg AND e.source='agent_free'
 AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at='infinity'::timestamptz
 AND e.voucher_reference IS NULL AND e.card_payment_id IS NULL)
 THEN RETURN false; END IF;
 INSERT INTO teyza_registration.commerce_growth_clearance(registration_id,service,environment,reconciliation_reference)
 VALUES(p_reg,'sell','live','native-free-selling-v1:'||to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYYMMDDHH24MISS'))
 ON CONFLICT(registration_id,service,environment) DO NOTHING;
 RETURN EXISTS(SELECT FROM teyza_registration.commerce_growth_clearance WHERE registration_id=p_reg AND service='sell'
 AND environment='live' AND revoked_at IS NULL);
END $$;
REVOKE ALL ON FUNCTION teyza_registration.native_selling_reconcile(text) FROM PUBLIC;

CREATE FUNCTION teyza_registration.native_selling_claim(p_session_hash text,p_id uuid,p_env text,p_plan text,p_terms text,p_confirm boolean,p_recurring boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
DECLARE who text; reg text; address text; revision integer; s teyza_registration.commerce_selling_subscriptions%ROWTYPE;
BEGIN
 who:=teyza_agent_assist.native_commerce_owner(p_session_hash);
 IF who IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 IF p_id IS NULL OR p_env IS NULL OR p_env NOT IN ('test','live') OR coalesce(p_plan,'')!~'^PLN_[A-Za-z0-9]+$'
 OR (p_env='live' AND p_plan IS DISTINCT FROM 'PLN_jh46mc7utp2v2kh')
 OR p_terms IS DISTINCT FROM 'teyza-selling-r99-monthly-v1' OR p_confirm IS DISTINCT FROM true OR p_recurring IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status',400); END IF;
 reg:=teyza_agent_assist.native_commerce_registration(who);
 IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-native-billing:'||who,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-selling:'||reg||':'||p_env,0));
 PERFORM 1 FROM teyza_registration.applications WHERE registration_id=reg AND status='approved' FOR UPDATE;
 IF NOT FOUND OR teyza_agent_assist.native_commerce_owner(p_session_hash) IS DISTINCT FROM who
 OR teyza_agent_assist.native_commerce_registration(who) IS DISTINCT FROM reg
 OR teyza_registration.commerce_listing_active(reg) IS DISTINCT FROM true
 OR NOT EXISTS(SELECT FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=reg AND e.source='agent_free'
  AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at='infinity'::timestamptz
  AND e.voucher_reference IS NULL AND e.card_payment_id IS NULL)
 THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT c.email INTO address FROM teyza_agent_assist.native_billing_contacts c
 JOIN teyza_agent_assist.native_billing_challenges h ON h.token_hash=c.proof_hash AND h.uid=c.uid AND h.email=c.email
 WHERE c.uid=who AND h.consumed_at IS NOT NULL AND h.revoked_at IS NULL FOR UPDATE OF c;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 IF NOT EXISTS(SELECT FROM teyza_registration.commerce_growth_clearance WHERE registration_id=reg AND service='sell'
 AND environment=p_env AND revoked_at IS NULL) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO s FROM teyza_registration.commerce_selling_subscriptions WHERE registration_id=reg AND environment=p_env FOR UPDATE;
 IF FOUND THEN
  IF s.owner_uid IS DISTINCT FROM who OR s.provider_id IS DISTINCT FROM 'teyza.phone' OR s.provider_subject IS DISTINCT FROM who
  OR s.email IS DISTINCT FROM address OR s.plan_code IS DISTINCT FROM p_plan OR s.terms_version IS DISTINCT FROM p_terms
  THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_selling_projection(s,false));
 END IF;
 -- No new charge if there is any linked subscription, unresolved payment or
 -- stale/unclassified provider history. Keep the existing social ledgers intact.
 IF EXISTS(SELECT FROM teyza_registration.commerce_selling_subscriptions WHERE environment=p_env AND email=address)
 OR EXISTS(SELECT FROM teyza_registration.commerce_growth_payments WHERE registration_id=reg AND service='sell' AND environment=p_env)
 OR EXISTS(SELECT FROM teyza_registration.commerce_growth_payments WHERE email=address AND service='sell' AND environment=p_env)
 OR teyza_registration.commerce_selling_active(reg) IS TRUE
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_env='live' THEN
  LOCK TABLE teyza_registration.finance_provider_snapshot,teyza_registration.legacy_review_registry IN SHARE MODE;
  IF teyza_registration.combined_history_ready() IS DISTINCT FROM true
  OR EXISTS(SELECT FROM teyza_registration.finance_provider_snapshot f
    CROSS JOIN LATERAL jsonb_array_elements(f.data->'subscriptions') x
    WHERE f.singleton AND lower(btrim(x->>'email'))=address
    AND coalesce(x->>'planCode','') NOT IN ('PLN_ud5m0sza4kmr31f','PLN_b5od8uoz1vf4u4m'))
  THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 SELECT f.revision INTO revision FROM teyza_registration.public_final_submissions f WHERE f.registration_id=reg AND f.state='approved' AND f.mode='agent_free';
 IF revision IS NULL OR revision NOT BETWEEN 1 AND 1000000000 THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.commerce_growth_payments(payment_id,registration_id,service,environment,reference,email,draft_revision,draft,blocks,amount_cents)
 VALUES(p_id,reg,'sell',p_env,'TZG-'||replace(p_id::text,'-',''),address,revision,
 jsonb_build_object('interested',true,'termsVersion',p_terms,'planCode',p_plan,'recurringConsent',true),1,9900);
 INSERT INTO teyza_registration.commerce_selling_subscriptions(registration_id,environment,payment_id,plan_code,email,owner_uid,provider_id,provider_subject,terms_version)
 VALUES(reg,p_env,p_id,p_plan,address,who,'teyza.phone',who,p_terms) RETURNING * INTO s;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_selling_projection(s,true));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $$;

CREATE FUNCTION teyza_registration.native_selling_read(p_session_hash text,p_ref text,p_env text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE who text;
BEGIN
 who:=teyza_agent_assist.native_commerce_owner(p_session_hash);
 IF who IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 IF p_ref IS NULL OR p_ref!~'^TZG-[0-9a-f]{32}$' OR p_env IS NULL OR p_env NOT IN ('test','live')
 THEN RETURN jsonb_build_object('status',400); END IF;
 RETURN coalesce((SELECT jsonb_build_object('status',200,'result',teyza_registration.commerce_selling_projection(s,false))
 FROM teyza_registration.commerce_selling_subscriptions s
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_agent_assist.native_billing_contacts c ON c.uid=who AND c.email=s.email
 WHERE s.owner_uid=who AND s.provider_id='teyza.phone' AND s.provider_subject=who
 AND s.environment=p_env AND p.reference=p_ref),jsonb_build_object('status',404));
END $$;
REVOKE ALL ON FUNCTION teyza_registration.native_selling_claim(text,uuid,text,text,text,boolean,boolean),
 teyza_registration.native_selling_read(text,text,text) FROM PUBLIC;
DO $$ BEGIN
 IF (teyza_registration.native_selling_claim(repeat('0',64),NULL,'live','PLN_jh46mc7utp2v2kh','teyza-selling-r99-monthly-v1',true,true)->>'status') IS DISTINCT FROM '401'
 OR (teyza_registration.native_selling_read(repeat('0',64),'TZG-'||repeat('a',32),'live')->>'status') IS DISTINCT FROM '401'
 THEN RAISE EXCEPTION 'Native selling anonymous denial failed'; END IF;
 IF teyza_registration.native_selling_reconcile(NULL) IS DISTINCT FROM false THEN RAISE EXCEPTION 'Missing native reconciliation denial'; END IF;
 IF EXISTS(SELECT FROM teyza_registration.commerce_selling_subscriptions WHERE provider_id='teyza.phone')
 THEN RAISE EXCEPTION 'Unexpected native subscriptions'; END IF;
END $$;
COMMIT;
