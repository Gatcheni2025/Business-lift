-- 037: public business search by name / town / suburb, independent of GPS.
-- Only currently approved, entitled, publication-consented businesses.
-- Never return owner information, evidence, private identifiers or coordinates.
CREATE FUNCTION teyza_registration.public_approved_business_search(p_query text)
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
   'province',record#>>'{location,province}','mapPublicationPending',pending,'teyzaVerified',true)
   ORDER BY (lower(record#>>'{business,name}')=q) DESC NULLS LAST,record#>>'{business,name}',registration_id),'[]'::jsonb)
 INTO items FROM candidates;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'provider','teyza_verified_search','entries',items));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_approved_business_search(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_approved_business_search(text) TO teyza_approved_listing_reader;
