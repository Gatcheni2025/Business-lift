-- 039: public card preferences; no new commerce authorization.
-- Owner phone/WhatsApp require distinct public-contact consent (default off).
ALTER TABLE teyza_registration.owner_operation_preferences
 ADD COLUMN publish_call boolean NOT NULL DEFAULT false,
 ADD COLUMN publish_whatsapp boolean NOT NULL DEFAULT false;

CREATE FUNCTION teyza_registration.public_owner_operations_v2(p_uid text,p_provider text,p_subject text,p_email text,p_revision integer,p_preferences jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE r jsonb; reg text; c boolean:=false; w boolean:=false;
BEGIN
 IF p_preferences IS NOT NULL THEN
  IF jsonb_typeof(p_preferences) IS DISTINCT FROM 'object'
   OR jsonb_typeof(p_preferences->'publishCall') IS DISTINCT FROM 'boolean'
   OR jsonb_typeof(p_preferences->'publishWhatsApp') IS DISTINCT FROM 'boolean'
   THEN RETURN jsonb_build_object('status',400); END IF;
 END IF;
 r:=teyza_registration.public_owner_operations(p_uid,p_provider,p_subject,p_email,p_revision,
   p_preferences-'publishCall'-'publishWhatsApp');
 IF r->>'status' IS DISTINCT FROM '200' THEN RETURN r; END IF;
 reg:=r#>>'{result,registrationId}';
 IF p_preferences IS NOT NULL THEN
  UPDATE teyza_registration.owner_operation_preferences SET publish_call=(p_preferences->>'publishCall')::boolean,
    publish_whatsapp=(p_preferences->>'publishWhatsApp')::boolean WHERE registration_id=reg;
 END IF;
 SELECT publish_call,publish_whatsapp INTO c,w FROM teyza_registration.owner_operation_preferences WHERE registration_id=reg;
 r:=jsonb_set(r,'{result,preferences}',(r#>'{result,preferences}')||jsonb_build_object('publishCall',coalesce(c,false),'publishWhatsApp',coalesce(w,false)));
 RETURN r;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_owner_operations_v2(text,text,text,text,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_owner_operations_v2(text,text,text,text,integer,jsonb) TO teyza_public_evidence;

CREATE FUNCTION teyza_registration.listing_card_public_fields(p_reg text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT jsonb_build_object(
 'cashAccepted',coalesce(p.preferences->>'cashAccepted'='true',false),
 'onlinePaymentsAccepted',false,
 'publicPhone',CASE WHEN p.publish_call AND a.record#>>'{phone,providerConfirmed}'='true'
  AND a.record#>>'{phone,number}'~'^\+27[0-9]{9}$' THEN a.record#>>'{phone,number}' END,
 'publicWhatsApp',CASE WHEN p.publish_whatsapp AND a.record#>>'{whatsapp,serviceConsent}'='true'
  AND a.record#>>'{whatsapp,number}'~'^\+27[0-9]{9}$'
  AND ((a.record#>>'{whatsapp,choice}'='same' AND a.record#>>'{whatsapp,number}'=a.record#>>'{phone,number}' AND a.record#>>'{phone,providerConfirmed}'='true')
   OR (a.record#>>'{whatsapp,choice}'='different' AND a.record#>>'{whatsapp,secondNumberSmsVerified}'='true' AND a.record#>>'{whatsapp,verifiedAt}' IS NOT NULL))
  THEN a.record#>>'{whatsapp,number}' END)
 FROM teyza_registration.applications a LEFT JOIN teyza_registration.owner_operation_preferences p USING(registration_id)
 WHERE a.registration_id=p_reg
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.listing_card_public_fields(text) FROM PUBLIC,teyza_public_evidence,teyza_real_review,teyza_staff_app,teyza_approved_listing_reader;

-- 022: nearby public read, only approved and actively entitled businesses.
CREATE OR REPLACE FUNCTION teyza_registration.public_approved_nearby(p_lat double precision,p_lon double precision,p_radius integer,p_category text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE items jsonb;
BEGIN
 IF p_lat IS NULL OR p_lat NOT BETWEEN -35 AND -22 OR p_lon IS NULL OR p_lon NOT BETWEEN 16 AND 34
 OR p_radius IS NULL OR p_radius NOT BETWEEN 1000 AND 50000 OR p_category IS NULL OR p_category NOT IN ('spaza','variety','wholesale')
 THEN RETURN jsonb_build_object('status',400); END IF;
 WITH eligible AS (
 SELECT a.registration_id,a.record,
 CASE WHEN jsonb_typeof(a.record#>'{location,latitude}')='number' THEN (a.record#>>'{location,latitude}')::double precision END AS lat,
 CASE WHEN jsonb_typeof(a.record#>'{location,longitude}')='number' THEN (a.record#>>'{location,longitude}')::double precision END AS lon
 FROM teyza_registration.applications a
 JOIN teyza_registration.public_listing_entitlements e USING(registration_id)
 JOIN teyza_registration.public_final_submissions f USING(registration_id)
 WHERE f.state='approved' AND a.status='approved'
 AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text
 AND a.record#>>'{business,locationPublicationConsent}'='true'
 AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp()
 AND a.record#>>'{business,category}'=CASE p_category WHEN 'variety' THEN 'retail' ELSE p_category END
 ), nearest AS (
 SELECT *,12742000*asin(sqrt(least(1.0,greatest(0.0,
 power(sin(radians(lat-p_lat)/2),2)+cos(radians(p_lat))*cos(radians(lat))*power(sin(radians(lon-p_lon)/2),2))))) AS metres
 FROM eligible WHERE lat BETWEEN -35 AND -22 AND lon BETWEEN 16 AND 34
 AND abs(lat-p_lat)<=p_radius/110000.0 AND abs(lon-p_lon)<=p_radius/89000.0
 ), page AS (
 SELECT * FROM nearest WHERE metres<=p_radius ORDER BY metres,registration_id LIMIT 100
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',registration_id,'name',record#>>'{business,name}',
 'businessType',record#>>'{business,businessType}','shopCategory',p_category,'area',record#>>'{location,area}',
 'address',record#>>'{location,address}','latitude',lat,'longitude',lon,'directoryPlaceId',record#>'{claim,placeId}',
 'teyzaVerified',true,'sellingEnabled',false)||teyza_registration.listing_card_public_fields(registration_id) ORDER BY metres,registration_id),'[]'::jsonb) INTO items FROM page;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'provider','teyza_verified','entries',items));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_approved_nearby(double precision,double precision,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_approved_nearby(double precision,double precision,integer,text) TO teyza_approved_listing_reader;

-- 037: public business search by name / town / suburb, independent of GPS.
-- Only currently approved, entitled, publication-consented businesses.
-- Never return owner information, evidence, private identifiers or coordinates.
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
   AND (strpos(lower(a.record#>>'{business,name}'),q)>0 OR lower(btrim(a.record#>>'{location,city}'))=q
      OR lower(btrim(a.record#>>'{location,area}'))=q)
  ORDER BY (lower(a.record#>>'{business,name}')=q) DESC NULLS LAST,a.record#>>'{business,name}',a.registration_id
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
REVOKE ALL ON FUNCTION teyza_registration.public_approved_business_search(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_approved_business_search(text) TO teyza_approved_listing_reader;
