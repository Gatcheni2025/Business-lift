-- Admin campaigns can refer to a real listing or an independent advertiser.
-- External campaigns are never registration records, verified listings or payments.
BEGIN;
SET LOCAL lock_timeout='8s';
SET LOCAL statement_timeout='30s';
ALTER TABLE teyza_registration.admin_ad_campaigns ALTER COLUMN registration_id DROP NOT NULL;
ALTER TABLE teyza_registration.admin_ad_campaigns ADD COLUMN external_advertiser text;
ALTER TABLE teyza_registration.admin_ad_campaigns ADD CONSTRAINT admin_ad_advertiser_choice CHECK ((registration_id IS NOT NULL AND external_advertiser IS NULL) OR (registration_id IS NULL AND external_advertiser IS NOT NULL AND length(btrim(external_advertiser)) BETWEEN 2 AND 100 AND external_advertiser !~ '[[:cntrl:]]'));
CREATE OR REPLACE FUNCTION teyza_registration.admin_ad_create(p_token bytea,p_id uuid,p_reg text,p_details jsonb,p_jpeg bytea,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; existing teyza_registration.admin_ad_campaigns%ROWTYPE;
BEGIN
 who:=teyza_registration.active_admin(p_token);IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]'
 OR jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR NOT(p_details ?& ARRAY['title','message','offerPrice','area','blocks','confirmed'])
 OR (SELECT count(*) FROM jsonb_object_keys(p_details-ARRAY['templateKey','advertiserName']))<>6 OR (p_details ? 'templateKey' AND (jsonb_typeof(p_details->'templateKey') IS DISTINCT FROM 'string' OR p_details->>'templateKey' NOT IN ('classic_teyza','corporate_blue','retail_sale','food_dark','food_bright','training_workshop'))) OR (p_reg IS NULL AND (jsonb_typeof(p_details->'advertiserName') IS DISTINCT FROM 'string' OR length(btrim(p_details->>'advertiserName')) NOT BETWEEN 2 AND 100 OR (p_details->>'advertiserName')~'[[:cntrl:]]')) OR (p_reg IS NOT NULL AND p_details ? 'advertiserName') OR p_details->'confirmed' IS DISTINCT FROM 'true'::jsonb
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['title','message','offerPrice','area']) k WHERE jsonb_typeof(p_details->k) IS DISTINCT FROM 'string' OR (p_details->>k)~'[[:cntrl:]]')
 OR length(btrim(p_details->>'title')) NOT BETWEEN 5 AND 80 OR length(btrim(p_details->>'message')) NOT BETWEEN 12 AND 240
 OR length(btrim(p_details->>'offerPrice')) NOT BETWEEN 1 AND 40 OR length(btrim(p_details->>'area')) NOT BETWEEN 2 AND 80
 OR jsonb_typeof(p_details->'blocks') IS DISTINCT FROM 'number' OR coalesce(p_details->>'blocks','') !~ '^([1-9]|[1-4][0-9]|5[0-2])$'
 OR p_jpeg IS NULL OR octet_length(p_jpeg) NOT BETWEEN 128 AND 524288 OR substring(p_jpeg from 1 for 3)<>decode('ffd8ff','hex') OR substring(p_jpeg from octet_length(p_jpeg)-1 for 2)<>decode('ffd9','hex')
 THEN RETURN jsonb_build_object('status',400); END IF;
 IF p_reg IS NOT NULL THEN
  PERFORM 1 FROM teyza_registration.applications WHERE registration_id=p_reg FOR UPDATE;
  IF NOT FOUND OR NOT teyza_registration.admin_ad_business_eligible(p_reg) THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 SELECT * INTO existing FROM teyza_registration.admin_ad_campaigns WHERE id=p_id;
 IF FOUND THEN
  IF existing.creator_id=who AND existing.registration_id IS NOT DISTINCT FROM p_reg AND existing.external_advertiser IS NOT DISTINCT FROM btrim(p_details->>'advertiserName') AND existing.title=btrim(p_details->>'title') AND existing.message=btrim(p_details->>'message')
  AND existing.offer_price=btrim(p_details->>'offerPrice') AND existing.area=btrim(p_details->>'area') AND existing.blocks=(p_details->>'blocks')::int
  AND existing.jpeg=p_jpeg AND existing.authorization_note=btrim(p_note) AND existing.template_key=coalesce(p_details->>'templateKey','classic_teyza')
  THEN RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',p_id,'state',existing.state)); END IF;
  RETURN jsonb_build_object('status',409);
 END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments WHERE payment_id=p_id) THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.admin_ad_campaigns(id,registration_id,creator_id,authorization_note,title,message,offer_price,area,blocks,jpeg,template_key,external_advertiser)
 VALUES(p_id,p_reg,who,btrim(p_note),btrim(p_details->>'title'),btrim(p_details->>'message'),btrim(p_details->>'offerPrice'),btrim(p_details->>'area'),(p_details->>'blocks')::integer,p_jpeg,coalesce(p_details->>'templateKey','classic_teyza'),btrim(p_details->>'advertiserName'));
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',p_id,'state','pending_review'));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.admin_ad_decide(p_token bytea,p_id uuid,p_decision text,p_note text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; c teyza_registration.admin_ad_campaigns%ROWTYPE; a teyza_registration.applications%ROWTYPE; now_at timestamptz:=clock_timestamp();
BEGIN
 who:=teyza_registration.active_admin(p_token);IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_decision IS NULL OR p_decision NOT IN ('publish','withdraw') OR p_confirm IS DISTINCT FROM true OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO c FROM teyza_registration.admin_ad_campaigns WHERE id=p_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_decision='withdraw' AND c.state IN ('pending_review','published') THEN
  UPDATE teyza_registration.admin_ad_campaigns SET state='withdrawn',withdrawn_by=who,withdrawn_at=now_at,withdrawal_note=btrim(p_note) WHERE id=p_id;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','withdrawn'));
 END IF;
 IF p_decision<>'publish' OR c.state<>'pending_review' THEN RETURN jsonb_build_object('status',409); END IF;
 IF c.registration_id IS NOT NULL THEN
  SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=c.registration_id FOR UPDATE;
  IF NOT FOUND OR NOT teyza_registration.admin_ad_business_eligible(c.registration_id) THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 UPDATE teyza_registration.admin_ad_campaigns SET state='published',reviewer_id=who,reviewed_at=now_at,review_note=btrim(p_note),starts_at=now_at,ends_at=now_at+make_interval(days=>7*c.blocks) WHERE id=p_id;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','published'));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.admin_ad_studio(p_token bytea,p_offset integer,p_search text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; business_rows jsonb; staff_rows jsonb; paid_rows jsonb; staff_count integer; paid_count integer;
