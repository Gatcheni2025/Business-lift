-- Staff-created complimentary promotions, isolated from merchant payments.
BEGIN;
SET LOCAL lock_timeout='8s';
SET LOCAL statement_timeout='30s';
CREATE TABLE teyza_registration.admin_ad_campaigns(
 id uuid PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 creator_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 authorization_note text NOT NULL CHECK(length(btrim(authorization_note)) BETWEEN 12 AND 500),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 5 AND 80),
 message text NOT NULL CHECK(length(btrim(message)) BETWEEN 12 AND 240),
 offer_price text NOT NULL CHECK(length(btrim(offer_price)) BETWEEN 1 AND 40),
 area text NOT NULL CHECK(length(btrim(area)) BETWEEN 2 AND 80),
 blocks integer NOT NULL CHECK(blocks BETWEEN 1 AND 52),
 jpeg bytea NOT NULL CHECK(octet_length(jpeg) BETWEEN 128 AND 524288 AND substring(jpeg from 1 for 3)=decode('ffd8ff','hex') AND substring(jpeg from octet_length(jpeg)-1 for 2)=decode('ffd9','hex')),
 state text NOT NULL DEFAULT 'pending_review' CHECK(state IN ('pending_review','published','withdrawn')),
 reviewer_id uuid REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 reviewed_at timestamptz,
 review_note text,
 starts_at timestamptz,
 ends_at timestamptz,
 withdrawn_by uuid REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 withdrawn_at timestamptz,
 withdrawal_note text,
 CHECK(reviewer_id IS NULL OR reviewer_id<>creator_id),
 CHECK((reviewer_id IS NULL AND reviewed_at IS NULL AND review_note IS NULL AND starts_at IS NULL AND ends_at IS NULL) OR
 (reviewer_id IS NOT NULL AND reviewed_at IS NOT NULL AND length(btrim(review_note)) BETWEEN 12 AND 500 AND starts_at IS NOT NULL AND ends_at>starts_at)),
 CHECK(state<>'published' OR reviewer_id IS NOT NULL),
 CHECK((state='withdrawn')=(withdrawn_by IS NOT NULL AND withdrawn_at IS NOT NULL AND withdrawal_note IS NOT NULL))
);
REVOKE ALL ON TABLE teyza_registration.admin_ad_campaigns FROM PUBLIC,teyza_real_review,teyza_staff_app,teyza_commerce_api,teyza_commerce_payment,teyza_commerce_moderator;
CREATE FUNCTION teyza_registration.admin_ad_business_eligible(p_reg text)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT EXISTS(SELECT 1 FROM teyza_registration.applications a WHERE a.registration_id=p_reg AND a.status='approved'
 AND teyza_registration.commerce_listing_active(a.registration_id)
 AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND length(btrim(coalesce(a.record#>>'{location,address}','')))>0)
$fn$;
CREATE FUNCTION teyza_registration.admin_ad_upload_allowed(p_token bytea)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT teyza_registration.active_admin(p_token) IS NOT NULL
$fn$;
CREATE FUNCTION teyza_registration.admin_ad_studio(p_token bytea,p_offset integer,p_search text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; business_rows jsonb; staff_rows jsonb; paid_rows jsonb; staff_count integer; paid_count integer;
BEGIN
 who:=teyza_registration.active_admin(p_token);IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR p_search IS NULL OR length(p_search)>100 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO business_rows FROM (
 SELECT jsonb_build_object('id',a.registration_id,'name',a.record#>>'{business,name}','area',coalesce(nullif(a.record#>>'{location,area}',''),a.record#>>'{location,city}'),'address',a.record#>>'{location,address}') row
 FROM teyza_registration.applications a WHERE teyza_registration.admin_ad_business_eligible(a.registration_id)
 AND (p_search='' OR strpos(lower(coalesce(a.record#>>'{business,name}','')),lower(p_search))>0)
 ORDER BY lower(a.record#>>'{business,name}'),a.registration_id LIMIT 100) b;
 SELECT count(*)::int INTO staff_count FROM teyza_registration.admin_ad_campaigns;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO staff_rows FROM (
 SELECT jsonb_build_object('id',c.id,'business',a.record#>>'{business,name}','title',c.title,'message',c.message,'offerPrice',c.offer_price,'area',c.area,'imageBase64',encode(c.jpeg,'base64'),
 'days',7*c.blocks,'state',CASE WHEN c.state='published' AND c.ends_at<=statement_timestamp() THEN 'expired' ELSE c.state END,
 'canPublish',c.state='pending_review' AND c.creator_id<>who AND a.owner_id<>who AND teyza_registration.admin_ad_business_eligible(c.registration_id),
 'canWithdraw',c.state IN ('pending_review','published'),'authorizationNote',c.authorization_note,'startsAt',c.starts_at,'endsAt',c.ends_at) row
 FROM teyza_registration.admin_ad_campaigns c JOIN teyza_registration.applications a USING(registration_id)
 ORDER BY CASE WHEN c.state='pending_review' THEN 0 ELSE 1 END,c.created_at DESC,c.id LIMIT 4 OFFSET p_offset) x;
 SELECT count(*)::int INTO paid_count FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE c.publication_state='published' AND p.environment='live' AND p.state='paid' AND p.service='advertise' AND p.registration_id=c.registration_id;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO paid_rows FROM (
 SELECT jsonb_build_object('id',c.payment_id,'business',a.record#>>'{business,name}','title',c.title,'message',c.message,
 'offerPrice',i.offer_price,'area',coalesce(i.area,a.record#>>'{location,area}'),'imageBase64',encode(i.jpeg,'base64'),'creativeRequired',p.draft ? 'creativeId',
 'days',7*p.blocks,'amountCents',p.amount_cents,'state',CASE WHEN c.ends_at<=statement_timestamp() THEN 'expired' WHEN NOT teyza_registration.commerce_listing_active(c.registration_id) OR NOT teyza_registration.advertising_address_ready(c.registration_id) THEN 'held' ELSE 'published' END,
 'startsAt',c.starts_at,'endsAt',c.ends_at) row
 FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_registration.applications a ON a.registration_id=c.registration_id
 LEFT JOIN teyza_registration.ad_creative_assets i ON i.registration_id=c.registration_id AND i.creative_id::text=p.draft->>'creativeId'
 WHERE c.publication_state='published' AND p.environment='live' AND p.state='paid' AND p.service='advertise' AND p.registration_id=c.registration_id
 ORDER BY c.starts_at DESC,c.payment_id LIMIT 4 OFFSET p_offset) x;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'businesses',business_rows,'staffAds',staff_rows,'paidAds',paid_rows,'staffCount',staff_count,'paidCount',paid_count,'offset',p_offset));
END $fn$;
CREATE FUNCTION teyza_registration.admin_ad_create(p_token bytea,p_id uuid,p_reg text,p_details jsonb,p_jpeg bytea,p_note text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; existing teyza_registration.admin_ad_campaigns%ROWTYPE;
BEGIN
 who:=teyza_registration.active_admin(p_token);IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_reg IS NULL OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]'
 OR jsonb_typeof(p_details) IS DISTINCT FROM 'object' OR NOT(p_details ?& ARRAY['title','message','offerPrice','area','blocks','confirmed'])
 OR (SELECT count(*) FROM jsonb_object_keys(p_details))<>6 OR p_details->'confirmed' IS DISTINCT FROM 'true'::jsonb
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
  AND existing.jpeg=p_jpeg AND existing.authorization_note=btrim(p_note)
  THEN RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',p_id,'state',existing.state)); END IF;
  RETURN jsonb_build_object('status',409);
 END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments WHERE payment_id=p_id) THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.admin_ad_campaigns(id,registration_id,creator_id,authorization_note,title,message,offer_price,area,blocks,jpeg)
 VALUES(p_id,p_reg,who,btrim(p_note),btrim(p_details->>'title'),btrim(p_details->>'message'),btrim(p_details->>'offerPrice'),btrim(p_details->>'area'),(p_details->>'blocks')::integer,p_jpeg);
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',p_id,'state','pending_review'));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;
CREATE FUNCTION teyza_registration.admin_ad_decide(p_token bytea,p_id uuid,p_decision text,p_note text,p_confirm boolean)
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
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=c.registration_id FOR UPDATE;
 IF NOT FOUND OR NOT teyza_registration.admin_ad_business_eligible(c.registration_id) THEN RETURN jsonb_build_object('status',409); END IF;
 IF who=c.creator_id OR who=a.owner_id OR EXISTS(SELECT 1 FROM teyza_registration.owner_intake o JOIN teyza_registration.public_final_submissions f USING(intake_id) JOIN teyza.accounts u ON u.id=who WHERE f.registration_id=a.registration_id AND lower(btrim(o.verified_email))=lower(btrim(u.email))) THEN RETURN jsonb_build_object('status',403); END IF;
 UPDATE teyza_registration.admin_ad_campaigns SET state='published',reviewer_id=who,reviewed_at=now_at,review_note=btrim(p_note),starts_at=now_at,ends_at=now_at+make_interval(days=>7*c.blocks) WHERE id=p_id;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','published'));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.admin_ad_business_eligible(text),teyza_registration.admin_ad_upload_allowed(bytea),teyza_registration.admin_ad_studio(bytea,integer,text),teyza_registration.admin_ad_create(bytea,uuid,text,jsonb,bytea,text),teyza_registration.admin_ad_decide(bytea,uuid,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.admin_ad_upload_allowed(bytea),teyza_registration.admin_ad_studio(bytea,integer,text),teyza_registration.admin_ad_create(bytea,uuid,text,jsonb,bytea,text),teyza_registration.admin_ad_decide(bytea,uuid,text,text,boolean) TO teyza_real_review;
CREATE OR REPLACE FUNCTION teyza_registration.commerce_public_ads(p_lat double precision,p_lon double precision,p_radius integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE ads jsonb; promos jsonb;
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
  'title',title,'message',message,'offerPrice',offer_price,'area',coalesce(area,record#>>'{location,area}'),'imageUrl',CASE WHEN creative_id IS NOT NULL THEN 'https://teyza.co.za/api/commerce/v1/ad-image?id='||payment_id::text END,'sponsored',true,'source','vps_verified','publicationState','published','campaignType','paid_seller','locationScope',CASE WHEN mapped THEN 'nearby' ELSE 'address' END,
  'address',CASE WHEN NOT mapped THEN record#>>'{location,address}' END,
  'endsAt',floor(extract(epoch from ends_at)*1000)::bigint) ORDER BY mapped DESC,starts_at DESC,payment_id),'[]'::jsonb) INTO ads FROM chosen;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO promos FROM (
 SELECT jsonb_build_object('id',c.id,'shopId',c.registration_id,'shopName',a.record#>>'{business,name}','title',c.title,'message',c.message,
 'offerPrice',c.offer_price,'area',c.area,'imageUrl','https://teyza.co.za/api/commerce/v1/ad-image?id='||c.id::text,
 'sponsored',true,'source','vps_verified','publicationState','published','campaignType','admin_promotion','locationScope','address',
 'endsAt',floor(extract(epoch from c.ends_at)*1000)::bigint) AS row
 FROM teyza_registration.admin_ad_campaigns c JOIN teyza_registration.applications a USING(registration_id)
 WHERE c.state='published' AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp()
 AND teyza_registration.admin_ad_business_eligible(c.registration_id)
 ORDER BY md5(c.id::text||floor(extract(epoch from statement_timestamp())/180)::text),c.id
 LIMIT greatest(0,least(2,8-jsonb_array_length(ads)))
 ) x;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('ads',ads||promos));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.public_paid_ad_image(p_payment uuid)
RETURNS bytea LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT coalesce((SELECT i.jpeg FROM teyza_registration.commerce_advertising_campaigns c
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_registration.ad_creative_assets i ON i.registration_id=c.registration_id AND i.creative_id::text=p.draft->>'creativeId'
 WHERE c.payment_id=p_payment AND p.registration_id=c.registration_id AND p.service='advertise' AND p.environment='live' AND p.state='paid' AND c.publication_state='published'
 AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp() AND teyza_registration.commerce_listing_active(c.registration_id) AND teyza_registration.advertising_address_ready(c.registration_id)),(
 SELECT c.jpeg FROM teyza_registration.admin_ad_campaigns c WHERE c.id=p_payment AND c.state='published' AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp() AND teyza_registration.admin_ad_business_eligible(c.registration_id)))
$fn$;
COMMIT;
