-- Public local commerce feed and separation of merchant and payment privileges.
BEGIN;
CREATE ROLE teyza_commerce_payment NOLOGIN NOINHERIT;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_commerce_payment;
REVOKE EXECUTE ON FUNCTION teyza_registration.commerce_growth_claim(text,text,text,text,text,integer,uuid,text),
 teyza_registration.commerce_growth_lookup(text,text,text,text,text,text),
 teyza_registration.commerce_growth_save_checkout(text,text,text),
 teyza_registration.commerce_growth_record_paid(text,text,text,timestamptz,integer,text)
 FROM teyza_commerce_api;
GRANT EXECUTE ON FUNCTION teyza_registration.commerce_growth_claim(text,text,text,text,text,integer,uuid,text),
 teyza_registration.commerce_growth_lookup(text,text,text,text,text,text),
 teyza_registration.commerce_growth_save_checkout(text,text,text),
 teyza_registration.commerce_growth_record_paid(text,text,text,timestamptz,integer,text)
 TO teyza_commerce_payment;

CREATE FUNCTION teyza_registration.commerce_local_catalogue(p_lat double precision,p_lon double precision,p_radius integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE entries jsonb;
BEGIN
 IF p_lat IS NULL OR p_lon IS NULL OR p_radius IS NULL OR p_lat NOT BETWEEN -35 AND -22 OR p_lon NOT BETWEEN 16 AND 34 OR p_radius NOT BETWEEN 1000 AND 20000
 THEN RETURN jsonb_build_object('status',400); END IF;
 WITH eligible AS MATERIALIZED (
  SELECT a.registration_id,a.record,o.preferences,
   CASE WHEN jsonb_typeof(a.record#>'{location,latitude}')='number' THEN (a.record#>>'{location,latitude}')::double precision END AS lat,
   CASE WHEN jsonb_typeof(a.record#>'{location,longitude}')='number' THEN (a.record#>>'{location,longitude}')::double precision END AS lon
  FROM teyza_registration.applications a JOIN teyza_registration.owner_operation_preferences o USING(registration_id)
  WHERE a.status='approved' AND a.record#>>'{business,locationPublicationConsent}'='true'
  AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
  AND a.record#>>'{business,category}' IN ('spaza','retail')
  AND o.preferences->>'cashAccepted'='true'
  AND (o.preferences->>'pickupEnabled'='true' OR o.preferences->>'deliveryEnabled'='true')
  AND teyza_registration.commerce_selling_active(a.registration_id)
  AND EXISTS(SELECT 1 FROM teyza_registration.commerce_products p WHERE p.registration_id=a.registration_id AND p.published AND p.stock>0)
 ), nearby AS (
  SELECT *,teyza_registration.commerce_distance_m(lat,lon,p_lat,p_lon) AS metres FROM eligible
  WHERE lat BETWEEN -35 AND -22 AND lon BETWEEN 16 AND 34
  AND abs(lat-p_lat)<=p_radius/110000.0 AND abs(lon-p_lon)<=p_radius/89000.0
 ), selected AS (
  SELECT * FROM nearby WHERE metres<=p_radius ORDER BY metres,registration_id LIMIT 50
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
 'id',s.registration_id,'name',s.record#>>'{business,name}','area',s.record#>>'{location,area}',
 'address',s.record#>>'{location,address}','city',s.record#>>'{location,city}',
 'businessType',s.record#>>'{business,businessType}','shopCategory',CASE s.record#>>'{business,category}' WHEN 'spaza' THEN 'spaza' ELSE 'variety' END,
 'latitude',s.lat,'longitude',s.lon,'identityVerified',true,'source','vps_commerce_v1',
 'pickupEnabled',s.preferences->>'pickupEnabled'='true','deliveryEnabled',s.preferences->>'deliveryEnabled'='true',
 'deliveryFeeCents',3700,'products',(SELECT coalesce(jsonb_agg(p.item ORDER BY p.item->>'name',p.item->>'id'),'[]'::jsonb) FROM (
 SELECT jsonb_build_object('id',product_id,'name',name,'category',category,'priceCents',price_cents,'stock',stock,'inStock',true) AS item
 FROM teyza_registration.commerce_products WHERE registration_id=s.registration_id AND published AND stock>0 ORDER BY name,product_id LIMIT 100) p),
 'services',jsonb_build_object('cardPayments',false,'liveChat',false,'onlinePaymentsEnabled',false),
 'commerce',jsonb_build_object('onlineOrdersEnabled',true,'onlineOrdersReady',true,'onlinePaymentsReady',false,'onlinePaymentsReason','settlement_pending')
 ) ORDER BY s.metres,s.registration_id),'[]'::jsonb) INTO entries FROM selected s;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('entries',entries));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.commerce_local_catalogue(double precision,double precision,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.commerce_local_catalogue(double precision,double precision,integer) TO teyza_commerce_api;
COMMIT;
