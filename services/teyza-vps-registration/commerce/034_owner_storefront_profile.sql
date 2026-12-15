-- Add a separate, owner-published shop cover and public description.
-- Existing verification, photo, payment and membership records are preserved.
CREATE TABLE teyza_registration.public_business_covers(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 revision uuid NOT NULL DEFAULT gen_random_uuid(),
 sha256 text, jpeg bytea,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((sha256 IS NULL AND jpeg IS NULL) OR (sha256 IS NOT NULL AND jpeg IS NOT NULL AND sha256~'^[a-f0-9]{64}$' AND octet_length(jpeg) BETWEEN 128 AND 1048576 AND encode(sha256(jpeg),'hex')=sha256))
);
CREATE TABLE teyza_registration.public_business_owner_about(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 revision uuid NOT NULL DEFAULT gen_random_uuid(),
 about_business text NOT NULL CHECK(length(about_business) BETWEEN 10 AND 1000 AND about_business=btrim(about_business) AND about_business !~ '[[:cntrl:]]'),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE teyza_registration.public_final_submissions ADD COLUMN about_business text
 CHECK(about_business IS NULL OR (length(about_business) BETWEEN 10 AND 1000 AND about_business=btrim(about_business) AND about_business !~ '[[:cntrl:]]'));
REVOKE ALL ON teyza_registration.public_business_covers,teyza_registration.public_business_owner_about FROM PUBLIC,teyza_local_api,teyza_approved_listing_reader,teyza_staff_app,teyza_commerce_api,teyza_real_review,teyza_public_evidence;
CREATE FUNCTION teyza_registration.public_final_submit_with_about(p_uid text,p_provider text,p_subject text,p_email text,p_review integer,p_services jsonb,p_terms text,p_confirm boolean,p_about text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; prior teyza_registration.public_final_submissions%ROWTYPE; ans jsonb;
BEGIN
 IF p_about IS NULL OR length(p_about) NOT BETWEEN 10 AND 1000 OR p_about<>btrim(p_about) OR p_about~'[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO prior FROM teyza_registration.public_final_submissions WHERE intake_id=who FOR UPDATE;
 IF FOUND AND prior.state='pending_review' AND prior.about_business IS DISTINCT FROM p_about THEN RETURN jsonb_build_object('status',409); END IF;
 ans:=teyza_registration.public_final_submit(p_uid,p_provider,p_subject,p_email,p_review,p_services,p_terms,p_confirm);
 IF ans->>'status'='200' AND ans#>>'{result,state}'='pending_review' THEN
  UPDATE teyza_registration.public_final_submissions SET about_business=p_about WHERE intake_id=who AND state='pending_review';
  IF NOT FOUND THEN RAISE EXCEPTION 'About submission lost its application'; END IF;
 END IF;
 RETURN ans;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_final_submit_with_about(text,text,text,text,integer,jsonb,text,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_final_submit_with_about(text,text,text,text,integer,jsonb,text,boolean,text) TO teyza_public_evidence;
CREATE FUNCTION tz_local.edit_cover_v1(uid text,provider text,subject text,email text,shop text,op text,expected text,pic bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,tz_local,pg_temp AS $fn$
DECLARE own uuid; allowed boolean; rev uuid; media bytea;
BEGIN
 IF shop IS NULL OR op IS NULL OR op NOT IN ('read','save','remove') OR (op='save')<>(pic IS NOT NULL) THEN RETURN jsonb_build_object('code',400); END IF;
 IF tz_local.owner_id(uid,provider,subject,email) IS DISTINCT FROM shop THEN RETURN jsonb_build_object('code',403); END IF;
 SELECT a.owner_id,(a.record#>>'{business,locationPublicationConsent}'='true' AND teyza_registration.commerce_listing_active(shop)) INTO own,allowed
 FROM teyza_registration.applications a WHERE a.registration_id=shop AND a.status='approved' FOR UPDATE;
 IF own IS NULL OR tz_local.owner_id(uid,provider,subject,email) IS DISTINCT FROM shop THEN RETURN jsonb_build_object('code',403); END IF;
 SELECT c.revision,c.jpeg INTO rev,media FROM teyza_registration.public_business_covers c WHERE c.registration_id=shop AND c.owner_id=own;
 IF op<>'read' THEN
  IF expected IS DISTINCT FROM (CASE WHEN op='save' THEN 'live:' ELSE '' END||coalesce(rev::text,'empty')) THEN RETURN jsonb_build_object('code',409); END IF;
  IF op='save' AND allowed IS DISTINCT FROM true THEN RETURN jsonb_build_object('code',403); END IF;
  IF pic IS NOT NULL AND (octet_length(pic) NOT BETWEEN 128 AND 1048576 OR substring(pic,1,3)<>decode('ffd8ff','hex') OR substring(pic,octet_length(pic)-1,2)<>decode('ffd9','hex')) THEN RETURN jsonb_build_object('code',400); END IF;
  INSERT INTO teyza_registration.public_business_covers(registration_id,owner_id,jpeg,sha256) VALUES(shop,own,pic,CASE WHEN pic IS NOT NULL THEN encode(sha256(pic),'hex') END)
  ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,jpeg=excluded.jpeg,sha256=excluded.sha256,revision=gen_random_uuid(),updated_at=clock_timestamp()
  RETURNING revision,jpeg INTO rev,media;
 END IF;
 RETURN jsonb_build_object('revision',coalesce(rev::text,'empty'),'photo',replace(encode(media,'base64'),chr(10),''),'pending',NULL,'declined',false,'instant',coalesce(allowed,false));
END $fn$;
REVOKE ALL ON FUNCTION tz_local.edit_cover_v1(text,text,text,text,text,text,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tz_local.edit_cover_v1(text,text,text,text,text,text,text,bytea) TO teyza_local_api;
CREATE FUNCTION tz_local.edit_about_v1(uid text,provider text,subject text,email text,shop text,op text,expected text,about text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,tz_local,pg_temp AS $fn$
DECLARE own uuid; allowed boolean; rev uuid; value text;
BEGIN
 IF shop IS NULL OR op IS NULL OR op NOT IN ('read','save') OR (op='save')<>(about IS NOT NULL) THEN RETURN jsonb_build_object('code',400); END IF;
 IF tz_local.owner_id(uid,provider,subject,email) IS DISTINCT FROM shop THEN RETURN jsonb_build_object('code',403); END IF;
 SELECT a.owner_id,(a.record#>>'{business,locationPublicationConsent}'='true' AND teyza_registration.commerce_listing_active(shop)) INTO own,allowed
 FROM teyza_registration.applications a WHERE a.registration_id=shop AND a.status='approved' FOR UPDATE;
 IF own IS NULL OR tz_local.owner_id(uid,provider,subject,email) IS DISTINCT FROM shop THEN RETURN jsonb_build_object('code',403); END IF;
 SELECT a.revision,a.about_business INTO rev,value FROM teyza_registration.public_business_owner_about a WHERE a.registration_id=shop AND a.owner_id=own;
 IF op='save' THEN
  IF allowed IS DISTINCT FROM true THEN RETURN jsonb_build_object('code',403); END IF;
  IF expected IS DISTINCT FROM coalesce(rev::text,'empty') THEN RETURN jsonb_build_object('code',409); END IF;
  IF length(about) NOT BETWEEN 10 AND 1000 OR about<>btrim(about) OR about~'[[:cntrl:]]' THEN RETURN jsonb_build_object('code',400); END IF;
  INSERT INTO teyza_registration.public_business_owner_about(registration_id,owner_id,about_business) VALUES(shop,own,about)
   ON CONFLICT(registration_id) DO UPDATE SET owner_id=excluded.owner_id,about_business=excluded.about_business,revision=gen_random_uuid(),updated_at=clock_timestamp()
   RETURNING revision,about_business INTO rev,value;
 END IF;
 IF value IS NULL THEN value:=teyza_registration.listing_card_public_fields(shop)->>'aboutBusiness'; END IF;
 RETURN jsonb_build_object('revision',coalesce(rev::text,'empty'),'aboutBusiness',coalesce(value,''),'instant',coalesce(allowed,false));
END $fn$;
REVOKE ALL ON FUNCTION tz_local.edit_about_v1(text,text,text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION tz_local.edit_about_v1(text,text,text,text,text,text,text,text) TO teyza_local_api;
DO $patch$
DECLARE existing text;
BEGIN
 SELECT prosrc INTO existing FROM pg_proc WHERE oid=to_regprocedure('teyza_registration.public_business_photo_read(text,text)') AND prosecdef AND pg_get_userbyid(proowner)='postgres';
 IF existing IS DISTINCT FROM $oldread$
 SELECT ph.jpeg FROM teyza_registration.public_business_photos ph JOIN teyza_registration.applications a USING(registration_id)
 WHERE ph.registration_id=p_reg AND ph.sha256=p_sha AND ph.owner_id=a.owner_id
 AND p_reg~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 AND p_sha~'^[a-f0-9]{64}$' AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND teyza_registration.commerce_listing_active(p_reg)
$oldread$ THEN RAISE EXCEPTION 'Public photo reader differs'; END IF;
 EXECUTE format('CREATE OR REPLACE FUNCTION teyza_registration.public_business_photo_read(p_reg text,p_sha text) RETURNS bytea LANGUAGE sql SECURITY DEFINER STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS %L',$newread$
 SELECT coalesce((SELECT ph.jpeg FROM teyza_registration.public_business_photos ph JOIN teyza_registration.applications a USING(registration_id)
 WHERE ph.registration_id=p_reg AND ph.sha256=p_sha AND ph.owner_id=a.owner_id
 AND p_reg~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 AND p_sha~'^[a-f0-9]{64}$' AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND teyza_registration.commerce_listing_active(p_reg)),(
  SELECT c.jpeg FROM teyza_registration.public_business_covers c JOIN teyza_registration.applications a USING(registration_id)
  WHERE c.registration_id=p_reg AND c.sha256=p_sha AND c.owner_id=a.owner_id
  AND p_reg~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
  AND p_sha~'^[a-f0-9]{64}$' AND a.record#>>'{business,locationPublicationConsent}'='true'
  AND teyza_registration.commerce_listing_active(p_reg)))
$newread$);
 SELECT prosrc INTO existing FROM pg_proc WHERE oid=to_regprocedure('teyza_registration.listing_card_public_fields(text)') AND pg_get_userbyid(proowner)='postgres';
 IF existing=$oldfields$
 SELECT jsonb_build_object(
 'cashAccepted',coalesce(p.preferences->>'cashAccepted'='true',false),
 'onlinePaymentsAccepted',false,
 'publicPhone',CASE WHEN p.publish_call AND a.record#>>'{phone,providerConfirmed}'='true'
  AND a.record#>>'{phone,number}'~'^\+27[0-9]{9}$' THEN a.record#>>'{phone,number}' END,
 'publicWhatsApp',CASE WHEN p.publish_whatsapp AND a.record#>>'{whatsapp,serviceConsent}'='true'
  AND a.record#>>'{whatsapp,number}'~'^\+27[0-9]{9}$'
  AND ((a.record#>>'{whatsapp,choice}'='same' AND a.record#>>'{whatsapp,number}'=a.record#>>'{phone,number}' AND a.record#>>'{phone,providerConfirmed}'='true')
   OR (a.record#>>'{whatsapp,choice}'='different' AND a.record#>>'{whatsapp,secondNumberSmsVerified}'='true' AND a.record#>>'{whatsapp,verifiedAt}' IS NOT NULL))
  THEN a.record#>>'{whatsapp,number}' END)||CASE WHEN ph.registration_id IS NOT NULL AND ph.owner_id=a.owner_id
  AND teyza_registration.commerce_listing_active(a.registration_id) THEN jsonb_build_object('logoUrl','https://teyza.co.za/public-business-logos/'||a.registration_id||'-'||ph.sha256||'.jpg') ELSE '{}'::jsonb END
 FROM teyza_registration.applications a LEFT JOIN teyza_registration.owner_operation_preferences p USING(registration_id)
 LEFT JOIN teyza_registration.public_business_photos ph USING(registration_id)
 WHERE a.registration_id=p_reg
$oldfields$ THEN
  EXECUTE format('CREATE OR REPLACE FUNCTION teyza_registration.listing_card_public_fields(p_reg text) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS %L',$newfields$
 SELECT base.value || coalesce((
  SELECT jsonb_build_object('aboutBusiness',coalesce(oa.about_business,nullif(base.value->>'aboutBusiness',''),f.about_business,''))
   || CASE WHEN c.jpeg IS NOT NULL THEN jsonb_build_object('coverUrl','https://teyza.co.za/public-business-logos/'||a.registration_id||'-'||c.sha256||'.jpg') ELSE '{}'::jsonb END
  FROM teyza_registration.applications a
  LEFT JOIN teyza_registration.public_business_covers c ON c.registration_id=a.registration_id AND c.owner_id=a.owner_id
  LEFT JOIN teyza_registration.public_business_owner_about oa ON oa.registration_id=a.registration_id AND oa.owner_id=a.owner_id
  LEFT JOIN teyza_registration.public_final_submissions f ON f.registration_id=a.registration_id AND f.state='approved'
   AND EXISTS(SELECT 1 FROM teyza_registration.owner_intake i WHERE i.intake_id=f.intake_id AND i.canonical_owner_id=a.owner_id)
  WHERE a.registration_id=p_reg AND a.status='approved' AND a.record#>>'{business,locationPublicationConsent}'='true'
   AND teyza_registration.commerce_listing_active(p_reg)), '{}'::jsonb)
 FROM (SELECT (SELECT jsonb_build_object(
 'cashAccepted',coalesce(p.preferences->>'cashAccepted'='true',false),
 'onlinePaymentsAccepted',false,
 'publicPhone',CASE WHEN p.publish_call AND a.record#>>'{phone,providerConfirmed}'='true'
  AND a.record#>>'{phone,number}'~'^\+27[0-9]{9}$' THEN a.record#>>'{phone,number}' END,
 'publicWhatsApp',CASE WHEN p.publish_whatsapp AND a.record#>>'{whatsapp,serviceConsent}'='true'
  AND a.record#>>'{whatsapp,number}'~'^\+27[0-9]{9}$'
  AND ((a.record#>>'{whatsapp,choice}'='same' AND a.record#>>'{whatsapp,number}'=a.record#>>'{phone,number}' AND a.record#>>'{phone,providerConfirmed}'='true')
   OR (a.record#>>'{whatsapp,choice}'='different' AND a.record#>>'{whatsapp,secondNumberSmsVerified}'='true' AND a.record#>>'{whatsapp,verifiedAt}' IS NOT NULL))
  THEN a.record#>>'{whatsapp,number}' END)||CASE WHEN ph.registration_id IS NOT NULL AND ph.owner_id=a.owner_id
  AND teyza_registration.commerce_listing_active(a.registration_id) THEN jsonb_build_object('logoUrl','https://teyza.co.za/public-business-logos/'||a.registration_id||'-'||ph.sha256||'.jpg') ELSE '{}'::jsonb END
 FROM teyza_registration.applications a LEFT JOIN teyza_registration.owner_operation_preferences p USING(registration_id)
 LEFT JOIN teyza_registration.public_business_photos ph USING(registration_id)
 WHERE a.registration_id=p_reg) AS value) base
$newfields$);
 ELSIF existing=$laterfields$
 SELECT jsonb_build_object(
 'cashAccepted',coalesce(p.preferences->>'cashAccepted'='true',false),
 'onlinePaymentsAccepted',teyza_registration.shopper_card_seller_ready(a.registration_id),
 'aboutBusiness',CASE WHEN t.owner_id=a.owner_id AND a.status='approved' AND teyza_registration.commerce_listing_active(a.registration_id) THEN t.about_business ELSE '' END,
 'publicPhone',CASE WHEN p.publish_call AND a.record#>>'{phone,providerConfirmed}'='true'
  AND a.record#>>'{phone,number}'~'^\+27[0-9]{9}$' THEN a.record#>>'{phone,number}' END,
 'publicWhatsApp',CASE WHEN p.publish_whatsapp AND a.record#>>'{whatsapp,serviceConsent}'='true'
  AND a.record#>>'{whatsapp,number}'~'^\+27[0-9]{9}$'
  AND ((a.record#>>'{whatsapp,choice}'='same' AND a.record#>>'{whatsapp,number}'=a.record#>>'{phone,number}' AND a.record#>>'{phone,providerConfirmed}'='true')
   OR (a.record#>>'{whatsapp,choice}'='different' AND a.record#>>'{whatsapp,secondNumberSmsVerified}'='true' AND a.record#>>'{whatsapp,verifiedAt}' IS NOT NULL))
  THEN a.record#>>'{whatsapp,number}' END)||CASE WHEN ph.registration_id IS NOT NULL AND ph.owner_id=a.owner_id
  AND teyza_registration.commerce_listing_active(a.registration_id) THEN jsonb_build_object('logoUrl','https://teyza.co.za/public-business-logos/'||a.registration_id||'-'||ph.sha256||'.jpg') ELSE '{}'::jsonb END
 FROM teyza_registration.applications a LEFT JOIN teyza_registration.owner_operation_preferences p USING(registration_id)
 LEFT JOIN teyza_registration.public_business_photos ph USING(registration_id)
 LEFT JOIN teyza_registration.public_business_about t USING(registration_id)
 WHERE a.registration_id=p_reg
$laterfields$ THEN
  EXECUTE format('CREATE OR REPLACE FUNCTION teyza_registration.listing_card_public_fields(p_reg text) RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS %L',$newlater$
 SELECT base.value || coalesce((
  SELECT jsonb_build_object('aboutBusiness',coalesce(oa.about_business,nullif(base.value->>'aboutBusiness',''),f.about_business,''))
   || CASE WHEN c.jpeg IS NOT NULL THEN jsonb_build_object('coverUrl','https://teyza.co.za/public-business-logos/'||a.registration_id||'-'||c.sha256||'.jpg') ELSE '{}'::jsonb END
  FROM teyza_registration.applications a
  LEFT JOIN teyza_registration.public_business_covers c ON c.registration_id=a.registration_id AND c.owner_id=a.owner_id
  LEFT JOIN teyza_registration.public_business_owner_about oa ON oa.registration_id=a.registration_id AND oa.owner_id=a.owner_id
  LEFT JOIN teyza_registration.public_final_submissions f ON f.registration_id=a.registration_id AND f.state='approved'
   AND EXISTS(SELECT 1 FROM teyza_registration.owner_intake i WHERE i.intake_id=f.intake_id AND i.canonical_owner_id=a.owner_id)
  WHERE a.registration_id=p_reg AND a.status='approved' AND a.record#>>'{business,locationPublicationConsent}'='true'
   AND teyza_registration.commerce_listing_active(p_reg)), '{}'::jsonb)
 FROM (SELECT (SELECT jsonb_build_object(
 'cashAccepted',coalesce(p.preferences->>'cashAccepted'='true',false),
 'onlinePaymentsAccepted',teyza_registration.shopper_card_seller_ready(a.registration_id),
 'aboutBusiness',CASE WHEN t.owner_id=a.owner_id AND a.status='approved' AND teyza_registration.commerce_listing_active(a.registration_id) THEN t.about_business ELSE '' END,
 'publicPhone',CASE WHEN p.publish_call AND a.record#>>'{phone,providerConfirmed}'='true'
  AND a.record#>>'{phone,number}'~'^\+27[0-9]{9}$' THEN a.record#>>'{phone,number}' END,
 'publicWhatsApp',CASE WHEN p.publish_whatsapp AND a.record#>>'{whatsapp,serviceConsent}'='true'
  AND a.record#>>'{whatsapp,number}'~'^\+27[0-9]{9}$'
  AND ((a.record#>>'{whatsapp,choice}'='same' AND a.record#>>'{whatsapp,number}'=a.record#>>'{phone,number}' AND a.record#>>'{phone,providerConfirmed}'='true')
   OR (a.record#>>'{whatsapp,choice}'='different' AND a.record#>>'{whatsapp,secondNumberSmsVerified}'='true' AND a.record#>>'{whatsapp,verifiedAt}' IS NOT NULL))
  THEN a.record#>>'{whatsapp,number}' END)||CASE WHEN ph.registration_id IS NOT NULL AND ph.owner_id=a.owner_id
  AND teyza_registration.commerce_listing_active(a.registration_id) THEN jsonb_build_object('logoUrl','https://teyza.co.za/public-business-logos/'||a.registration_id||'-'||ph.sha256||'.jpg') ELSE '{}'::jsonb END
 FROM teyza_registration.applications a LEFT JOIN teyza_registration.owner_operation_preferences p USING(registration_id)
 LEFT JOIN teyza_registration.public_business_photos ph USING(registration_id)
 LEFT JOIN teyza_registration.public_business_about t USING(registration_id)
 WHERE a.registration_id=p_reg) AS value) base
$newlater$);
 ELSE RAISE EXCEPTION 'Public card projection differs'; END IF;
END $patch$;
