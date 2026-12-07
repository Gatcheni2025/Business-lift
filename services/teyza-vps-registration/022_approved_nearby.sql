-- 022: nearby public read, only approved and actively entitled businesses.
CREATE FUNCTION teyza_registration.public_approved_nearby(p_lat double precision,p_lon double precision,p_radius integer,p_category text)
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
 'teyzaVerified',true,'sellingEnabled',false) ORDER BY metres,registration_id),'[]'::jsonb) INTO items FROM page;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'provider','teyza_verified','entries',items));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_approved_nearby(double precision,double precision,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_approved_nearby(double precision,double precision,integer,text) TO teyza_approved_listing_reader;
