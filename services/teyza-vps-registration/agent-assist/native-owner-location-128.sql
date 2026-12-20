BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
ALTER TABLE teyza_registration.approved_location_followups ADD COLUMN IF NOT EXISTS proposed_address_128 jsonb;
CREATE OR REPLACE FUNCTION teyza_agent_assist.native_owner_location_128(p_hash text, p_capture jsonb, p_address jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'teyza_registration', 'teyza', 'pg_temp'
AS $function$
DECLARE a teyza_registration.applications%ROWTYPE; r teyza_registration.approved_location_followups%ROWTYPE;
reg text; lat double precision; lon double precision; accuracy double precision; stamp timestamptz;
BEGIN
reg:=teyza_agent_assist.native_commerce_registration(teyza_agent_assist.native_commerce_owner(p_hash));
IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=reg FOR UPDATE;
IF NOT FOUND OR a.status<>'approved' OR NOT teyza_registration.commerce_listing_active(reg) THEN RETURN jsonb_build_object('status',403); END IF;
IF a.record#>>'{location,mapPublicationPending}' IS DISTINCT FROM 'true' THEN
RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'state','not_required'));
END IF;
IF a.record#>>'{location,source}' IS DISTINCT FROM 'address_only'
OR a.record#>>'{business,locationPublicationConsent}' IS DISTINCT FROM 'true'
OR a.record#>>'{claim,kind}' IS DISTINCT FROM 'new'
OR NOT EXISTS(SELECT 1 FROM teyza_registration.approved_claims c WHERE c.registration_id=reg AND c.directory_place_id IS NULL)
THEN RETURN jsonb_build_object('status',409); END IF;
SELECT * INTO r FROM teyza_registration.approved_location_followups WHERE registration_id=reg ORDER BY submitted_at DESC,request_id LIMIT 1;
IF p_capture IS NOT NULL THEN
IF jsonb_typeof(p_address) IS DISTINCT FROM 'object' OR
NOT(p_address ?& ARRAY['address','area','city','province']) OR
(SELECT count(*) FROM jsonb_object_keys(p_address))<>4 OR
EXISTS(SELECT 1 FROM jsonb_each(p_address) x WHERE jsonb_typeof(x.value)<>'string' OR length(btrim(x.value#>>'{}')) NOT BETWEEN 1 AND 200 OR (x.value#>>'{}')~'[[:cntrl:]]')
OR lower(btrim(p_address->>'province')) IS DISTINCT FROM lower(btrim(coalesce(a.record#>>'{location,province}',a.record#>>'{business,province}')))
THEN RETURN jsonb_build_object('status',400); END IF;
IF r.state='pending_review' THEN RETURN jsonb_build_object('status',409); END IF;
IF jsonb_typeof(p_capture) IS DISTINCT FROM 'object' OR
NOT(p_capture ?& ARRAY['latitude','longitude','accuracyM','capturedAt','onSite','publicationConsent']) OR
(SELECT count(*) FROM jsonb_object_keys(p_capture))<>6 OR
p_capture->'onSite' IS DISTINCT FROM 'true'::jsonb OR p_capture->'publicationConsent' IS DISTINCT FROM 'true'::jsonb OR
jsonb_typeof(p_capture->'latitude') IS DISTINCT FROM 'number' OR jsonb_typeof(p_capture->'longitude') IS DISTINCT FROM 'number' OR
jsonb_typeof(p_capture->'accuracyM') IS DISTINCT FROM 'number' OR jsonb_typeof(p_capture->'capturedAt') IS DISTINCT FROM 'number'
THEN RETURN jsonb_build_object('status',400); END IF;
IF (p_capture->>'latitude')::numeric NOT BETWEEN -35 AND -22 OR (p_capture->>'longitude')::numeric NOT BETWEEN 16 AND 34
OR (p_capture->>'accuracyM')::numeric<=0 OR (p_capture->>'accuracyM')::numeric>100
OR (p_capture->>'capturedAt')::numeric NOT BETWEEN extract(epoch FROM clock_timestamp()-interval '5 minutes')*1000 AND extract(epoch FROM clock_timestamp()+interval '30 seconds')*1000
THEN RETURN jsonb_build_object('status',400); END IF;
lat:=(p_capture->>'latitude')::double precision; lon:=(p_capture->>'longitude')::double precision;
accuracy:=(p_capture->>'accuracyM')::double precision; stamp:=to_timestamp((p_capture->>'capturedAt')::double precision/1000);
INSERT INTO teyza_registration.approved_location_followups(request_id,registration_id,application_revision,latitude,longitude,accuracy_m,captured_at,old_location,proposed_address_128)
VALUES(gen_random_uuid(),reg,a.revision,lat,lon,accuracy,stamp,a.record->'location',p_address) RETURNING * INTO r;
END IF;
RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'state',coalesce(r.state,'capture_required'),'reason',CASE WHEN r.state='needs_correction' THEN r.review_note END));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $function$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_owner_location_128(text,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_owner_location_128(text,jsonb,jsonb) TO teyza_agent_native;
-- Preserve the existing independently authenticated Admin approval rules and
-- display the proposed address before committing it to the public record.
DO $patch$
DECLARE s text; original text; replacement text; k text;
BEGIN
 SELECT pg_get_functiondef('teyza_registration.approved_location_review(uuid,text,text,text,boolean)'::regprocedure) INTO s;
 original:='loc:=a.record->''location''||jsonb_build_object(';
 replacement:='loc:=a.record->''location''||coalesce(r.proposed_address_128,''{}''::jsonb)||jsonb_build_object(';
 IF position(replacement in s)=0 THEN
  IF length(s)-length(replace(s,original,''))<>length(original) THEN RAISE EXCEPTION 'Location approval anchor differs'; END IF;
  EXECUTE replace(s,original,replacement);
 END IF;
 SELECT pg_get_functiondef('teyza_registration.approved_growth_admin_queue(bytea)'::regprocedure) INTO s;
 FOREACH k IN ARRAY ARRAY['address','area','city','province'] LOOP
  original:=format('%L,a.record#>>%L',k,'{location,'||k||'}');
  replacement:=format('%L,coalesce(r.proposed_address_128->>%L,a.record#>>%L)',k,k,'{location,'||k||'}');
  IF position(replacement in s)=0 THEN
   IF length(s)-length(replace(s,original,''))<>length(original) THEN RAISE EXCEPTION 'Location queue anchor differs: %',k; END IF;
   s:=replace(s,original,replacement);
  END IF;
 END LOOP;
 EXECUTE s;
END $patch$;
DO $$ BEGIN
 IF teyza_agent_assist.native_owner_location_128(repeat('0',64),NULL,NULL)->>'status' IS DISTINCT FROM '403' THEN
 RAISE EXCEPTION 'Unbound owner not denied'; END IF;
END $$;
COMMIT;
