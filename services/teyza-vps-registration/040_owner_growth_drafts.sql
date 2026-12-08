-- 040: authenticated website growth drafts. No charge, entitlement, ad publication,
-- auto-renewal authorization or historical merchant mutation.
CREATE TABLE teyza_registration.owner_growth_drafts(
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 service text NOT NULL CHECK(service IN ('advertise','sell')),
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 1000000000),
 draft jsonb NOT NULL CHECK(jsonb_typeof(draft)='object'),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(registration_id,service)
);
REVOKE ALL ON TABLE teyza_registration.owner_growth_drafts FROM PUBLIC,teyza_public_evidence,teyza_real_review,teyza_staff_app;
CREATE FUNCTION teyza_registration.public_owner_growth(p_uid text,p_provider text,p_subject text,p_email text,p_revision integer,p_draft jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE owner jsonb; status jsonb; reg text; v_service text; item jsonb; changed integer; ads jsonb; sell jsonb;
BEGIN
 owner:=teyza_registration.public_owner_operations(p_uid,p_provider,p_subject,p_email,NULL,NULL);
 IF owner->>'status' IS DISTINCT FROM '200' THEN RETURN owner; END IF;
 reg:=owner#>>'{result,registrationId}';
 status:=teyza_registration.public_final_status(p_uid,p_provider,p_subject,p_email);
 IF status#>>'{result,registrationId}' IS DISTINCT FROM reg OR status#>>'{result,businessApproved}' IS DISTINCT FROM 'true'
  OR status#>>'{result,membershipActive}' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_revision IS NOT NULL OR p_draft IS NOT NULL THEN
  IF p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 999999999 OR jsonb_typeof(p_draft) IS DISTINCT FROM 'object'
   OR (SELECT count(*) FROM jsonb_object_keys(p_draft))<>3 OR p_draft->>'registrationId' IS DISTINCT FROM reg
   OR p_draft->>'service' NOT IN ('advertise','sell') OR jsonb_typeof(p_draft->'details') IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status',400); END IF;
  v_service:=p_draft->>'service';item:=p_draft->'details';
  IF v_service='advertise' THEN
   IF (SELECT count(*) FROM jsonb_object_keys(item))<>5
    OR jsonb_typeof(item->'title') IS DISTINCT FROM 'string' OR length(btrim(item->>'title')) NOT BETWEEN 5 AND 80
    OR jsonb_typeof(item->'message') IS DISTINCT FROM 'string' OR length(btrim(item->>'message')) NOT BETWEEN 12 AND 240
    OR (item->>'title')~'[[:cntrl:]]' OR (item->>'message')~'[[:cntrl:]]'
    OR jsonb_typeof(item->'mode') IS DISTINCT FROM 'string' OR item->>'mode' NOT IN ('once','continuous')
    OR jsonb_typeof(item->'capped') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(item->'blocks') IS DISTINCT FROM 'number' OR item->>'blocks' !~ '^([1-9]|[1-4][0-9]|5[0-2])$'
    OR (item->>'mode'='once' AND item->>'capped'<>'true')
   THEN RETURN jsonb_build_object('status',400); END IF;
  ELSE
   IF item IS DISTINCT FROM '{"interested":true}'::jsonb THEN RETURN jsonb_build_object('status',400); END IF;
  END IF;
  IF p_revision=0 THEN
   INSERT INTO teyza_registration.owner_growth_drafts(registration_id,service,revision,draft)
   VALUES(reg,v_service,1,item) ON CONFLICT(registration_id,service) DO NOTHING;
  ELSE
   UPDATE teyza_registration.owner_growth_drafts d SET revision=revision+1,draft=item,updated_at=clock_timestamp()
    WHERE d.registration_id=reg AND d.service=v_service AND d.revision=p_revision;
  END IF;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 SELECT jsonb_build_object('revision',revision,'details',draft) INTO ads FROM teyza_registration.owner_growth_drafts d WHERE d.registration_id=reg AND d.service='advertise';
 SELECT jsonb_build_object('revision',revision,'details',draft) INTO sell FROM teyza_registration.owner_growth_drafts d WHERE d.registration_id=reg AND d.service='sell';
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'registrationId',reg,'advertise',ads,'sell',sell,'checkoutReady',false));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_owner_growth(text,text,text,text,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_owner_growth(text,text,text,text,integer,jsonb) TO teyza_public_evidence;