BEGIN
 who:=teyza_registration.active_admin(p_token);IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR p_search IS NULL OR length(p_search)>100 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO business_rows FROM (
 SELECT jsonb_build_object('id',a.registration_id,'name',a.record#>>'{business,name}','area',coalesce(nullif(a.record#>>'{location,area}',''),a.record#>>'{location,city}'),'address',a.record#>>'{location,address}','city',a.record#>>'{location,city}','publicProfile',teyza_registration.listing_card_public_fields(a.registration_id)-ARRAY['publicPhone','publicWhatsApp']||jsonb_build_object('callPublished',teyza_registration.listing_card_public_fields(a.registration_id)->>'publicPhone' IS NOT NULL,'chatPublished',teyza_registration.listing_card_public_fields(a.registration_id)->>'publicWhatsApp' IS NOT NULL),'mapPending',coalesce(a.record#>>'{location,mapPublicationPending}'='true',false) OR jsonb_typeof(a.record#>'{location,latitude}') IS DISTINCT FROM 'number' OR jsonb_typeof(a.record#>'{location,longitude}') IS DISTINCT FROM 'number') row
 FROM teyza_registration.applications a WHERE teyza_registration.admin_ad_business_eligible(a.registration_id)
 AND (p_search='' OR strpos(lower(coalesce(a.record#>>'{business,name}','')),lower(p_search))>0)
 ORDER BY lower(a.record#>>'{business,name}'),a.registration_id LIMIT 100) b;
 SELECT count(*)::int INTO staff_count FROM teyza_registration.admin_ad_campaigns;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO staff_rows FROM (
 SELECT jsonb_build_object('id',c.id,'business',coalesce(c.external_advertiser,a.record#>>'{business,name}'),'externalAdvertiser',c.registration_id IS NULL,'title',c.title,'message',c.message,'offerPrice',c.offer_price,'area',c.area,'templateKey',c.template_key,'imageBase64',encode(c.jpeg,'base64'),
 'days',7*c.blocks,'state',CASE WHEN c.state='published' AND c.ends_at<=statement_timestamp() THEN 'expired' ELSE c.state END,
 'canPublish',c.state='pending_review' AND (c.registration_id IS NULL OR teyza_registration.admin_ad_business_eligible(c.registration_id)),
 'canWithdraw',c.state IN ('pending_review','published'),'authorizationNote',c.authorization_note,'startsAt',c.starts_at,'endsAt',c.ends_at) row
 FROM teyza_registration.admin_ad_campaigns c LEFT JOIN teyza_registration.applications a USING(registration_id)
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
 SELECT jsonb_build_object('id',c.id,'shopId',c.registration_id,'shopName',coalesce(c.external_advertiser,a.record#>>'{business,name}'),'businessName',coalesce(c.external_advertiser,a.record#>>'{business,name}'),'destinationType',CASE WHEN c.registration_id IS NULL THEN 'advertisement' ELSE 'business' END,'title',c.title,'message',c.message,
 'offerPrice',c.offer_price,'area',c.area,'templateKey',c.template_key,'imageUrl','https://teyza.co.za/api/commerce/v1/ad-image?id='||c.id::text,
 'sponsored',true,'source','vps_verified','publicationState','published','campaignType','admin_promotion','locationScope','address','address',a.record#>>'{location,address}',
 'latitude',CASE WHEN coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true' AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number' AND (a.record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22 AND (a.record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 THEN (a.record#>>'{location,latitude}')::double precision END,
 'longitude',CASE WHEN coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true' AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number' AND (a.record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22 AND (a.record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 THEN (a.record#>>'{location,longitude}')::double precision END,
 'endsAt',floor(extract(epoch from c.ends_at)*1000)::bigint) AS row
 FROM teyza_registration.admin_ad_campaigns c LEFT JOIN teyza_registration.applications a USING(registration_id)
 WHERE c.state='published' AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp()
 AND (c.registration_id IS NULL OR teyza_registration.admin_ad_business_eligible(c.registration_id))
 ORDER BY md5(c.id::text||floor(extract(epoch from statement_timestamp())/180)::text),c.id
 LIMIT greatest(0,least(2,8-jsonb_array_length(ads)))
 ) x;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('ads',ads||promos));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.public_paid_ad_image(p_payment uuid)
RETURNS bytea LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT coalesce((SELECT i.jpeg FROM teyza_registration.commerce_advertising_campaigns c
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 LEFT JOIN LATERAL (SELECT v.* FROM teyza_registration.paid_ad_creative_revisions v WHERE v.payment_id=c.payment_id AND v.registration_id=c.registration_id AND v.state='published' ORDER BY v.draft_revision DESC LIMIT 1) v ON true
 JOIN teyza_registration.ad_creative_assets i ON i.registration_id=c.registration_id AND i.creative_id::text=coalesce(v.creative_id::text,p.draft->>'creativeId')
 WHERE c.payment_id=p_payment AND p.registration_id=c.registration_id AND p.service='advertise' AND p.environment='live' AND p.state='paid' AND c.publication_state='published'
 AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp() AND teyza_registration.commerce_listing_active(c.registration_id) AND teyza_registration.advertising_address_ready(c.registration_id)),(
 SELECT c.jpeg FROM teyza_registration.admin_ad_campaigns c WHERE c.id=p_payment AND c.state='published' AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp() AND (c.registration_id IS NULL OR teyza_registration.admin_ad_business_eligible(c.registration_id))))
$fn$;
COMMIT;
