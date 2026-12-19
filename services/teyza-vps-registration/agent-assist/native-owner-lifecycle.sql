-- Exact VPS-native binding before and after independent canonical approval.
-- Closed/disabled/missing canonical accounts and incorrect issuer links
-- deny native sessions. Does not approve an owner or collect payment.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp;
CREATE FUNCTION teyza_agent_assist.native_owner_enabled(p_uid text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
 SELECT EXISTS(SELECT FROM teyza_agent_assist.owner_bindings b JOIN teyza_registration.owner_intake o USING(intake_id)
 WHERE b.uid=p_uid AND teyza_agent_assist.native_bound_intake(b.intake_id,b.uid)
 AND ((o.state='pending_identity_review' AND o.canonical_owner_id IS NULL) OR
 (o.state='ready_to_register' AND o.canonical_owner_id IS NOT NULL AND EXISTS(
 SELECT FROM teyza.identity_links l JOIN teyza.accounts a ON a.id=l.account_id
 WHERE l.issuer='vps:teyza-vps-native-v1:teyza.phone' AND l.subject=b.uid AND l.account_id=o.canonical_owner_id
 AND a.status='active' AND a.email_verified=false AND a.email IS NULL))))
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_owner_enabled(text) FROM PUBLIC;
-- Preserve existing grants and function ownership; only replace the pending
-- check in authentication/read functions. Initial password remains bound
-- to the original pending onboarding proof and cannot reset a credential.
DO $$
DECLARE name text; sig regprocedure; code text; owner_before name;
BEGIN
 FOREACH name IN ARRAY ARRAY[
 'native_owner_session_issue(text,uuid,integer,text)',
 'native_owner_session_find(text)',
 'native_owner_proof(text,uuid,text)',
 'native_owner_binding(text)',
 'native_owner_phone(text)',
 'native_owner_password_lookup(text)',
 'native_owner_login_otp_reserve(text,text,text)',
 'native_owner_login_otp_sent(uuid,text)',
 'native_owner_login_otp_claim(text)',
 'native_owner_login_otp_consume(uuid,uuid,text)'
 ] LOOP
  sig:=('teyza_agent_assist.'||name)::regprocedure;
  code:=pg_get_functiondef(sig);
  SELECT pg_get_userbyid(proowner) INTO owner_before FROM pg_proc WHERE oid=sig;
  IF array_length(string_to_array(code,'teyza_agent_assist.native_owner_pending('),1) IS DISTINCT FROM 2
  OR NOT (SELECT prosecdef FROM pg_proc WHERE oid=sig)
  THEN RAISE EXCEPTION 'Unexpected native function anchor: %',name; END IF;
  EXECUTE format('GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_owner_enabled(text) TO %I',owner_before);
  EXECUTE replace(code,'teyza_agent_assist.native_owner_pending(','teyza_agent_assist.native_owner_enabled(');
 END LOOP;
END $$;
-- Evidence gateway receives a narrowly scoped principal, never a phone,
-- password hash, credential version or proof identifier. Session digest only.
CREATE FUNCTION teyza_agent_assist.native_owner_evidence_principal(p_hash text)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT jsonb_build_object('kind','owner','uid',b.uid,'intakeId',b.intake_id)
 FROM (SELECT teyza_agent_assist.native_owner_session_find(p_hash) s) x
 JOIN teyza_agent_assist.owner_bindings b ON b.uid=x.s->>'uid'
 WHERE x.s->>'kind'='owner' AND teyza_agent_assist.native_owner_enabled(b.uid)
$$;
CREATE FUNCTION teyza_agent_assist.native_owner_final_status(p_uid text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE who uuid;
BEGIN
 SELECT intake_id INTO who FROM teyza_agent_assist.owner_bindings WHERE uid=p_uid AND teyza_agent_assist.native_owner_enabled(uid);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.final_owner_projection(who));
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_owner_evidence_principal(text),teyza_agent_assist.native_owner_final_status(text) FROM PUBLIC;
COMMIT;
