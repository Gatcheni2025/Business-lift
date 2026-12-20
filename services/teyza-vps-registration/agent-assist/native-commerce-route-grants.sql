-- Scoped route functions in the existing payment schema. No new schema
-- usage, direct table access, provider calls or release flag changes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
ALTER TABLE teyza_agent_assist.native_billing_challenges ADD COLUMN delivery_state text
 CHECK(delivery_state IN ('submitting','accepted','unconfirmed'));
CREATE FUNCTION teyza_registration.native_billing_status_route(p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE r jsonb; who text; ref text;
BEGIN
 r:=teyza_agent_assist.native_commerce_status(p_hash);
 IF (r->>'status') IS DISTINCT FROM '200' THEN RETURN r; END IF;
 who:=teyza_agent_assist.native_commerce_owner(p_hash);
 SELECT p.reference INTO ref FROM teyza_registration.commerce_selling_subscriptions s
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_agent_assist.native_billing_contacts c ON c.uid=who AND c.email=s.email
 WHERE s.owner_uid=who AND s.provider_id='teyza.phone' AND s.provider_subject=who
 AND s.environment='live' AND s.registration_id=(r#>>'{result,registrationId}');
 RETURN jsonb_set(r,'{result,sellingReference}',coalesce(to_jsonb(ref),'null'::jsonb),true);
END $$;
CREATE FUNCTION teyza_registration.native_billing_begin_route(p_hash text,p_email text,p_proof text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT teyza_agent_assist.native_billing_begin(p_hash,p_email,p_proof)
$$;
CREATE FUNCTION teyza_registration.native_billing_confirm_route(p_hash text,p_proof text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT teyza_agent_assist.native_billing_confirm(p_hash,p_proof)
$$;
-- Only the dedicated Zoho mail service may reserve a message. A destination
-- and digest must match a current, approved native owner's saved challenge.
CREATE FUNCTION teyza_agent_assist.native_billing_mail_claim(p_proof text,p_email text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF p_proof IS NULL OR p_proof!~'^[0-9a-f]{64}$' OR p_email IS NULL THEN RETURN false; END IF;
 UPDATE teyza_agent_assist.native_billing_challenges h SET delivery_state='submitting'
 WHERE h.token_hash=p_proof AND h.email=p_email AND h.delivery_state IS NULL AND h.revoked_at IS NULL
 AND h.consumed_at IS NULL AND h.expires_at>clock_timestamp()
 AND teyza_agent_assist.native_commerce_registration(h.uid) IS NOT NULL;
 RETURN FOUND;
END $$;
CREATE FUNCTION teyza_agent_assist.native_billing_mail_finish(p_proof text,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('accepted','unconfirmed') THEN RETURN false; END IF;
 UPDATE teyza_agent_assist.native_billing_challenges SET delivery_state=p_state
 WHERE token_hash=p_proof AND delivery_state='submitting';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION teyza_registration.native_billing_status_route(text),teyza_registration.native_billing_begin_route(text,text,text),
 teyza_registration.native_billing_confirm_route(text,text),teyza_agent_assist.native_billing_mail_claim(text,text),
 teyza_agent_assist.native_billing_mail_finish(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.native_billing_status_route(text),teyza_registration.native_billing_begin_route(text,text,text),
 teyza_registration.native_billing_confirm_route(text,text),teyza_registration.native_selling_claim(text,uuid,text,text,text,boolean,boolean),
 teyza_registration.native_selling_read(text,text,text) TO teyza_commerce_payment;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_billing_mail_claim(text,text),
 teyza_agent_assist.native_billing_mail_finish(text,text) TO teyza_agent_mail_native;
-- ACL checks are resolved as migration owner, not as the restricted roles.
-- Name resolution itself requires schema USAGE, which the payment role must not have.
DO $$ BEGIN
 IF has_schema_privilege('teyza_commerce_payment','teyza_agent_assist','USAGE')
 OR has_table_privilege('teyza_commerce_payment','teyza_agent_assist.native_billing_contacts','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('teyza_commerce_payment','teyza_agent_assist.native_billing_challenges','SELECT,INSERT,UPDATE,DELETE')
 OR has_function_privilege('teyza_commerce_payment','teyza_registration.native_selling_reconcile(text)','EXECUTE')
 OR has_function_privilege('teyza_commerce_payment','teyza_agent_assist.native_billing_mail_claim(text,text)','EXECUTE')
 OR has_function_privilege('teyza_agent_mail_native','teyza_registration.native_selling_claim(text,uuid,text,text,text,boolean,boolean)','EXECUTE')
 OR has_table_privilege('teyza_agent_mail_native','teyza_agent_assist.native_billing_challenges','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'Native commerce ACL boundary failed'; END IF;
END $$;
SET LOCAL ROLE teyza_commerce_payment;
DO $$ BEGIN
 IF (teyza_registration.native_billing_status_route(repeat('0',64))->>'status') IS DISTINCT FROM '401'
 OR (teyza_registration.native_billing_begin_route(repeat('0',64),'fixture@example.invalid',repeat('1',64))->>'status') IS DISTINCT FROM '401'
 OR (teyza_registration.native_billing_confirm_route(repeat('0',64),repeat('1',64))->>'status') IS DISTINCT FROM '401'
 OR (teyza_registration.native_selling_claim(repeat('0',64),NULL,'live','PLN_jh46mc7utp2v2kh','teyza-selling-r99-monthly-v1',true,true)->>'status') IS DISTINCT FROM '401'
 THEN RAISE EXCEPTION 'Native commerce payment boundary failed'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE teyza_agent_mail_native;
DO $$ BEGIN
 IF teyza_agent_assist.native_billing_mail_claim(repeat('1',64),'fixture@example.invalid') IS DISTINCT FROM false
 OR teyza_agent_assist.native_billing_mail_finish(repeat('1',64),'accepted') IS DISTINCT FROM false
 THEN RAISE EXCEPTION 'Native commerce mail boundary failed'; END IF;
END $$;
RESET ROLE;
COMMIT;
