-- Address-only advertising. No coordinates fabricated, no location record or billing mutation.
BEGIN;
SET LOCAL lock_timeout='8s';
SET LOCAL statement_timeout='30s';
CREATE TABLE teyza_registration.owner_ad_address_confirmations(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL,
 address_snapshot jsonb NOT NULL,
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE teyza_registration.owner_ad_address_confirmations FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_real_review,teyza_staff_app,teyza_commerce_moderator;
CREATE FUNCTION teyza_registration.ad_address_snapshot(p_record jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog,pg_temp AS $fn$
 SELECT jsonb_build_object('address',p_record#>>'{location,address}','area',p_record#>>'{location,area}','city',p_record#>>'{location,city}','province',p_record#>>'{location,province}')
$fn$;
CREATE FUNCTION teyza_registration.advertising_address_ready(p_reg text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT EXISTS(SELECT 1 FROM teyza_registration.applications a WHERE a.registration_id=p_reg
  AND a.record#>>'{business,locationPublicationConsent}'='true'
  AND (CASE WHEN coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
    AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number'
    THEN (a.record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22 AND (a.record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 ELSE false END
    OR (length(btrim(coalesce(a.record#>>'{location,address}','')))>0 AND EXISTS(
      SELECT 1 FROM teyza_registration.owner_ad_address_confirmations c WHERE c.registration_id=a.registration_id AND c.owner_id=a.owner_id
       AND c.address_snapshot=teyza_registration.ad_address_snapshot(a.record)))))
$fn$;
CREATE FUNCTION teyza_registration.owner_confirm_ad_address(p_uid text,p_provider text,p_subject text,p_email text,p_reg text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE reg text; a teyza_registration.applications%ROWTYPE;
BEGIN
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL OR reg IS DISTINCT FROM p_reg THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=reg FOR UPDATE;
 IF NOT FOUND OR NOT teyza_registration.commerce_listing_active(reg)
 OR teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email) IS DISTINCT FROM reg
 THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_confirm IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 IF p_confirm THEN
  IF a.record#>>'{business,locationPublicationConsent}' IS DISTINCT FROM 'true'
   OR length(btrim(coalesce(a.record#>>'{location,address}','')))=0 THEN RETURN jsonb_build_object('status',409); END IF;
  INSERT INTO teyza_registration.owner_ad_address_confirmations(registration_id,owner_id,address_snapshot)
  VALUES(reg,a.owner_id,teyza_registration.ad_address_snapshot(a.record))
  ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,address_snapshot=excluded.address_snapshot,confirmed_at=clock_timestamp()
  WHERE owner_ad_address_confirmations.owner_id IS DISTINCT FROM excluded.owner_id OR owner_ad_address_confirmations.address_snapshot IS DISTINCT FROM excluded.address_snapshot;
 END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'state',CASE WHEN teyza_registration.advertising_address_ready(reg) THEN 'not_required' ELSE 'capture_required' END));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.ad_address_snapshot(jsonb),teyza_registration.advertising_address_ready(text),teyza_registration.owner_confirm_ad_address(text,text,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.owner_confirm_ad_address(text,text,text,text,text,boolean) TO teyza_commerce_api;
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
 IF p_environment='live' AND p_service='advertise' AND NOT teyza_registration.advertising_address_ready(reg) THEN RETURN jsonb_build_object('status',409); END IF;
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
CREATE OR REPLACE FUNCTION teyza_registration.commerce_publish_ad(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE now_at timestamptz:=clock_timestamp();
BEGIN
 UPDATE teyza_registration.commerce_advertising_campaigns c SET publication_state='published',starts_at=now_at,ends_at=now_at+make_interval(days=>7*p.blocks)
 FROM teyza_registration.commerce_growth_payments p,teyza_registration.applications a
 WHERE c.payment_id=p_id AND c.payment_id=p.payment_id AND a.registration_id=c.registration_id AND p.registration_id=c.registration_id
 AND c.publication_state='paid_pending_publication' AND p.service='advertise' AND p.state='paid' AND p.environment='live'
 AND teyza_registration.commerce_listing_active(c.registration_id) AND teyza_registration.advertising_address_ready(a.registration_id);
 RETURN FOUND;
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.commerce_public_ads(p_lat double precision,p_lon double precision,p_radius integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE ads jsonb;
BEGIN
 IF p_lat IS NULL OR p_lon IS NULL OR p_radius IS NULL OR p_lat NOT BETWEEN -35 AND -22 OR p_lon NOT BETWEEN 16 AND 34 OR p_radius NOT BETWEEN 1000 AND 20000
 THEN RETURN jsonb_build_object('status',400); END IF;
 WITH candidates AS MATERIALIZED (
 SELECT c.payment_id,c.registration_id,c.title,c.message,c.starts_at,c.ends_at,a.record,
  CASE WHEN coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
    AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number'
   THEN (a.record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22 AND (a.record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 ELSE false END AS mapped
 FROM teyza_registration.commerce_advertising_campaigns c
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_registration.applications a ON a.registration_id=c.registration_id
 WHERE c.publication_state='published' AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp()
 AND p.environment='live' AND p.state='paid' AND p.service='advertise' AND p.registration_id=c.registration_id
 AND teyza_registration.commerce_listing_active(c.registration_id) AND teyza_registration.advertising_address_ready(c.registration_id)
 ), nearby AS (
 SELECT * FROM candidates WHERE CASE WHEN mapped THEN teyza_registration.commerce_distance_m(p_lat,p_lon,(record#>>'{location,latitude}')::double precision,(record#>>'{location,longitude}')::double precision)<=p_radius ELSE false END
 ORDER BY starts_at DESC,payment_id LIMIT 8
 ), general AS (
 SELECT * FROM candidates WHERE NOT mapped
 ORDER BY md5(payment_id::text||floor(extract(epoch from statement_timestamp())/180)::text),payment_id LIMIT 2
 ), chosen AS (
 SELECT * FROM (SELECT * FROM nearby LIMIT (8-(SELECT count(*) FROM general))) n
 UNION ALL SELECT * FROM general
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',payment_id,'shopId',registration_id,
  'shopName',CASE WHEN mapped THEN record#>>'{business,name}' ELSE concat_ws(' · ',record#>>'{business,name}',nullif(record#>>'{location,city}',''),'Address-based') END,
  'title',title,'message',message,'sponsored',true,'source','vps_verified','locationScope',CASE WHEN mapped THEN 'nearby' ELSE 'address' END,
  'address',CASE WHEN NOT mapped THEN record#>>'{location,address}' END,
  'endsAt',floor(extract(epoch from ends_at)*1000)::bigint) ORDER BY mapped DESC,starts_at DESC,payment_id),'[]'::jsonb) INTO ads FROM chosen;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('ads',ads));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.approved_growth_admin_queue(p_token bytea)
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
  'locationReady',teyza_registration.advertising_address_ready(a.registration_id)) AS row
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
CREATE OR REPLACE FUNCTION teyza_registration.approved_growth_admin_publish(p_token bytea,p_payment uuid,p_note text,p_confirm boolean)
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
 IF NOT teyza_registration.advertising_address_ready(a.registration_id) THEN RETURN jsonb_build_object('status',409); END IF;
 IF teyza_registration.commerce_publish_ad(p_payment) IS DISTINCT FROM true THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.growth_ad_review_audit(payment_id,reviewer_id,note) VALUES(p_payment,who,btrim(p_note));
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','published'));
END $fn$;
COMMIT;
