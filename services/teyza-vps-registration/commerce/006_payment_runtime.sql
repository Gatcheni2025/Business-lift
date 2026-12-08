-- Private website payment route and webhook reconciliation. No live configuration.
BEGIN;
CREATE OR REPLACE FUNCTION teyza_registration.commerce_growth_claim(p_uid text,p_provider text,p_subject text,p_email text,
 p_service text,p_revision integer,p_id uuid,p_environment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE owner jsonb; reg text; d jsonb; n integer; p teyza_registration.commerce_growth_payments%ROWTYPE;
BEGIN
 IF p_service IS NULL OR p_service NOT IN ('sell','advertise') OR p_environment IS NULL OR p_environment NOT IN ('test','live')
  OR p_revision IS NULL OR p_revision<1 OR p_id IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 -- Monthly auto-renewal is not yet integrated. Never sell a one-off charge as a live subscription.
 IF p_service='sell' AND p_environment='live' THEN RETURN jsonb_build_object('status',503); END IF;
 owner:=teyza_registration.public_owner_growth(p_uid,p_provider,p_subject,p_email,NULL,NULL);
 IF owner->>'status' IS DISTINCT FROM '200' THEN RETURN jsonb_build_object('status',403); END IF;
 reg:=owner#>>'{result,registrationId}';
 IF NOT teyza_registration.commerce_listing_active(reg) THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM 1 FROM teyza_registration.applications WHERE registration_id=reg FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 owner:=teyza_registration.public_owner_growth(p_uid,p_provider,p_subject,p_email,NULL,NULL);
 IF owner->>'status' IS DISTINCT FROM '200' OR owner#>>'{result,registrationId}' IS DISTINCT FROM reg THEN RETURN jsonb_build_object('status',403); END IF;
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance c WHERE c.registration_id=reg
  AND c.service=p_service AND c.environment=p_environment AND c.revoked_at IS NULL) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO p FROM teyza_registration.commerce_growth_payments WHERE registration_id=reg
  AND service=p_service AND environment=p_environment AND state IN ('initializing','pending','refund_review');
 IF FOUND THEN
  IF p.draft_revision<>p_revision OR p.state='refund_review' THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_growth_projection(p,false));
 END IF;
 d:=owner->'result'->p_service;
 IF d IS NULL OR d->>'revision' IS DISTINCT FROM p_revision::text THEN RETURN jsonb_build_object('status',409); END IF;
 d:=d->'details';
 IF p_service='sell' THEN
  IF d IS DISTINCT FROM '{"interested":true}'::jsonb THEN RETURN jsonb_build_object('status',400); END IF;
  n:=1;
 ELSE
  IF d->>'mode' IS DISTINCT FROM 'once' OR d->>'capped' IS DISTINCT FROM 'true'
   OR coalesce(d->>'blocks','') !~ '^([1-9]|[1-4][0-9]|5[0-2])$'
   OR length(coalesce(d->>'title','')) NOT BETWEEN 5 AND 80
   OR length(coalesce(d->>'message','')) NOT BETWEEN 12 AND 240 THEN RETURN jsonb_build_object('status',400); END IF;
  n:=(d->>'blocks')::integer;
 END IF;
 IF p_environment='live' AND (
  (p_service='advertise' AND EXISTS(SELECT 1 FROM teyza_registration.commerce_advertising_campaigns WHERE registration_id=reg AND (publication_state='paid_pending_publication' OR (ends_at>clock_timestamp() AND publication_state='published'))))
  OR (p_service='sell' AND EXISTS(SELECT 1 FROM teyza_registration.commerce_selling_entitlements WHERE registration_id=reg AND ends_at>clock_timestamp()))
 ) THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.commerce_growth_payments(payment_id,registration_id,service,environment,reference,email,draft_revision,draft,blocks,amount_cents)
 VALUES(p_id,reg,p_service,p_environment,'TZG-'||replace(p_id::text,'-',''),lower(btrim(p_email)),p_revision,d,n,
  CASE WHEN p_service='sell' THEN 9900 ELSE 2900*n END) RETURNING * INTO p;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_growth_projection(p,true));
END $fn$;

CREATE FUNCTION teyza_registration.commerce_advertising_by_reference(p_ref text,p_env text)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT coalesce((SELECT jsonb_build_object('status',200,'result',teyza_registration.commerce_growth_projection(p,false))
 FROM teyza_registration.commerce_growth_payments p WHERE p.reference=p_ref AND p.environment=p_env AND p.service='advertise'),jsonb_build_object('status',404))
$fn$;
CREATE FUNCTION teyza_registration.commerce_payment_references(p_uid text,p_provider text,p_subject text,p_email text,p_env text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE reg text; sell_ref text; ad_ref text;
BEGIN
 IF p_env IS NULL OR p_env NOT IN ('test','live') THEN RETURN jsonb_build_object('status',400); END IF;
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT p.reference INTO sell_ref FROM teyza_registration.commerce_selling_subscriptions s JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE s.registration_id=reg AND s.environment=p_env AND s.owner_uid=p_uid AND s.provider_id=p_provider AND s.provider_subject=p_subject AND s.email=lower(btrim(p_email));
 SELECT reference INTO ad_ref FROM teyza_registration.commerce_growth_payments
 WHERE registration_id=reg AND environment=p_env AND service='advertise' ORDER BY claimed_at DESC,payment_id DESC LIMIT 1;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'sellReference',sell_ref,'advertiseReference',ad_ref,
 'listingActive',teyza_registration.commerce_listing_active(reg),'sellingActive',teyza_registration.commerce_selling_active(reg)));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.commerce_advertising_by_reference(text,text),teyza_registration.commerce_payment_references(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.commerce_advertising_by_reference(text,text),teyza_registration.commerce_payment_references(text,text,text,text,text) TO teyza_commerce_payment;
COMMIT;
