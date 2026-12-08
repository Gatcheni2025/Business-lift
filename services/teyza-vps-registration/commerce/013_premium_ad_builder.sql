-- Immutable creative attached to the exact checkout draft revision.
BEGIN;
SET LOCAL lock_timeout='8s';
SET LOCAL statement_timeout='30s';
CREATE TABLE teyza_registration.ad_creative_assets(
 creative_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 offer_price text NOT NULL CHECK(length(btrim(offer_price)) BETWEEN 1 AND 40 AND offer_price!~'[[:cntrl:]]'),
 area text NOT NULL CHECK(length(btrim(area)) BETWEEN 2 AND 80 AND area!~'[[:cntrl:]]'),
 jpeg bytea NOT NULL CHECK(octet_length(jpeg) BETWEEN 128 AND 524288 AND substring(jpeg from 1 for 3)=decode('ffd8ff','hex') AND substring(jpeg from octet_length(jpeg)-1 for 2)=decode('ffd9','hex')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ad_creative_registration ON teyza_registration.ad_creative_assets(registration_id);
REVOKE ALL ON TABLE teyza_registration.ad_creative_assets FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_commerce_moderator,teyza_real_review,teyza_staff_app,teyza_public_evidence;
CREATE FUNCTION teyza_registration.owner_ad_creative_read(p_uid text,p_provider text,p_subject text,p_email text,p_reg text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reg text; d jsonb; photo text; campaign jsonb;
BEGIN
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL OR reg IS DISTINCT FROM p_reg OR NOT teyza_registration.commerce_listing_active(reg) THEN RETURN jsonb_build_object('status',403); END IF;
 d:=teyza_registration.public_owner_growth(p_uid,p_provider,p_subject,p_email,NULL,NULL);
 IF d->>'status' IS DISTINCT FROM '200' OR d#>>'{result,registrationId}' IS DISTINCT FROM reg THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT encode(i.jpeg,'base64') INTO photo FROM teyza_registration.ad_creative_assets i WHERE i.registration_id=reg AND i.creative_id::text=d#>>'{result,advertise,details,creativeId}';
 SELECT jsonb_build_object('reference',p.reference,'state',CASE WHEN c.publication_state='published' AND c.ends_at<=clock_timestamp() THEN 'expired' ELSE c.publication_state END,'startsAt',c.starts_at,'endsAt',c.ends_at)
 INTO campaign FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE c.registration_id=reg AND p.registration_id=reg AND p.environment='live' AND p.service='advertise' AND p.state='paid' ORDER BY p.paid_at DESC,p.payment_id DESC LIMIT 1;
 RETURN jsonb_build_object('status',200,'result',(d->'result')||jsonb_build_object('imageBase64',photo,'campaign',campaign));
END $fn$;
CREATE FUNCTION teyza_registration.owner_ad_creative_save(p_uid text,p_provider text,p_subject text,p_email text,p_reg text,p_revision integer,p_details jsonb,p_jpeg bytea,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reg text; saved jsonb; core jsonb; id uuid; a teyza_registration.applications%ROWTYPE;
BEGIN
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL OR reg IS DISTINCT FROM p_reg OR NOT teyza_registration.commerce_listing_active(reg) THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=reg FOR UPDATE;
 IF NOT FOUND OR NOT teyza_registration.commerce_listing_active(reg) OR teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email) IS DISTINCT FROM reg THEN RETURN jsonb_build_object('status',403); END IF;
 IF NOT teyza_registration.advertising_address_ready(reg) THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_consent IS DISTINCT FROM true OR jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR NOT(p_details ?& ARRAY['title','message','mode','capped','blocks','offerPrice','area'])
 OR (SELECT count(*) FROM jsonb_object_keys(p_details))<>7 OR jsonb_typeof(p_details->'offerPrice') IS DISTINCT FROM 'string' OR jsonb_typeof(p_details->'area') IS DISTINCT FROM 'string'
 OR length(btrim(p_details->>'offerPrice')) NOT BETWEEN 1 AND 40 OR length(btrim(p_details->>'area')) NOT BETWEEN 2 AND 80 OR (p_details->>'offerPrice')~'[[:cntrl:]]' OR (p_details->>'area')~'[[:cntrl:]]'
 OR p_jpeg IS NULL OR octet_length(p_jpeg) NOT BETWEEN 128 AND 524288 OR substring(p_jpeg from 1 for 3)<>decode('ffd8ff','hex') OR substring(p_jpeg from octet_length(p_jpeg)-1 for 2)<>decode('ffd9','hex') THEN RETURN jsonb_build_object('status',400); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments p WHERE p.registration_id=reg AND p.environment='live' AND p.service='advertise' AND p.state IN ('initializing','pending','refund_review')) THEN RETURN jsonb_build_object('status',409); END IF;
 core:=p_details-ARRAY['offerPrice','area'];
 saved:=teyza_registration.public_owner_growth(p_uid,p_provider,p_subject,p_email,p_revision,jsonb_build_object('registrationId',reg,'service','advertise','details',core));
 IF saved->>'status' IS DISTINCT FROM '200' THEN RETURN saved; END IF;
 INSERT INTO teyza_registration.ad_creative_assets(registration_id,offer_price,area,jpeg) VALUES(reg,btrim(p_details->>'offerPrice'),btrim(p_details->>'area'),p_jpeg) RETURNING creative_id INTO id;
 UPDATE teyza_registration.owner_growth_drafts SET draft=core||jsonb_build_object('creativeId',id,'offerPrice',btrim(p_details->>'offerPrice'),'area',btrim(p_details->>'area')) WHERE registration_id=reg AND service='advertise' AND revision=p_revision+1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Concurrent creative revision'; END IF;
 DELETE FROM teyza_registration.ad_creative_assets i WHERE i.registration_id=reg AND i.creative_id<>id AND NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments p WHERE p.registration_id=reg AND p.draft->>'creativeId'=i.creative_id::text);
 RETURN teyza_registration.owner_ad_creative_read(p_uid,p_provider,p_subject,p_email,p_reg);
END $fn$;
CREATE FUNCTION teyza_registration.public_paid_ad_image(p_payment uuid)
RETURNS bytea LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT i.jpeg FROM teyza_registration.commerce_advertising_campaigns c
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_registration.ad_creative_assets i ON i.registration_id=c.registration_id AND i.creative_id::text=p.draft->>'creativeId'
 WHERE c.payment_id=p_payment AND p.registration_id=c.registration_id AND p.service='advertise' AND p.environment='live' AND p.state='paid' AND c.publication_state='published'
 AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp() AND teyza_registration.commerce_listing_active(c.registration_id) AND teyza_registration.advertising_address_ready(c.registration_id)
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.owner_ad_creative_read(text,text,text,text,text),teyza_registration.owner_ad_creative_save(text,text,text,text,text,integer,jsonb,bytea,boolean),teyza_registration.public_paid_ad_image(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.owner_ad_creative_read(text,text,text,text,text),teyza_registration.owner_ad_creative_save(text,text,text,text,text,integer,jsonb,bytea,boolean),teyza_registration.public_paid_ad_image(uuid) TO teyza_commerce_api;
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
  IF p_environment='live' AND d ? 'creativeId' AND NOT EXISTS(SELECT 1 FROM teyza_registration.ad_creative_assets i WHERE i.registration_id=reg AND i.creative_id::text=d->>'creativeId' AND i.offer_price=d->>'offerPrice' AND i.area=d->>'area') THEN RETURN jsonb_build_object('status',409); END IF;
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
 AND teyza_registration.commerce_listing_active(c.registration_id) AND teyza_registration.advertising_address_ready(a.registration_id)
 AND (NOT(p.draft ? 'creativeId') OR EXISTS(SELECT 1 FROM teyza_registration.ad_creative_assets i WHERE i.registration_id=c.registration_id AND i.creative_id::text=p.draft->>'creativeId' AND i.offer_price=p.draft->>'offerPrice' AND i.area=p.draft->>'area'));
 RETURN FOUND;
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.commerce_public_ads(p_lat double precision,p_lon double precision,p_radius integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE ads jsonb;
BEGIN
 IF p_lat IS NULL OR p_lon IS NULL OR p_radius IS NULL OR p_lat NOT BETWEEN -35 AND -22 OR p_lon NOT BETWEEN 16 AND 34 OR p_radius NOT BETWEEN 1000 AND 20000
 THEN RETURN jsonb_build_object('status',400); END IF;
 WITH candidates AS MATERIALIZED (
 SELECT c.payment_id,c.registration_id,c.title,c.message,c.starts_at,c.ends_at,a.record,i.creative_id,i.offer_price,i.area,
  CASE WHEN coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
    AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number'
   THEN (a.record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22 AND (a.record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 ELSE false END AS mapped
 FROM teyza_registration.commerce_advertising_campaigns c
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_registration.applications a ON a.registration_id=c.registration_id
 LEFT JOIN teyza_registration.ad_creative_assets i ON i.registration_id=c.registration_id AND i.creative_id::text=p.draft->>'creativeId'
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
  'title',title,'message',message,'offerPrice',offer_price,'area',coalesce(area,record#>>'{location,area}'),'imageUrl',CASE WHEN creative_id IS NOT NULL THEN 'https://teyza.co.za/api/commerce/v1/ad-image?id='||payment_id::text END,'sponsored',true,'source','vps_verified','locationScope',CASE WHEN mapped THEN 'nearby' ELSE 'address' END,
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
  'title',c.title,'message',c.message,'offerPrice',i.offer_price,'area',i.area,'creativeRequired',p.draft ? 'creativeId','imageBase64',encode(i.jpeg,'base64'),'amountCents',p.amount_cents,'days',7*p.blocks,'paidAt',p.paid_at,
  'listingActive',teyza_registration.commerce_listing_active(c.registration_id),
  'locationReady',teyza_registration.advertising_address_ready(a.registration_id)) AS row
  FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
  JOIN teyza_registration.applications a ON a.registration_id=c.registration_id
  LEFT JOIN teyza_registration.ad_creative_assets i ON i.registration_id=c.registration_id AND i.creative_id::text=p.draft->>'creativeId'
  WHERE c.publication_state='paid_pending_publication' AND p.state='paid' AND p.environment='live' AND p.service='advertise' AND p.registration_id=c.registration_id
  ORDER BY p.paid_at,c.payment_id LIMIT 8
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
COMMIT;
