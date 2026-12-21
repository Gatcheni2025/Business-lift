-- Native owner profile management uses existing public storefront records.
-- No registration, approval, address, membership or payment fields are written.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE FUNCTION teyza_registration.native_storefront_135(p_hash text,p_op text,p_revision text,p_about text,p_jpeg bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,tz_local,pg_temp AS $fn$
DECLARE uid text; reg text; ctx jsonb; own uuid; consent boolean;
 logo_rev text; logo_hash text; cover_rev text; cover_hash text; about_rev text; description text; event_id uuid; new_hash text; rev uuid;
BEGIN
 uid:=teyza_agent_assist.native_commerce_owner(p_hash);
 IF uid IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 ctx:=teyza_agent_assist.native_commerce_status(p_hash);
 reg:=teyza_agent_assist.native_commerce_registration(uid);
 IF reg IS NULL OR reg IS DISTINCT FROM ctx#>>'{result,registrationId}' OR ctx#>>'{result,freeListingActive}' IS DISTINCT FROM 'true' THEN
  RETURN jsonb_build_object('status',403);
 END IF;
 IF p_op IS NULL OR p_op NOT IN ('read','about','logo','cover') OR
   (p_op='read' AND (p_revision IS NOT NULL OR p_about IS NOT NULL OR p_jpeg IS NOT NULL)) OR
   (p_op='about' AND (p_revision IS NULL OR p_about IS NULL OR p_jpeg IS NOT NULL)) OR
   (p_op IN ('logo','cover') AND (p_revision IS NULL OR p_about IS NOT NULL OR p_jpeg IS NULL))
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT a.owner_id,a.record#>>'{business,locationPublicationConsent}'='true'
 INTO own,consent FROM teyza_registration.applications a WHERE a.registration_id=reg AND a.status='approved' FOR UPDATE;
 IF own IS NULL OR consent IS DISTINCT FROM true OR
    teyza_agent_assist.native_commerce_registration(uid) IS DISTINCT FROM reg OR
    NOT coalesce(teyza_registration.commerce_listing_active(reg),false)
 THEN RETURN jsonb_build_object('status',403); END IF;
 IF EXISTS(SELECT FROM teyza_registration.public_business_photos WHERE registration_id=reg AND owner_id<>own) OR
    EXISTS(SELECT FROM teyza_registration.public_business_covers WHERE registration_id=reg AND owner_id<>own) OR
    EXISTS(SELECT FROM teyza_registration.public_business_owner_about WHERE registration_id=reg AND owner_id<>own) OR
    EXISTS(SELECT FROM tz_local.logo_proposals WHERE registration_id=reg AND owner_id<>own)
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT p.sha256 INTO logo_hash FROM teyza_registration.public_business_photos p WHERE p.registration_id=reg AND p.owner_id=own;
 SELECT p.revision::text INTO logo_rev FROM tz_local.logo_proposals p WHERE p.registration_id=reg AND p.owner_id=own;
 logo_rev:=coalesce(logo_rev,'empty')||':'||coalesce(logo_hash,'');
 SELECT c.revision::text,c.sha256 INTO cover_rev,cover_hash FROM teyza_registration.public_business_covers c WHERE c.registration_id=reg AND c.owner_id=own;
 cover_rev:=coalesce(cover_rev,'empty');
 SELECT b.revision::text,b.about_business INTO about_rev,description FROM teyza_registration.public_business_owner_about b WHERE b.registration_id=reg AND b.owner_id=own;
 about_rev:=coalesce(about_rev,'empty');
 IF p_op='about' THEN
   IF p_revision IS DISTINCT FROM about_rev THEN RETURN jsonb_build_object('status',409); END IF;
   IF length(p_about) NOT BETWEEN 10 AND 1000 OR p_about<>btrim(p_about) OR p_about~'[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
   INSERT INTO teyza_registration.public_business_owner_about(registration_id,owner_id,about_business)
   VALUES(reg,own,p_about) ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,about_business=excluded.about_business,revision=gen_random_uuid(),updated_at=clock_timestamp()
   RETURNING revision::text,about_business INTO about_rev,description;
 ELSIF p_op IN ('logo','cover') THEN
   IF p_revision IS DISTINCT FROM (CASE WHEN p_op='logo' THEN logo_rev ELSE cover_rev END) THEN RETURN jsonb_build_object('status',409); END IF;
   IF octet_length(p_jpeg) NOT BETWEEN 128 AND 1048576 OR substring(p_jpeg,1,3)<>decode('ffd8ff','hex') OR substring(p_jpeg,octet_length(p_jpeg)-1,2)<>decode('ffd9','hex') THEN RETURN jsonb_build_object('status',400); END IF;
   new_hash:=encode(sha256(p_jpeg),'hex');
   IF p_op='cover' THEN
     INSERT INTO teyza_registration.public_business_covers(registration_id,owner_id,sha256,jpeg) VALUES(reg,own,new_hash,p_jpeg)
     ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,sha256=excluded.sha256,jpeg=excluded.jpeg,revision=gen_random_uuid(),updated_at=clock_timestamp()
     RETURNING revision::text,sha256 INTO cover_rev,cover_hash;
   ELSE
     event_id:=gen_random_uuid();logo_hash:=new_hash;
     INSERT INTO teyza_registration.public_business_photo_audit(review_reference,registration_id,owner_id,reviewer_id,action,sha256,note,actor_kind)
     VALUES(event_id,reg,own,own,'publish',logo_hash,'Verified native owner published their public business picture.','owner');
     INSERT INTO teyza_registration.public_business_photos(registration_id,owner_id,review_reference,sha256,jpeg)
     VALUES(reg,own,event_id,logo_hash,p_jpeg)
     ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,review_reference=excluded.review_reference,sha256=excluded.sha256,jpeg=excluded.jpeg,published_at=clock_timestamp();
     INSERT INTO tz_local.logo_proposals(registration_id,owner_id,jpeg,status,prior_hash)
     VALUES(reg,own,NULL,'published',logo_hash)
     ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,revision=excluded.revision,jpeg=excluded.jpeg,status=excluded.status,submitted=excluded.submitted,prior_hash=excluded.prior_hash
     RETURNING revision INTO rev;
     INSERT INTO tz_local.logo_events(registration_id,owner_id,revision,action) VALUES(reg,own,rev,'published');
     logo_rev:=rev::text||':'||logo_hash;
   END IF;
 END IF;
 IF description IS NULL THEN description:=teyza_registration.listing_card_public_fields(reg)->>'aboutBusiness'; END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('editable',true,'aboutBusiness',coalesce(description,''),
  'aboutRevision',about_rev,'logoRevision',logo_rev,'coverRevision',cover_rev,
  'logoUrl',CASE WHEN logo_hash IS NULL THEN '' ELSE 'https://teyza.co.za/public-business-logos/'||reg||'-'||logo_hash||'.jpg' END,
  'coverUrl',CASE WHEN cover_hash IS NULL THEN '' ELSE 'https://teyza.co.za/public-business-logos/'||reg||'-'||cover_hash||'.jpg' END));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.native_storefront_135(text,text,text,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.native_storefront_135(text,text,text,text,bytea) TO teyza_commerce_api;
DO $verify$
BEGIN
 IF teyza_registration.native_storefront_135(repeat('0',64),'read',NULL,NULL,NULL)->>'status' IS DISTINCT FROM '401' THEN RAISE EXCEPTION 'Unknown owner not denied'; END IF;
 IF has_function_privilege('teyza_commerce_payment','teyza_registration.native_storefront_135(text,text,text,text,bytea)','EXECUTE') OR
    has_table_privilege('teyza_commerce_api','teyza_registration.public_business_photos','INSERT,UPDATE,DELETE') OR
    has_table_privilege('teyza_commerce_api','teyza_registration.public_business_covers','INSERT,UPDATE,DELETE') OR
    has_table_privilege('teyza_commerce_api','teyza_registration.public_business_owner_about','INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'Native storefront privilege boundary differs'; END IF;
END $verify$;
COMMIT;
