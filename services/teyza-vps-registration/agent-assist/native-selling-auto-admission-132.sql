-- Read-only automatic admission projection; create clearance only during
-- explicit recurring-payment consent using the existing safe reconciler.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE FUNCTION teyza_agent_assist.native_selling_auto_eligible(p_uid text,p_reg text)
RETURNS boolean LANGUAGE plpgsql STABLE
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE address text;
BEGIN
 IF p_uid IS NULL OR p_reg IS NULL
 OR teyza_agent_assist.native_commerce_registration(p_uid) IS DISTINCT FROM p_reg
 OR teyza_registration.commerce_listing_active(p_reg) IS DISTINCT FROM true
 OR teyza_registration.commerce_selling_active(p_reg) IS TRUE
 OR NOT EXISTS(SELECT FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=p_reg
  AND e.source='agent_free' AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp()
  AND e.ends_at='infinity'::timestamptz AND e.voucher_reference IS NULL AND e.card_payment_id IS NULL)
 THEN RETURN false; END IF;
 SELECT c.email INTO address FROM teyza_agent_assist.native_billing_contacts c
 JOIN teyza_agent_assist.native_billing_challenges h ON h.token_hash=c.proof_hash AND h.uid=c.uid AND h.email=c.email
 WHERE c.uid=p_uid AND h.consumed_at IS NOT NULL AND h.revoked_at IS NULL;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Never replace a revoked clearance, or start a second charge when the
 -- ledger/provider history is unresolved. The original reconciler repeats
 -- these same checks under the existing billing/selling and snapshot locks.
 RETURN teyza_registration.combined_history_ready() IS TRUE
 AND NOT EXISTS(SELECT FROM teyza_registration.commerce_growth_clearance WHERE registration_id=p_reg AND service='sell' AND environment='live' AND revoked_at IS NOT NULL)
 AND NOT EXISTS(SELECT FROM teyza_registration.commerce_selling_subscriptions WHERE environment='live' AND (email=address OR registration_id=p_reg))
 AND NOT EXISTS(SELECT FROM teyza_registration.commerce_growth_payments WHERE environment='live' AND service='sell' AND (email=address OR registration_id=p_reg))
 AND NOT EXISTS(SELECT FROM teyza_registration.finance_provider_snapshot f
  CROSS JOIN LATERAL jsonb_array_elements(f.data->'subscriptions') x
  WHERE f.singleton AND lower(btrim(x->>'email'))=address
  AND coalesce(x->>'planCode','') NOT IN ('PLN_ud5m0sza4kmr31f','PLN_b5od8uoz1vf4u4m'));
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_selling_auto_eligible(text,text) FROM PUBLIC;

DO $$
DECLARE
 status_fn regprocedure:='teyza_agent_assist.native_commerce_status(text)'::regprocedure;
 claim_fn regprocedure:='teyza_registration.native_selling_claim(text,uuid,text,text,text,boolean,boolean)'::regprocedure;
 reconcile_fn regprocedure:='teyza_registration.native_selling_reconcile(text)'::regprocedure;
 status_src text:=pg_get_functiondef(status_fn);
 claim_src text:=pg_get_functiondef(claim_fn);
 reconcile_src text:=pg_get_functiondef(reconcile_fn);
 status_anchor constant text:=$a$eligible:=listing AND NOT selling AND EXISTS(SELECT FROM teyza_registration.commerce_growth_clearance
 WHERE registration_id=reg AND service='sell' AND environment='live' AND revoked_at IS NULL);$a$;
 status_replacement constant text:=$a$eligible:=listing AND NOT selling AND contact AND (EXISTS(SELECT FROM teyza_registration.commerce_growth_clearance
 WHERE registration_id=reg AND service='sell' AND environment='live' AND revoked_at IS NULL)
 OR teyza_agent_assist.native_selling_auto_eligible(who,reg));$a$;
 claim_anchor constant text:=$a$IF NOT EXISTS(SELECT FROM teyza_registration.commerce_growth_clearance WHERE registration_id=reg AND service='sell'
 AND environment=p_env AND revoked_at IS NULL) THEN RETURN jsonb_build_object('status',409); END IF;$a$;
 claim_replacement constant text:=$a$IF NOT EXISTS(SELECT FROM teyza_registration.commerce_growth_clearance WHERE registration_id=reg AND service='sell'
 AND environment=p_env AND revoked_at IS NULL) THEN
  IF p_env IS DISTINCT FROM 'live' OR teyza_agent_assist.native_selling_auto_eligible(who,reg) IS DISTINCT FROM true
  OR teyza_registration.native_selling_reconcile(reg) IS DISTINCT FROM true
  THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;$a$;
BEGIN
 IF NOT EXISTS(SELECT FROM pg_proc WHERE oid=status_fn AND prosecdef AND proowner='postgres'::regrole)
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=claim_fn AND prosecdef AND proowner='postgres'::regrole)
 OR NOT EXISTS(SELECT FROM pg_proc WHERE oid=reconcile_fn AND NOT prosecdef AND proowner='postgres'::regrole)
 OR array_length(string_to_array(status_src,status_anchor),1) IS DISTINCT FROM 2
 OR array_length(string_to_array(claim_src,claim_anchor),1) IS DISTINCT FROM 2
 OR strpos(claim_src,'p_recurring IS DISTINCT FROM true')=0
 OR strpos(claim_src,'native_commerce_owner(p_session_hash)')=0
 OR strpos(claim_src,'teyza_registration.combined_history_ready()')=0
 OR strpos(reconcile_src,'current_user<>''postgres''')=0
 OR strpos(reconcile_src,'LOCK TABLE teyza_registration.finance_provider_snapshot,teyza_registration.legacy_review_registry IN SHARE MODE')=0
 OR strpos(reconcile_src,'ON CONFLICT(registration_id,service,environment) DO NOTHING')=0
 THEN RAISE EXCEPTION 'Existing native payment admission source differs'; END IF;
 EXECUTE replace(status_src,status_anchor,status_replacement);
 EXECUTE replace(claim_src,claim_anchor,claim_replacement);
END $$;
DO $$ BEGIN
 IF teyza_agent_assist.native_selling_auto_eligible(NULL,NULL)
 OR has_function_privilege('teyza_commerce_payment','teyza_agent_assist.native_selling_auto_eligible(text,text)','EXECUTE')
 OR has_function_privilege('teyza_commerce_payment','teyza_registration.native_selling_reconcile(text)','EXECUTE')
 OR has_function_privilege('teyza_agent_native','teyza_agent_assist.native_selling_auto_eligible(text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Automatic admission privilege or denial failed'; END IF;
END $$;
SET LOCAL ROLE teyza_commerce_payment;
DO $$ BEGIN
 IF (teyza_registration.native_billing_status_route(repeat('0',64))->>'status') IS DISTINCT FROM '401'
 OR (teyza_registration.native_selling_claim(repeat('0',64),NULL,'live','PLN_jh46mc7utp2v2kh','teyza-selling-r99-monthly-v1',true,true)->>'status') IS DISTINCT FROM '401'
 THEN RAISE EXCEPTION 'Anonymous payment route unexpectedly allowed'; END IF;
END $$;
RESET ROLE;
COMMIT;
