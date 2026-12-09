-- Template metadata stays with immutable creative snapshots; no payment mutations.
BEGIN;
SET LOCAL lock_timeout='8s';
SET LOCAL statement_timeout='30s';
ALTER TABLE teyza_registration.ad_creative_assets ADD COLUMN template_key text NOT NULL DEFAULT 'classic_teyza' CHECK(template_key IN ('classic_teyza','corporate_blue','retail_sale','food_dark','food_bright','training_workshop'));
ALTER TABLE teyza_registration.admin_ad_campaigns ADD COLUMN template_key text NOT NULL DEFAULT 'classic_teyza' CHECK(template_key IN ('classic_teyza','corporate_blue','retail_sale','food_dark','food_bright','training_workshop'));
CREATE OR REPLACE FUNCTION teyza_registration.owner_ad_creative_save(p_uid text,p_provider text,p_subject text,p_email text,p_reg text,p_revision integer,p_details jsonb,p_jpeg bytea,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reg text; saved jsonb; core jsonb; id uuid; a teyza_registration.applications%ROWTYPE; active_payment uuid; paid_blocks integer;
BEGIN
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL OR reg IS DISTINCT FROM p_reg OR NOT teyza_registration.commerce_listing_active(reg) THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=reg FOR UPDATE;
 IF NOT FOUND OR NOT teyza_registration.commerce_listing_active(reg) OR teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email) IS DISTINCT FROM reg THEN RETURN jsonb_build_object('status',403); END IF;
 IF NOT teyza_registration.advertising_address_ready(reg) THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_consent IS DISTINCT FROM true OR jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR NOT(p_details ?& ARRAY['title','message','mode','capped','blocks','offerPrice','area'])
 OR (SELECT count(*) FROM jsonb_object_keys(p_details-'templateKey'))<>7 OR (p_details ? 'templateKey' AND (jsonb_typeof(p_details->'templateKey') IS DISTINCT FROM 'string' OR p_details->>'templateKey' NOT IN ('classic_teyza','corporate_blue','retail_sale','food_dark','food_bright','training_workshop'))) OR jsonb_typeof(p_details->'offerPrice') IS DISTINCT FROM 'string' OR jsonb_typeof(p_details->'area') IS DISTINCT FROM 'string'
 OR length(btrim(p_details->>'offerPrice')) NOT BETWEEN 1 AND 40 OR length(btrim(p_details->>'area')) NOT BETWEEN 2 AND 80 OR (p_details->>'offerPrice')~'[[:cntrl:]]' OR (p_details->>'area')~'[[:cntrl:]]'
 OR p_jpeg IS NULL OR octet_length(p_jpeg) NOT BETWEEN 128 AND 524288 OR substring(p_jpeg from 1 for 3)<>decode('ffd8ff','hex') OR substring(p_jpeg from octet_length(p_jpeg)-1 for 2)<>decode('ffd9','hex') THEN RETURN jsonb_build_object('status',400); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments p WHERE p.registration_id=reg AND p.environment='live' AND p.service='advertise' AND p.state IN ('initializing','pending','refund_review')) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT c.payment_id,p.blocks INTO active_payment,paid_blocks FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE c.registration_id=reg AND p.registration_id=reg AND p.service='advertise' AND p.environment='live' AND p.state='paid'
 AND (c.publication_state='paid_pending_publication' OR (c.publication_state='published' AND c.ends_at>clock_timestamp()))
 ORDER BY p.paid_at DESC LIMIT 1 FOR UPDATE OF c;
 IF active_payment IS NOT NULL AND (p_details->>'mode' IS DISTINCT FROM 'once' OR p_details->'capped' IS DISTINCT FROM 'true'::jsonb OR p_details->>'blocks' IS DISTINCT FROM paid_blocks::text) THEN RETURN jsonb_build_object('status',409); END IF;
 core:=p_details-ARRAY['offerPrice','area','templateKey'];
 saved:=teyza_registration.public_owner_growth(p_uid,p_provider,p_subject,p_email,p_revision,jsonb_build_object('registrationId',reg,'service','advertise','details',core));
 IF saved->>'status' IS DISTINCT FROM '200' THEN RETURN saved; END IF;
 INSERT INTO teyza_registration.ad_creative_assets(registration_id,offer_price,area,jpeg,template_key) VALUES(reg,btrim(p_details->>'offerPrice'),btrim(p_details->>'area'),p_jpeg,coalesce(p_details->>'templateKey','classic_teyza')) RETURNING creative_id INTO id;
 UPDATE teyza_registration.owner_growth_drafts SET draft=core||jsonb_build_object('creativeId',id,'offerPrice',btrim(p_details->>'offerPrice'),'area',btrim(p_details->>'area'),'templateKey',coalesce(p_details->>'templateKey','classic_teyza')) WHERE registration_id=reg AND service='advertise' AND revision=p_revision+1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Concurrent creative revision'; END IF;
 IF active_payment IS NOT NULL THEN
  UPDATE teyza_registration.paid_ad_creative_revisions SET state='superseded' WHERE payment_id=active_payment AND state='pending_review';
  INSERT INTO teyza_registration.paid_ad_creative_revisions(payment_id,registration_id,draft_revision,creative_id,title,message)
  VALUES(active_payment,reg,p_revision+1,id,btrim(core->>'title'),btrim(core->>'message'));
 END IF;
 DELETE FROM teyza_registration.ad_creative_assets i WHERE i.registration_id=reg AND i.creative_id<>id AND NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments p WHERE p.registration_id=reg AND p.draft->>'creativeId'=i.creative_id::text) AND NOT EXISTS(SELECT 1 FROM teyza_registration.paid_ad_creative_revisions v WHERE v.creative_id=i.creative_id);
 RETURN teyza_registration.owner_ad_creative_read(p_uid,p_provider,p_subject,p_email,p_reg);
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.admin_ad_create(p_token bytea,p_id uuid,p_reg text,p_details jsonb,p_jpeg bytea,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; existing teyza_registration.admin_ad_campaigns%ROWTYPE;
BEGIN
 who:=teyza_registration.active_admin(p_token);IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_reg IS NULL OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]'
 OR jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR NOT(p_details ?& ARRAY['title','message','offerPrice','area','blocks','confirmed'])
 OR (SELECT count(*) FROM jsonb_object_keys(p_details-'templateKey'))<>6 OR (p_details ? 'templateKey' AND (jsonb_typeof(p_details->'templateKey') IS DISTINCT FROM 'string' OR p_details->>'templateKey' NOT IN ('classic_teyza','corporate_blue','retail_sale','food_dark','food_bright','training_workshop'))) OR p_details->'confirmed' IS DISTINCT FROM 'true'::jsonb
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['title','message','offerPrice','area']) k WHERE jsonb_typeof(p_details->k) IS DISTINCT FROM 'string' OR (p_details->>k)~'[[:cntrl:]]')
 OR length(btrim(p_details->>'title')) NOT BETWEEN 5 AND 80 OR length(btrim(p_details->>'message')) NOT BETWEEN 12 AND 240
 OR length(btrim(p_details->>'offerPrice')) NOT BETWEEN 1 AND 40 OR length(btrim(p_details->>'area')) NOT BETWEEN 2 AND 80
 OR jsonb_typeof(p_details->'blocks') IS DISTINCT FROM 'number' OR coalesce(p_details->>'blocks','') !~ '^([1-9]|[1-4][0-9]|5[0-2])$'
 OR p_jpeg IS NULL OR octet_length(p_jpeg) NOT BETWEEN 128 AND 524288 OR substring(p_jpeg from 1 for 3)<>decode('ffd8ff','hex') OR substring(p_jpeg from octet_length(p_jpeg)-1 for 2)<>decode('ffd9','hex')
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM 1 FROM teyza_registration.applications WHERE registration_id=p_reg FOR UPDATE;
 IF NOT FOUND OR NOT teyza_registration.admin_ad_business_eligible(p_reg) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO existing FROM teyza_registration.admin_ad_campaigns WHERE id=p_id;
 IF FOUND THEN
  IF existing.creator_id=who AND existing.registration_id=p_reg AND existing.title=btrim(p_details->>'title') AND existing.message=btrim(p_details->>'message')
  AND existing.offer_price=btrim(p_details->>'offerPrice') AND existing.area=btrim(p_details->>'area') AND existing.blocks=(p_details->>'blocks')::int
  AND existing.jpeg=p_jpeg AND existing.authorization_note=btrim(p_note) AND existing.template_key=coalesce(p_details->>'templateKey','classic_teyza')
  THEN RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',p_id,'state',existing.state)); END IF;
  RETURN jsonb_build_object('status',409);
 END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments WHERE payment_id=p_id) THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.admin_ad_campaigns(id,registration_id,creator_id,authorization_note,title,message,offer_price,area,blocks,jpeg,template_key)
 VALUES(p_id,p_reg,who,btrim(p_note),btrim(p_details->>'title'),btrim(p_details->>'message'),btrim(p_details->>'offerPrice'),btrim(p_details->>'area'),(p_details->>'blocks')::integer,p_jpeg,coalesce(p_details->>'templateKey','classic_teyza'));
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',p_id,'state','pending_review'));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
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
  SELECT p.paid_at,c.payment_id,jsonb_build_object('id',coalesce(v.id,c.payment_id),'business',a.record#>>'{business,name}',
  'revisionReview',v.id IS NOT NULL,'title',coalesce(v.title,c.title),'message',coalesce(v.message,c.message),'offerPrice',i.offer_price,'area',i.area,'templateKey',coalesce(i.template_key,'classic_teyza'),'creativeRequired',(v.id IS NOT NULL OR p.draft ? 'creativeId'),'imageBase64',encode(i.jpeg,'base64'),'amountCents',p.amount_cents,'days',7*p.blocks,'paidAt',p.paid_at,
  'listingActive',teyza_registration.commerce_listing_active(c.registration_id),
  'locationReady',teyza_registration.advertising_address_ready(a.registration_id)) AS row
  FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
  JOIN teyza_registration.applications a ON a.registration_id=c.registration_id
  LEFT JOIN LATERAL (SELECT v.* FROM teyza_registration.paid_ad_creative_revisions v WHERE v.payment_id=c.payment_id AND v.registration_id=c.registration_id AND v.state='pending_review' ORDER BY v.draft_revision DESC LIMIT 1) v ON true
 LEFT JOIN teyza_registration.ad_creative_assets i ON i.registration_id=c.registration_id AND i.creative_id::text=coalesce(v.creative_id::text,p.draft->>'creativeId')
  WHERE (c.publication_state='paid_pending_publication' OR (c.publication_state='published' AND c.ends_at>statement_timestamp() AND v.id IS NOT NULL)) AND p.state='paid' AND p.environment='live' AND p.service='advertise' AND p.registration_id=c.registration_id
  ORDER BY p.paid_at,c.payment_id LIMIT 8
 ) x;
 SELECT jsonb_build_object(
  'locationsPending',(SELECT count(*) FROM teyza_registration.approved_location_followups WHERE state='pending_review'),
  'awaitingCapture',(SELECT count(*) FROM teyza_registration.applications a WHERE a.status='approved' AND a.record#>>'{location,mapPublicationPending}'='true'
    AND NOT EXISTS(SELECT 1 FROM teyza_registration.approved_location_followups r WHERE r.registration_id=a.registration_id AND r.state='pending_review')),
  'adsPending',(SELECT count(*) FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
    WHERE (c.publication_state='paid_pending_publication' OR (c.publication_state='published' AND c.ends_at>statement_timestamp() AND EXISTS(SELECT 1 FROM teyza_registration.paid_ad_creative_revisions v WHERE v.payment_id=c.payment_id AND v.state='pending_review'))) AND p.state='paid' AND p.environment='live' AND p.service='advertise' AND p.registration_id=c.registration_id),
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
CREATE OR REPLACE FUNCTION teyza_registration.admin_ad_studio(p_token bytea,p_offset integer,p_search text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; business_rows jsonb; staff_rows jsonb; paid_rows jsonb; staff_count integer; paid_count integer;
BEGIN
 who:=teyza_registration.active_admin(p_token);IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR p_search IS NULL OR length(p_search)>100 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO business_rows FROM (
 SELECT jsonb_build_object('id',a.registration_id,'name',a.record#>>'{business,name}','area',coalesce(nullif(a.record#>>'{location,area}',''),a.record#>>'{location,city}'),'address',a.record#>>'{location,address}','mapPending',coalesce(a.record#>>'{location,mapPublicationPending}'='true',false) OR jsonb_typeof(a.record#>'{location,latitude}') IS DISTINCT FROM 'number' OR jsonb_typeof(a.record#>'{location,longitude}') IS DISTINCT FROM 'number') row
 FROM teyza_registration.applications a WHERE teyza_registration.admin_ad_business_eligible(a.registration_id)
 AND (p_search='' OR strpos(lower(coalesce(a.record#>>'{business,name}','')),lower(p_search))>0)
 ORDER BY lower(a.record#>>'{business,name}'),a.registration_id LIMIT 100) b;
 SELECT count(*)::int INTO staff_count FROM teyza_registration.admin_ad_campaigns;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO staff_rows FROM (
 SELECT jsonb_build_object('id',c.id,'business',a.record#>>'{business,name}','title',c.title,'message',c.message,'offerPrice',c.offer_price,'area',c.area,'templateKey',c.template_key,'imageBase64',encode(c.jpeg,'base64'),
 'days',7*c.blocks,'state',CASE WHEN c.state='published' AND c.ends_at<=statement_timestamp() THEN 'expired' ELSE c.state END,
 'canPublish',c.state='pending_review' AND teyza_registration.admin_ad_business_eligible(c.registration_id),
 'canWithdraw',c.state IN ('pending_review','published'),'authorizationNote',c.authorization_note,'startsAt',c.starts_at,'endsAt',c.ends_at) row
 FROM teyza_registration.admin_ad_campaigns c JOIN teyza_registration.applications a USING(registration_id)
 ORDER BY CASE WHEN c.state='pending_review' THEN 0 ELSE 1 END,c.created_at DESC,c.id LIMIT 4 OFFSET p_offset) x;
 SELECT count(*)::int INTO paid_count FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE c.publication_state='published' AND p.environment='live' AND p.state='paid' AND p.service='advertise' AND p.registration_id=c.registration_id;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO paid_rows FROM (
 SELECT jsonb_build_object('id',c.payment_id,'business',a.record#>>'{business,name}','title',coalesce(v.title,c.title),'message',coalesce(v.message,c.message),
 'offerPrice',i.offer_price,'area',coalesce(i.area,a.record#>>'{location,area}'),'templateKey',coalesce(i.template_key,'classic_teyza'),'imageBase64',encode(i.jpeg,'base64'),'creativeRequired',(v.id IS NOT NULL OR p.draft ? 'creativeId'),
 'days',7*p.blocks,'amountCents',p.amount_cents,'state',CASE WHEN c.ends_at<=statement_timestamp() THEN 'expired' WHEN NOT teyza_registration.commerce_listing_active(c.registration_id) OR NOT teyza_registration.advertising_address_ready(c.registration_id) THEN 'held' ELSE 'published' END,
 'startsAt',c.starts_at,'endsAt',c.ends_at) row
 FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_registration.applications a ON a.registration_id=c.registration_id
 LEFT JOIN LATERAL (SELECT v.* FROM teyza_registration.paid_ad_creative_revisions v WHERE v.payment_id=c.payment_id AND v.registration_id=c.registration_id AND v.state='published' ORDER BY v.draft_revision DESC LIMIT 1) v ON true
 LEFT JOIN teyza_registration.ad_creative_assets i ON i.registration_id=c.registration_id AND i.creative_id::text=coalesce(v.creative_id::text,p.draft->>'creativeId')
 WHERE c.publication_state='published' AND p.environment='live' AND p.state='paid' AND p.service='advertise' AND p.registration_id=c.registration_id
 ORDER BY c.starts_at DESC,c.payment_id LIMIT 4 OFFSET p_offset) x;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'businesses',business_rows,'staffAds',staff_rows,'paidAds',paid_rows,'staffCount',staff_count,'paidCount',paid_count,'offset',p_offset));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.commerce_public_ads(p_lat double precision,p_lon double precision,p_radius integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE ads jsonb; promos jsonb;
BEGIN
 IF p_lat IS NULL OR p_lon IS NULL OR p_radius IS NULL OR p_lat NOT BETWEEN -35 AND -22 OR p_lon NOT BETWEEN 16 AND 34 OR p_radius NOT BETWEEN 1000 AND 20000
 THEN RETURN jsonb_build_object('status',400); END IF;
 WITH candidates AS MATERIALIZED (
 SELECT c.payment_id,c.registration_id,coalesce(v.title,c.title) AS title,coalesce(v.message,c.message) AS message,c.starts_at,c.ends_at,a.record,i.creative_id,i.offer_price,i.area,coalesce(i.template_key,'classic_teyza') AS template_key,v.id AS creative_version,
  CASE WHEN coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
    AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number'
   THEN (a.record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22 AND (a.record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 ELSE false END AS mapped
 FROM teyza_registration.commerce_advertising_campaigns c
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_registration.applications a ON a.registration_id=c.registration_id
 LEFT JOIN LATERAL (SELECT v.* FROM teyza_registration.paid_ad_creative_revisions v WHERE v.payment_id=c.payment_id AND v.registration_id=c.registration_id AND v.state='published' ORDER BY v.draft_revision DESC LIMIT 1) v ON true
 LEFT JOIN teyza_registration.ad_creative_assets i ON i.registration_id=c.registration_id AND i.creative_id::text=coalesce(v.creative_id::text,p.draft->>'creativeId')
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
  'businessName',record#>>'{business,name}','creativeVersion',creative_version,'title',title,'message',message,'offerPrice',offer_price,'area',coalesce(area,record#>>'{location,area}'),'templateKey',template_key,'imageUrl',CASE WHEN creative_id IS NOT NULL THEN 'https://teyza.co.za/api/commerce/v1/ad-image?id='||payment_id::text END,'sponsored',true,'source','vps_verified','publicationState','published','campaignType','paid_seller','locationScope',CASE WHEN mapped THEN 'nearby' ELSE 'address' END,
  'address',record#>>'{location,address}','latitude',CASE WHEN mapped THEN (record#>>'{location,latitude}')::double precision END,'longitude',CASE WHEN mapped THEN (record#>>'{location,longitude}')::double precision END,
  'endsAt',floor(extract(epoch from ends_at)*1000)::bigint) ORDER BY mapped DESC,starts_at DESC,payment_id),'[]'::jsonb) INTO ads FROM chosen;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO promos FROM (
 SELECT jsonb_build_object('id',c.id,'shopId',c.registration_id,'shopName',a.record#>>'{business,name}','businessName',a.record#>>'{business,name}','title',c.title,'message',c.message,
 'offerPrice',c.offer_price,'area',c.area,'templateKey',c.template_key,'imageUrl','https://teyza.co.za/api/commerce/v1/ad-image?id='||c.id::text,
 'sponsored',true,'source','vps_verified','publicationState','published','campaignType','admin_promotion','locationScope','address','address',a.record#>>'{location,address}',
 'latitude',CASE WHEN coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true' AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number' AND (a.record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22 AND (a.record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 THEN (a.record#>>'{location,latitude}')::double precision END,
 'longitude',CASE WHEN coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true' AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number' AND (a.record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22 AND (a.record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 THEN (a.record#>>'{location,longitude}')::double precision END,
 'endsAt',floor(extract(epoch from c.ends_at)*1000)::bigint) AS row
 FROM teyza_registration.admin_ad_campaigns c JOIN teyza_registration.applications a USING(registration_id)
 WHERE c.state='published' AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp()
 AND teyza_registration.admin_ad_business_eligible(c.registration_id)
 ORDER BY md5(c.id::text||floor(extract(epoch from statement_timestamp())/180)::text),c.id
 LIMIT greatest(0,least(2,8-jsonb_array_length(ads)))
 ) x;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('ads',ads||promos));
END $fn$;
CREATE FUNCTION teyza_registration.admin_ad_save_publish(p_token bytea,p_id uuid,p_reg text,p_details jsonb,p_jpeg bytea,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE r jsonb; d jsonb;
BEGIN
 r:=teyza_registration.admin_ad_create(p_token,p_id,p_reg,p_details,p_jpeg,p_note);
 IF r->>'status' IS DISTINCT FROM '200' THEN RETURN r; END IF;
 IF r#>>'{result,state}'='published' THEN RETURN r; END IF;
 IF r#>>'{result,state}'<>'pending_review' THEN RETURN jsonb_build_object('status',409); END IF;
 d:=teyza_registration.admin_ad_decide(p_token,p_id,'publish','Full Admin confirmed final creative and authorized publication.',true);
 IF d->>'status' IS DISTINCT FROM '200' THEN RETURN r; END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',p_id,'state','published'));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.admin_ad_save_publish(bytea,uuid,text,jsonb,bytea,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.admin_ad_save_publish(bytea,uuid,text,jsonb,bytea,text) TO teyza_real_review;
COMMIT;
