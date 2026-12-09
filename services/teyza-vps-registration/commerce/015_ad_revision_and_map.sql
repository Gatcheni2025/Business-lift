-- Creative review is separate from immutable payment and duration.
BEGIN;
SET LOCAL lock_timeout='8s';
SET LOCAL statement_timeout='30s';
DO $drop$
DECLARE constraint_name text;
BEGIN
 SELECT conname INTO STRICT constraint_name FROM pg_constraint WHERE conrelid='teyza_registration.admin_ad_campaigns'::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE '%reviewer_id <> creator_id%';
 EXECUTE format('ALTER TABLE teyza_registration.admin_ad_campaigns DROP CONSTRAINT %I',constraint_name);
END $drop$;
CREATE TABLE teyza_registration.paid_ad_creative_revisions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 payment_id uuid NOT NULL REFERENCES teyza_registration.commerce_advertising_campaigns(payment_id) ON DELETE RESTRICT,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 draft_revision integer NOT NULL,
 creative_id uuid NOT NULL REFERENCES teyza_registration.ad_creative_assets(creative_id) ON DELETE RESTRICT,
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 5 AND 80),
 message text NOT NULL CHECK(length(btrim(message)) BETWEEN 12 AND 240),
 state text NOT NULL DEFAULT 'pending_review' CHECK(state IN ('pending_review','published','superseded')),
 submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reviewer_id uuid REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 reviewed_at timestamptz,
 review_note text,
 UNIQUE(payment_id,draft_revision),
 CHECK(state<>'published' OR (reviewer_id IS NOT NULL AND reviewed_at IS NOT NULL AND length(btrim(review_note)) BETWEEN 12 AND 500))
);
CREATE UNIQUE INDEX one_pending_paid_ad_revision ON teyza_registration.paid_ad_creative_revisions(payment_id) WHERE state='pending_review';
CREATE UNIQUE INDEX one_published_paid_ad_revision ON teyza_registration.paid_ad_creative_revisions(payment_id) WHERE state='published';
REVOKE ALL ON teyza_registration.paid_ad_creative_revisions FROM PUBLIC,teyza_real_review,teyza_staff_app,teyza_commerce_api,teyza_commerce_payment,teyza_commerce_moderator,teyza_public_evidence;
CREATE OR REPLACE FUNCTION teyza_registration.owner_ad_creative_read(p_uid text,p_provider text,p_subject text,p_email text,p_reg text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reg text; d jsonb; photo text; campaign jsonb;
BEGIN
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL OR reg IS DISTINCT FROM p_reg OR NOT teyza_registration.commerce_listing_active(reg) THEN RETURN jsonb_build_object('status',403); END IF;
 d:=teyza_registration.public_owner_growth(p_uid,p_provider,p_subject,p_email,NULL,NULL);
 IF d->>'status' IS DISTINCT FROM '200' OR d#>>'{result,registrationId}' IS DISTINCT FROM reg THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT encode(i.jpeg,'base64') INTO photo FROM teyza_registration.ad_creative_assets i WHERE i.registration_id=reg AND i.creative_id::text=d#>>'{result,advertise,details,creativeId}';
 SELECT jsonb_build_object('reference',p.reference,'state',CASE WHEN c.publication_state='published' AND c.ends_at<=clock_timestamp() THEN 'expired' ELSE c.publication_state END,'startsAt',c.starts_at,'endsAt',c.ends_at,'blocks',p.blocks,'editPending',EXISTS(SELECT 1 FROM teyza_registration.paid_ad_creative_revisions v WHERE v.payment_id=c.payment_id AND v.state='pending_review'))
 INTO campaign FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE c.registration_id=reg AND p.registration_id=reg AND p.environment='live' AND p.service='advertise' AND p.state='paid' ORDER BY p.paid_at DESC,p.payment_id DESC LIMIT 1;
 RETURN jsonb_build_object('status',200,'result',(d->'result')||jsonb_build_object('imageBase64',photo,'campaign',campaign));
END $fn$;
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
 OR (SELECT count(*) FROM jsonb_object_keys(p_details))<>7 OR jsonb_typeof(p_details->'offerPrice') IS DISTINCT FROM 'string' OR jsonb_typeof(p_details->'area') IS DISTINCT FROM 'string'
 OR length(btrim(p_details->>'offerPrice')) NOT BETWEEN 1 AND 40 OR length(btrim(p_details->>'area')) NOT BETWEEN 2 AND 80 OR (p_details->>'offerPrice')~'[[:cntrl:]]' OR (p_details->>'area')~'[[:cntrl:]]'
 OR p_jpeg IS NULL OR octet_length(p_jpeg) NOT BETWEEN 128 AND 524288 OR substring(p_jpeg from 1 for 3)<>decode('ffd8ff','hex') OR substring(p_jpeg from octet_length(p_jpeg)-1 for 2)<>decode('ffd9','hex') THEN RETURN jsonb_build_object('status',400); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments p WHERE p.registration_id=reg AND p.environment='live' AND p.service='advertise' AND p.state IN ('initializing','pending','refund_review')) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT c.payment_id,p.blocks INTO active_payment,paid_blocks FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE c.registration_id=reg AND p.registration_id=reg AND p.service='advertise' AND p.environment='live' AND p.state='paid'
 AND (c.publication_state='paid_pending_publication' OR (c.publication_state='published' AND c.ends_at>clock_timestamp()))
 ORDER BY p.paid_at DESC LIMIT 1 FOR UPDATE OF c;
 IF active_payment IS NOT NULL AND (p_details->>'mode' IS DISTINCT FROM 'once' OR p_details->'capped' IS DISTINCT FROM 'true'::jsonb OR p_details->>'blocks' IS DISTINCT FROM paid_blocks::text) THEN RETURN jsonb_build_object('status',409); END IF;
 core:=p_details-ARRAY['offerPrice','area'];
 saved:=teyza_registration.public_owner_growth(p_uid,p_provider,p_subject,p_email,p_revision,jsonb_build_object('registrationId',reg,'service','advertise','details',core));
 IF saved->>'status' IS DISTINCT FROM '200' THEN RETURN saved; END IF;
 INSERT INTO teyza_registration.ad_creative_assets(registration_id,offer_price,area,jpeg) VALUES(reg,btrim(p_details->>'offerPrice'),btrim(p_details->>'area'),p_jpeg) RETURNING creative_id INTO id;
 UPDATE teyza_registration.owner_growth_drafts SET draft=core||jsonb_build_object('creativeId',id,'offerPrice',btrim(p_details->>'offerPrice'),'area',btrim(p_details->>'area')) WHERE registration_id=reg AND service='advertise' AND revision=p_revision+1;
 IF NOT FOUND THEN RAISE EXCEPTION 'Concurrent creative revision'; END IF;
 IF active_payment IS NOT NULL THEN
  UPDATE teyza_registration.paid_ad_creative_revisions SET state='superseded' WHERE payment_id=active_payment AND state='pending_review';
  INSERT INTO teyza_registration.paid_ad_creative_revisions(payment_id,registration_id,draft_revision,creative_id,title,message)
  VALUES(active_payment,reg,p_revision+1,id,btrim(core->>'title'),btrim(core->>'message'));
 END IF;
 DELETE FROM teyza_registration.ad_creative_assets i WHERE i.registration_id=reg AND i.creative_id<>id AND NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments p WHERE p.registration_id=reg AND p.draft->>'creativeId'=i.creative_id::text) AND NOT EXISTS(SELECT 1 FROM teyza_registration.paid_ad_creative_revisions v WHERE v.creative_id=i.creative_id);
 RETURN teyza_registration.owner_ad_creative_read(p_uid,p_provider,p_subject,p_email,p_reg);
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.approved_growth_admin_publish(p_token bytea,p_payment uuid,p_note text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; a teyza_registration.applications%ROWTYPE; c teyza_registration.commerce_advertising_campaigns%ROWTYPE; v teyza_registration.paid_ad_creative_revisions%ROWTYPE; target uuid; reg text;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_payment IS NULL OR p_confirm IS DISTINCT FROM true OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]'
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO v FROM teyza_registration.paid_ad_creative_revisions WHERE id=p_payment;
 target:=coalesce(v.payment_id,p_payment);
 SELECT registration_id INTO reg FROM teyza_registration.commerce_advertising_campaigns WHERE payment_id=target;
 IF reg IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=reg FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO c FROM teyza_registration.commerce_advertising_campaigns WHERE payment_id=target FOR UPDATE;
 IF NOT FOUND OR c.registration_id<>reg THEN RETURN jsonb_build_object('status',409); END IF;
 IF v.id IS NOT NULL THEN
  SELECT * INTO v FROM teyza_registration.paid_ad_creative_revisions WHERE id=p_payment FOR UPDATE;
  IF NOT FOUND OR v.state<>'pending_review' OR v.registration_id<>reg OR v.payment_id<>target OR NOT teyza_registration.commerce_listing_active(reg) OR NOT teyza_registration.advertising_address_ready(reg)
   OR NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments p WHERE p.payment_id=target AND p.registration_id=reg AND p.service='advertise' AND p.environment='live' AND p.state='paid')
   OR NOT EXISTS(SELECT 1 FROM teyza_registration.ad_creative_assets i WHERE i.creative_id=v.creative_id AND i.registration_id=reg)
  THEN RETURN jsonb_build_object('status',409); END IF;
  IF c.publication_state='paid_pending_publication' THEN
   IF teyza_registration.commerce_publish_ad(target) IS DISTINCT FROM true THEN RETURN jsonb_build_object('status',409); END IF;
   INSERT INTO teyza_registration.growth_ad_review_audit(payment_id,reviewer_id,note) VALUES(target,who,btrim(p_note));
  ELSIF c.publication_state<>'published' OR c.ends_at<=clock_timestamp() THEN RETURN jsonb_build_object('status',409); END IF;
  UPDATE teyza_registration.paid_ad_creative_revisions SET state='superseded' WHERE payment_id=target AND state='published';
  UPDATE teyza_registration.paid_ad_creative_revisions SET state='published',reviewer_id=who,reviewed_at=clock_timestamp(),review_note=btrim(p_note) WHERE id=p_payment;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','published'));
 END IF;
 IF c.publication_state<>'paid_pending_publication' OR EXISTS(SELECT 1 FROM teyza_registration.paid_ad_creative_revisions z WHERE z.payment_id=target AND z.state='pending_review') THEN RETURN jsonb_build_object('status',409); END IF;
 IF NOT teyza_registration.advertising_address_ready(a.registration_id) THEN RETURN jsonb_build_object('status',409); END IF;
 IF teyza_registration.commerce_publish_ad(p_payment) IS DISTINCT FROM true THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.growth_ad_review_audit(payment_id,reviewer_id,note) VALUES(p_payment,who,btrim(p_note));
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','published'));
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
  'revisionReview',v.id IS NOT NULL,'title',coalesce(v.title,c.title),'message',coalesce(v.message,c.message),'offerPrice',i.offer_price,'area',i.area,'creativeRequired',(v.id IS NOT NULL OR p.draft ? 'creativeId'),'imageBase64',encode(i.jpeg,'base64'),'amountCents',p.amount_cents,'days',7*p.blocks,'paidAt',p.paid_at,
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
 SELECT jsonb_build_object('id',c.id,'business',a.record#>>'{business,name}','title',c.title,'message',c.message,'offerPrice',c.offer_price,'area',c.area,'imageBase64',encode(c.jpeg,'base64'),
 'days',7*c.blocks,'state',CASE WHEN c.state='published' AND c.ends_at<=statement_timestamp() THEN 'expired' ELSE c.state END,
 'canPublish',c.state='pending_review' AND teyza_registration.admin_ad_business_eligible(c.registration_id),
 'canWithdraw',c.state IN ('pending_review','published'),'authorizationNote',c.authorization_note,'startsAt',c.starts_at,'endsAt',c.ends_at) row
 FROM teyza_registration.admin_ad_campaigns c JOIN teyza_registration.applications a USING(registration_id)
 ORDER BY CASE WHEN c.state='pending_review' THEN 0 ELSE 1 END,c.created_at DESC,c.id LIMIT 4 OFFSET p_offset) x;
 SELECT count(*)::int INTO paid_count FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE c.publication_state='published' AND p.environment='live' AND p.state='paid' AND p.service='advertise' AND p.registration_id=c.registration_id;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO paid_rows FROM (
 SELECT jsonb_build_object('id',c.payment_id,'business',a.record#>>'{business,name}','title',coalesce(v.title,c.title),'message',coalesce(v.message,c.message),
 'offerPrice',i.offer_price,'area',coalesce(i.area,a.record#>>'{location,area}'),'imageBase64',encode(i.jpeg,'base64'),'creativeRequired',(v.id IS NOT NULL OR p.draft ? 'creativeId'),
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
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=c.registration_id FOR UPDATE;
 IF NOT FOUND OR NOT teyza_registration.admin_ad_business_eligible(c.registration_id) THEN RETURN jsonb_build_object('status',409); END IF;
 UPDATE teyza_registration.admin_ad_campaigns SET state='published',reviewer_id=who,reviewed_at=now_at,review_note=btrim(p_note),starts_at=now_at,ends_at=now_at+make_interval(days=>7*c.blocks) WHERE id=p_id;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','published'));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.commerce_public_ads(p_lat double precision,p_lon double precision,p_radius integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE ads jsonb; promos jsonb;
BEGIN
 IF p_lat IS NULL OR p_lon IS NULL OR p_radius IS NULL OR p_lat NOT BETWEEN -35 AND -22 OR p_lon NOT BETWEEN 16 AND 34 OR p_radius NOT BETWEEN 1000 AND 20000
 THEN RETURN jsonb_build_object('status',400); END IF;
 WITH candidates AS MATERIALIZED (
 SELECT c.payment_id,c.registration_id,coalesce(v.title,c.title) AS title,coalesce(v.message,c.message) AS message,c.starts_at,c.ends_at,a.record,i.creative_id,i.offer_price,i.area,v.id AS creative_version,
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
  'businessName',record#>>'{business,name}','creativeVersion',creative_version,'title',title,'message',message,'offerPrice',offer_price,'area',coalesce(area,record#>>'{location,area}'),'imageUrl',CASE WHEN creative_id IS NOT NULL THEN 'https://teyza.co.za/api/commerce/v1/ad-image?id='||payment_id::text END,'sponsored',true,'source','vps_verified','publicationState','published','campaignType','paid_seller','locationScope',CASE WHEN mapped THEN 'nearby' ELSE 'address' END,
  'address',record#>>'{location,address}','latitude',CASE WHEN mapped THEN (record#>>'{location,latitude}')::double precision END,'longitude',CASE WHEN mapped THEN (record#>>'{location,longitude}')::double precision END,
  'endsAt',floor(extract(epoch from ends_at)*1000)::bigint) ORDER BY mapped DESC,starts_at DESC,payment_id),'[]'::jsonb) INTO ads FROM chosen;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO promos FROM (
 SELECT jsonb_build_object('id',c.id,'shopId',c.registration_id,'shopName',a.record#>>'{business,name}','businessName',a.record#>>'{business,name}','title',c.title,'message',c.message,
 'offerPrice',c.offer_price,'area',c.area,'imageUrl','https://teyza.co.za/api/commerce/v1/ad-image?id='||c.id::text,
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
CREATE OR REPLACE FUNCTION teyza_registration.public_paid_ad_image(p_payment uuid)
RETURNS bytea LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
 SELECT coalesce((SELECT i.jpeg FROM teyza_registration.commerce_advertising_campaigns c
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 LEFT JOIN LATERAL (SELECT v.* FROM teyza_registration.paid_ad_creative_revisions v WHERE v.payment_id=c.payment_id AND v.registration_id=c.registration_id AND v.state='published' ORDER BY v.draft_revision DESC LIMIT 1) v ON true
 JOIN teyza_registration.ad_creative_assets i ON i.registration_id=c.registration_id AND i.creative_id::text=coalesce(v.creative_id::text,p.draft->>'creativeId')
 WHERE c.payment_id=p_payment AND p.registration_id=c.registration_id AND p.service='advertise' AND p.environment='live' AND p.state='paid' AND c.publication_state='published'
 AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp() AND teyza_registration.commerce_listing_active(c.registration_id) AND teyza_registration.advertising_address_ready(c.registration_id)),(
 SELECT c.jpeg FROM teyza_registration.admin_ad_campaigns c WHERE c.id=p_payment AND c.state='published' AND c.starts_at<=statement_timestamp() AND c.ends_at>statement_timestamp() AND teyza_registration.admin_ad_business_eligible(c.registration_id)))
$fn$;
CREATE OR REPLACE FUNCTION teyza_registration.public_approved_business_search(p_query text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE items jsonb; q text;
BEGIN
 IF p_query IS NULL OR length(btrim(p_query)) NOT BETWEEN 2 AND 80 OR p_query~'[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
 q:=lower(btrim(p_query));
 WITH candidates AS (
  SELECT a.registration_id,a.record,
   coalesce(a.record#>>'{location,mapPublicationPending}'='true',false)
     OR jsonb_typeof(a.record#>'{location,latitude}') IS DISTINCT FROM 'number'
     OR jsonb_typeof(a.record#>'{location,longitude}') IS DISTINCT FROM 'number' AS pending
  FROM teyza_registration.applications a JOIN teyza_registration.public_final_submissions f USING(registration_id)
  WHERE a.status='approved' AND f.state='approved'
   AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text
   AND a.record#>>'{business,locationPublicationConsent}'='true'
   AND EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=a.registration_id
     AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp())
   AND (a.registration_id=q OR strpos(lower(a.record#>>'{business,name}'),q)>0 OR lower(btrim(a.record#>>'{location,city}'))=q
      OR lower(btrim(a.record#>>'{location,area}'))=q)
  ORDER BY (a.registration_id=q) DESC,(lower(a.record#>>'{business,name}')=q) DESC NULLS LAST,a.record#>>'{business,name}',a.registration_id
  LIMIT 50
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',registration_id,'name',record#>>'{business,name}',
   'category',record#>>'{business,category}','businessType',record#>>'{business,businessType}',
   'address',record#>>'{location,address}','area',record#>>'{location,area}','city',record#>>'{location,city}',
   'province',record#>>'{location,province}','mapPublicationPending',pending,'teyzaVerified',true,'sellingEnabled',false)||teyza_registration.listing_card_public_fields(registration_id)
   ORDER BY (lower(record#>>'{business,name}')=q) DESC NULLS LAST,record#>>'{business,name}',registration_id),'[]'::jsonb)
 INTO items FROM candidates;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'provider','teyza_verified_search','entries',items));
END $fn$;
CREATE TABLE teyza_registration.admin_map_pin_audit(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id),
 prior_location jsonb NOT NULL,
 latitude double precision NOT NULL CHECK(latitude BETWEEN -35 AND -22),
 longitude double precision NOT NULL CHECK(longitude BETWEEN 16 AND 34),
 note text NOT NULL CHECK(length(btrim(note)) BETWEEN 12 AND 500),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON teyza_registration.admin_map_pin_audit FROM PUBLIC,teyza_real_review,teyza_staff_app,teyza_commerce_api,teyza_commerce_payment,teyza_commerce_moderator,teyza_public_evidence;
CREATE FUNCTION teyza_registration.admin_publish_verified_map_pin(p_token bytea,p_reg text,p_lat double precision,p_lon double precision,p_note text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; a teyza_registration.applications%ROWTYPE; loc jsonb;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_reg IS NULL OR p_lat IS NULL OR p_lon IS NULL OR p_lat NOT BETWEEN -35 AND -22 OR p_lon NOT BETWEEN 16 AND 34 OR p_confirm IS DISTINCT FROM true OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=p_reg FOR UPDATE;
 IF NOT FOUND OR NOT teyza_registration.admin_ad_business_eligible(p_reg) OR a.record#>>'{location,mapPublicationPending}' IS DISTINCT FROM 'true' OR a.record#>>'{location,source}' IS DISTINCT FROM 'address_only'
 OR a.record#>>'{claim,kind}' IS DISTINCT FROM 'new' OR NOT EXISTS(SELECT 1 FROM teyza_registration.approved_claims c WHERE c.registration_id=p_reg AND c.directory_place_id IS NULL)
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.applications other WHERE other.registration_id<>p_reg AND other.status='approved'
 AND lower(btrim(other.record#>>'{business,name}'))=lower(btrim(a.record#>>'{business,name}'))
 AND CASE WHEN jsonb_typeof(other.record#>'{location,latitude}')='number' AND jsonb_typeof(other.record#>'{location,longitude}')='number'
 THEN teyza_registration.commerce_distance_m(p_lat,p_lon,(other.record#>>'{location,latitude}')::double precision,(other.record#>>'{location,longitude}')::double precision)<=100 ELSE false END)
 THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.admin_map_pin_audit(registration_id,reviewer_id,prior_location,latitude,longitude,note) VALUES(p_reg,who,a.record->'location',p_lat,p_lon,btrim(p_note));
 loc:=((a.record->'location')-ARRAY['accuracyM','capturedAt','onSiteDeclared'])||jsonb_build_object('latitude',p_lat,'longitude',p_lon,'source','admin_address_pin','reviewMethod','admin_verified_address','geographyChecked',true,'mapPublicationPending',false,'postApprovalReviewedAt',teyza_registration.final_epoch(clock_timestamp()));
 UPDATE teyza_registration.applications SET revision=revision+1,updated_at=clock_timestamp(),record=jsonb_set(jsonb_set(record,'{location}',loc),'{revision}',to_jsonb(revision+1)) WHERE registration_id=p_reg AND revision=a.revision;
 IF NOT FOUND THEN RAISE EXCEPTION 'Concurrent map pin review'; END IF;
 UPDATE teyza_registration.approved_location_followups SET state='superseded' WHERE registration_id=p_reg AND state='pending_review';
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','published'));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.admin_publish_verified_map_pin(bytea,text,double precision,double precision,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.admin_publish_verified_map_pin(bytea,text,double precision,double precision,text,boolean) TO teyza_real_review;
COMMIT;
