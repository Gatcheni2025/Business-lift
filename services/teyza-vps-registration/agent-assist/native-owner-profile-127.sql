BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE OR REPLACE FUNCTION teyza_agent_assist.native_approved_owner_127(p_uid text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT teyza_agent_assist.native_commerce_registration(p_uid) IS NOT NULL
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_approved_owner_127(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_approved_owner_127(text) TO teyza_agent_native;
DO $guard$
DECLARE src text;
BEGIN
 SELECT prosrc INTO src FROM pg_proc WHERE oid='teyza_agent_assist.native_owner_final_status(text)'::regprocedure;
 IF position('teyza_registration.final_owner_projection(who)' in src)=0 OR position('native_owner_enabled(uid)' in src)=0 THEN
  RAISE EXCEPTION 'Unexpected existing native owner status';
 END IF;
END $guard$;
CREATE OR REPLACE FUNCTION teyza_agent_assist.native_owner_final_status(p_uid text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE who uuid; result jsonb; reg text; details jsonb; loc jsonb;
BEGIN
 SELECT intake_id INTO who FROM teyza_agent_assist.owner_bindings WHERE uid=p_uid AND teyza_agent_assist.native_owner_enabled(uid);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 result:=teyza_registration.final_owner_projection(who);
 IF result->>'businessApproved'='true' THEN
  reg:=teyza_agent_assist.native_commerce_registration(p_uid);
  IF reg IS NOT NULL THEN
   SELECT record INTO details FROM teyza_registration.applications WHERE registration_id=reg AND status='approved';
   loc:=details->'location';
   IF nullif(details#>>'{business,name}','') IS NOT NULL THEN
    result:=result||jsonb_build_object('registrationId',reg,'profile',jsonb_build_object(
      'name',left(details#>>'{business,name}',500),'category',left(coalesce(details#>>'{business,category}',''),500),
      'address',left(coalesce(loc->>'address',loc->>'streetAddress',''),500),'area',left(coalesce(loc->>'area',loc->>'suburb',''),500),
      'city',left(coalesce(loc->>'city',loc->>'town',''),500),'province',left(coalesce(loc->>'province',details#>>'{business,province}',''),500),
      'locationReady',CASE WHEN jsonb_typeof(loc->'latitude')='number' AND jsonb_typeof(loc->'longitude')='number' THEN
       (loc->>'latitude')::numeric BETWEEN -35 AND -22 AND (loc->>'longitude')::numeric BETWEEN 16 AND 34
       AND coalesce(details#>>'{business,locationPublicationConsent}','false')='true' AND coalesce(loc->>'geographyChecked','false')='true'
       AND coalesce(details#>>'{claim,directorySearchCompleted}','false')='true' AND coalesce(loc->>'mapPublicationPending','false')='false' ELSE false END));
   END IF;
  END IF;
 END IF;
 RETURN jsonb_build_object('status',200,'result',result);
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_owner_final_status(text) FROM PUBLIC;
DO $$ BEGIN
 IF teyza_agent_assist.native_approved_owner_127('nonexistent-127-test') OR
 teyza_agent_assist.native_owner_final_status('nonexistent-127-test')->>'status' IS DISTINCT FROM '403' THEN
  RAISE EXCEPTION 'Unknown owner not denied';
 END IF;
END $$;
COMMIT;
