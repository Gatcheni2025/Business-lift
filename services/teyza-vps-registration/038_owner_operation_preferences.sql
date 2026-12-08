-- 038: verified owner operational preferences, not service activation.
-- No legacy merchant writes, payments, orders, deliveries or notifications.
CREATE TABLE teyza_registration.owner_operation_preferences(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK(revision BETWEEN 1 AND 1000000000),
 preferences jsonb NOT NULL CHECK(jsonb_typeof(preferences)='object'),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE teyza_registration.owner_operation_preferences FROM PUBLIC,teyza_public_evidence,teyza_real_review,teyza_staff_app;

CREATE FUNCTION teyza_registration.public_owner_operations(p_uid text,p_provider text,p_subject text,p_email text,p_revision integer,p_preferences jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reg text; rev integer; prefs jsonb; k text; changed integer;
 defaults jsonb:='{"cashAccepted":false,"onlinePaymentRequested":false,"pickupEnabled":false,"deliveryEnabled":false,"deliveryFeeCents":0,"deliveryRadiusKm":0,"orderEmails":true,"orderAlerts":true,"chatAlerts":true,"popupAlerts":true}'::jsonb;
BEGIN
 SELECT a.registration_id INTO reg
 FROM teyza_registration.owner_intake o
 JOIN teyza_registration.public_final_submissions f USING(intake_id)
 JOIN teyza_registration.applications a ON a.registration_id=f.registration_id AND a.owner_id=o.canonical_owner_id
 JOIN teyza.accounts u ON u.id=o.canonical_owner_id
 WHERE o.auth_project='business-lift-3c19c' AND o.auth_uid=p_uid AND o.provider_id=p_provider
 AND o.provider_subject=p_subject AND lower(btrim(o.verified_email))=lower(btrim(p_email))
 AND o.state='ready_to_register' AND u.status='active' AND f.state='approved' AND a.status='approved'
 AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text
 FOR SHARE OF o,f,a,u;
 IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_revision IS NOT NULL OR p_preferences IS NOT NULL THEN
  IF p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 999999999 OR jsonb_typeof(p_preferences) IS DISTINCT FROM 'object'
   THEN RETURN jsonb_build_object('status',400); END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_preferences))<>10 THEN RETURN jsonb_build_object('status',400); END IF;
  FOREACH k IN ARRAY ARRAY['cashAccepted','onlinePaymentRequested','pickupEnabled','deliveryEnabled','orderEmails','orderAlerts','chatAlerts','popupAlerts'] LOOP
   IF jsonb_typeof(p_preferences->k) IS DISTINCT FROM 'boolean' THEN RETURN jsonb_build_object('status',400); END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['deliveryFeeCents','deliveryRadiusKm'] LOOP
   IF jsonb_typeof(p_preferences->k) IS DISTINCT FROM 'number' OR (p_preferences->>k)!~'^(0|[1-9][0-9]{0,5})$'
    THEN RETURN jsonb_build_object('status',400); END IF;
  END LOOP;
  IF (p_preferences->>'deliveryFeeCents')::int NOT BETWEEN 0 AND 100000
   OR (CASE WHEN p_preferences->>'deliveryEnabled'='true' THEN (p_preferences->>'deliveryRadiusKm')::int NOT BETWEEN 1 AND 100
   ELSE (p_preferences->>'deliveryRadiusKm')::int<>0 OR (p_preferences->>'deliveryFeeCents')::int<>0 END)
   THEN RETURN jsonb_build_object('status',400); END IF;
  IF p_revision=0 THEN
   INSERT INTO teyza_registration.owner_operation_preferences(registration_id,revision,preferences)
    VALUES(reg,1,p_preferences) ON CONFLICT(registration_id) DO NOTHING;
  ELSE
   UPDATE teyza_registration.owner_operation_preferences SET revision=revision+1,preferences=p_preferences,updated_at=clock_timestamp()
    WHERE registration_id=reg AND revision=p_revision;
  END IF;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 SELECT revision,preferences INTO rev,prefs FROM teyza_registration.owner_operation_preferences WHERE registration_id=reg;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'registrationId',reg,
  'revision',coalesce(rev,0),'preferences',coalesce(prefs,defaults),
  'readiness',jsonb_build_object('orders',false,'chat',false,'supportChat',false,'cash',false,'onlinePayments',false,'delivery',false,'orderEmail',false,'push',false)));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_owner_operations(text,text,text,text,integer,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_owner_operations(text,text,text,text,integer,jsonb) TO teyza_public_evidence;
