-- Add only the two minimum privileges required by the existing staff gateway.
-- Never grant SELECT/UPDATE on applications, private evidence or payment data.
DO $guard$
BEGIN
 IF current_database() <> 'teyza_staff' OR to_regclass('teyza_registration.applications') IS NULL
 OR to_regprocedure('teyza_registration.admin_queue(bytea,text,integer)') IS NULL
 OR to_regprocedure('teyza_registration.active_admin(bytea)') IS NULL
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_staff_app') THEN
  RAISE EXCEPTION 'Expected permanent staff registration schema and role are required';
 END IF;
END $guard$;
CREATE FUNCTION teyza_registration.admin_detail(p_token bytea,p_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp
AS $fn$
DECLARE who uuid; result jsonb;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403,'error','Active Administrator session required.'); END IF;
 IF p_id IS NULL OR p_id !~ '^[A-Za-z0-9_.:-]{1,160}$' THEN
  RETURN jsonb_build_object('status',400,'error','Invalid application.');
 END IF;
 SELECT jsonb_build_object(
  'registrationId',a.registration_id,'revision',a.revision,'status',a.status,
  'businessName',a.record#>>'{business,name}','province',a.record#>>'{business,province}',
  'businessType',a.record#>>'{business,businessType}','legalType',a.record#>>'{business,legalType}',
  'address',a.record#>>'{location,address}','area',a.record#>>'{location,area}',
  'submittedAt',a.submitted_at,'source',a.source,
  'provider',a.record#>>'{account,provider}',
  'phoneEvidenceRecorded',coalesce(a.record#>>'{phone,verifiedAt}' IS NOT NULL,false),
  'whatsappChoice',a.record#>>'{whatsapp,choice}',
  'locationEvidenceRecorded',coalesce(a.record#>>'{location,receiptId}' IS NOT NULL,false),
  'claimType',a.record#>>'{claim,kind}',
  'billingPath',a.record#>>'{plan,mode}',
  'evidence',coalesce((SELECT jsonb_agg(jsonb_build_object('kind',e.kind,'scanState',e.scan_state) ORDER BY e.kind)
   FROM teyza_registration.private_evidence e WHERE e.registration_id=a.registration_id AND e.evidence_revision=a.evidence_revision),'[]'::jsonb),
  'reviewEnabled',false
 ) INTO result FROM teyza_registration.applications a
 WHERE a.registration_id=p_id AND a.submitted_at IS NOT NULL AND a.status<>'draft';
 IF result IS NULL THEN RETURN jsonb_build_object('status',404,'error','Submitted application not found.'); END IF;
 RETURN jsonb_build_object('status',200,'result',result);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.admin_detail(bytea,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_staff_app;
GRANT EXECUTE ON FUNCTION teyza_registration.admin_queue(bytea,text,integer) TO teyza_staff_app;
GRANT EXECUTE ON FUNCTION teyza_registration.admin_detail(bytea,text) TO teyza_staff_app;
