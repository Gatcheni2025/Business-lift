-- Session-bound Admin review of approved-business GPS and paid advertisements.
-- No subscription mutation, provider calls, entitlement or automatic charge.
BEGIN;
CREATE TABLE teyza_registration.growth_ad_review_audit(
 payment_id uuid PRIMARY KEY REFERENCES teyza_registration.commerce_advertising_campaigns(payment_id) ON DELETE RESTRICT,
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 note text NOT NULL CHECK(length(btrim(note)) BETWEEN 12 AND 500)
);
REVOKE ALL ON TABLE teyza_registration.growth_ad_review_audit FROM PUBLIC,teyza_real_review,teyza_staff_app,teyza_commerce_api,teyza_commerce_payment,teyza_commerce_moderator;

CREATE FUNCTION teyza_registration.approved_growth_admin_queue(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; locations jsonb; ads jsonb; totals jsonb;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT coalesce(jsonb_agg(row ORDER BY submitted_at,request_id),'[]'::jsonb) INTO locations FROM (
  SELECT r.submitted_at,r.request_id,jsonb_build_object('id',r.request_id,'business',a.record#>>'{business,name}',
   'address',a.record#>>'{location,address}','area',a.record#>>'{location,area}','city',a.record#>>'{location,city}',
   'province',a.record#>>'{location,province}','latitude',r.latitude,'longitude',r.longitude,'accuracyM',r.accuracy_m,
   'submittedAt',r.submitted_at,'listingActive',teyza_registration.commerce_listing_active(a.registration_id),
   'advertisingClearance',EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance c WHERE c.registration_id=a.registration_id AND c.service='advertise' AND c.environment='live' AND c.revoked_at IS NULL)) AS row
  FROM teyza_registration.approved_location_followups r JOIN teyza_registration.applications a USING(registration_id)
  WHERE r.state='pending_review' ORDER BY r.submitted_at,r.request_id LIMIT 50
 ) x;
 SELECT coalesce(jsonb_agg(row ORDER BY paid_at,payment_id),'[]'::jsonb) INTO ads FROM (
  SELECT p.paid_at,c.payment_id,jsonb_build_object('id',c.payment_id,'business',a.record#>>'{business,name}',
  'title',c.title,'message',c.message,'amountCents',p.amount_cents,'days',7*p.blocks,'paidAt',p.paid_at,
  'listingActive',teyza_registration.commerce_listing_active(c.registration_id),
  'locationReady',coalesce(a.record#>>'{business,locationPublicationConsent}'='true'
   AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
   AND CASE WHEN jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number'
    THEN (a.record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22 AND (a.record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 ELSE false END,false)) AS row
  FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
  JOIN teyza_registration.applications a ON a.registration_id=c.registration_id
  WHERE c.publication_state='paid_pending_publication' AND p.state='paid' AND p.environment='live' AND p.service='advertise' AND p.registration_id=c.registration_id
  ORDER BY p.paid_at,c.payment_id LIMIT 50
 ) x;
 SELECT jsonb_build_object(
  'locationsPending',(SELECT count(*) FROM teyza_registration.approved_location_followups WHERE state='pending_review'),
  'awaitingCapture',(SELECT count(*) FROM teyza_registration.applications a WHERE a.status='approved' AND a.record#>>'{location,mapPublicationPending}'='true'
    AND NOT EXISTS(SELECT 1 FROM teyza_registration.approved_location_followups r WHERE r.registration_id=a.registration_id AND r.state='pending_review')),
  'adsPending',(SELECT count(*) FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
    WHERE c.publication_state='paid_pending_publication' AND p.state='paid' AND p.environment='live' AND p.service='advertise' AND p.registration_id=c.registration_id),
  'activeAds',(SELECT count(*) FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
    WHERE c.publication_state='published' AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp() AND p.environment='live' AND p.state='paid' AND p.service='advertise'
    AND teyza_registration.commerce_listing_active(c.registration_id)),
  'activeSelling',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_listing_active(a.registration_id) AND teyza_registration.commerce_selling_active(a.registration_id)),
  'sellingInitialPaidCents',(SELECT coalesce(sum(amount_cents),0) FROM teyza_registration.commerce_growth_payments WHERE environment='live' AND state='paid' AND service='sell'),
  'sellingRenewalPaidCents',(SELECT coalesce(sum(amount_cents),0) FROM teyza_registration.commerce_selling_renewals WHERE environment='live' AND state='paid'),
  'advertisingPaidCents',(SELECT coalesce(sum(amount_cents),0) FROM teyza_registration.commerce_growth_payments WHERE environment='live' AND state='paid' AND service='advertise')
 ) INTO totals;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'totals',totals,'locations',locations,'advertisements',ads));
END $fn$;

CREATE FUNCTION teyza_registration.approved_growth_admin_location(p_token bytea,p_request uuid,p_decision text,p_note text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; login text;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_request IS NULL OR p_confirm IS DISTINCT FROM true OR p_decision IS NULL OR p_decision NOT IN ('approve','needs_correction')
 OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT login_email INTO login FROM teyza.staff_credentials WHERE account_id=who AND enabled;
 -- Reuse the installed root-owned verification routine. The staff identity
 -- comes exclusively from the original active Admin session, not the browser.
 IF login IS NULL OR teyza_registration.approved_location_review(p_request,login,p_decision,p_note,true) IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',CASE WHEN p_decision='approve' THEN 'approved' ELSE 'needs_correction' END));
END $fn$;

CREATE FUNCTION teyza_registration.approved_growth_admin_publish(p_token bytea,p_payment uuid,p_note text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; a teyza_registration.applications%ROWTYPE; c teyza_registration.commerce_advertising_campaigns%ROWTYPE;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_payment IS NULL OR p_confirm IS DISTINCT FROM true OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]'
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO c FROM teyza_registration.commerce_advertising_campaigns WHERE payment_id=p_payment FOR UPDATE;
 IF NOT FOUND OR c.publication_state<>'paid_pending_publication' THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=c.registration_id FOR UPDATE;
 IF NOT FOUND OR a.owner_id=who OR EXISTS(SELECT 1 FROM teyza_registration.owner_intake o JOIN teyza_registration.public_final_submissions f USING(intake_id)
  JOIN teyza.accounts u ON u.id=who WHERE f.registration_id=a.registration_id AND lower(btrim(o.verified_email))=lower(btrim(u.email)))
 THEN RETURN jsonb_build_object('status',403); END IF;
 IF NOT (CASE WHEN jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number'
  THEN (a.record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22 AND (a.record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 ELSE false END)
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF teyza_registration.commerce_publish_ad(p_payment) IS DISTINCT FROM true THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.growth_ad_review_audit(payment_id,reviewer_id,note) VALUES(p_payment,who,btrim(p_note));
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','published'));
END $fn$;

REVOKE ALL ON FUNCTION teyza_registration.approved_growth_admin_queue(bytea),teyza_registration.approved_growth_admin_location(bytea,uuid,text,text,boolean),teyza_registration.approved_growth_admin_publish(bytea,uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.approved_growth_admin_queue(bytea),teyza_registration.approved_growth_admin_location(bytea,uuid,text,text,boolean),teyza_registration.approved_growth_admin_publish(bytea,uuid,text,boolean) TO teyza_real_review;
COMMIT;
