-- Additive follow-up to address-only approval. Keep original evidence,
-- final decision, approved claim identity, membership and billing intact.
BEGIN;
CREATE TABLE teyza_registration.approved_location_followups(
 request_id uuid PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 application_revision integer NOT NULL,
 latitude double precision NOT NULL CHECK(latitude BETWEEN -35 AND -22),
 longitude double precision NOT NULL CHECK(longitude BETWEEN 16 AND 34),
 accuracy_m double precision NOT NULL CHECK(accuracy_m>0 AND accuracy_m<=100),
 captured_at timestamptz NOT NULL,
 submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'pending_review' CHECK(state IN ('pending_review','approved','needs_correction')),
 old_location jsonb NOT NULL,
 reviewer_id uuid REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 reviewed_at timestamptz,
 review_note text,
 CHECK((state='pending_review')=(reviewer_id IS NULL AND reviewed_at IS NULL AND review_note IS NULL))
);
CREATE UNIQUE INDEX approved_location_one_pending ON teyza_registration.approved_location_followups(registration_id) WHERE state='pending_review';
REVOKE ALL ON TABLE teyza_registration.approved_location_followups FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app;

CREATE FUNCTION teyza_registration.approved_location_owner(p_uid text,p_provider text,p_subject text,p_email text,p_reg text,p_capture jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE a teyza_registration.applications%ROWTYPE; r teyza_registration.approved_location_followups%ROWTYPE;
 reg text; lat double precision; lon double precision; accuracy double precision; stamp timestamptz;
BEGIN
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL OR reg IS DISTINCT FROM p_reg THEN RETURN jsonb_build_object('status',403); END IF;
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
  INSERT INTO teyza_registration.approved_location_followups(request_id,registration_id,application_revision,latitude,longitude,accuracy_m,captured_at,old_location)
  VALUES(gen_random_uuid(),reg,a.revision,lat,lon,accuracy,stamp,a.record->'location') RETURNING * INTO r;
 END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'state',coalesce(r.state,'capture_required'),'reason',CASE WHEN r.state='needs_correction' THEN r.review_note END));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;

-- Root-operator invocation only. The operator must independently confirm
-- actual owner-captured premises GPS, address, and local directory/duplicate
-- checks. The reviewer must be an active independent Admin. A matching
-- existing directory claim is NOT resolved or granted by this operation.
CREATE FUNCTION teyza_registration.approved_location_review(p_request uuid,p_admin_email text,p_decision text,p_note text,p_confirm boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE a teyza_registration.applications%ROWTYPE; r teyza_registration.approved_location_followups%ROWTYPE; who uuid; loc jsonb;
BEGIN
 IF current_user<>'postgres' OR p_confirm IS DISTINCT FROM true OR p_decision IS NULL OR p_decision NOT IN ('approve','needs_correction')
  OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]' THEN RETURN false; END IF;
 SELECT u.id INTO who FROM teyza.accounts u JOIN teyza.staff_credentials c ON c.account_id=u.id
 WHERE lower(btrim(c.login_email))=lower(btrim(p_admin_email)) AND c.enabled AND u.status='active' AND u.email_verified
 AND EXISTS(SELECT 1 FROM teyza.staff_assignments f WHERE f.account_id=u.id AND f.role='admin' AND f.status='active');
 IF who IS NULL THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT * INTO r FROM teyza_registration.approved_location_followups WHERE request_id=p_request FOR UPDATE;
 IF NOT FOUND OR r.state<>'pending_review' THEN RETURN false; END IF;
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=r.registration_id FOR UPDATE;
 IF NOT FOUND OR a.owner_id=who OR a.revision<>r.application_revision OR a.record->'location' IS DISTINCT FROM r.old_location
 OR NOT teyza_registration.commerce_listing_active(a.registration_id)
 OR a.record#>>'{location,mapPublicationPending}' IS DISTINCT FROM 'true'
 OR a.record#>>'{location,source}' IS DISTINCT FROM 'address_only'
 OR a.record#>>'{business,locationPublicationConsent}' IS DISTINCT FROM 'true'
 OR a.record#>>'{claim,kind}' IS DISTINCT FROM 'new'
 OR NOT EXISTS(SELECT 1 FROM teyza_registration.approved_claims c WHERE c.registration_id=a.registration_id AND c.directory_place_id IS NULL)
 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.owner_intake o JOIN teyza_registration.public_final_submissions f USING(intake_id)
  JOIN teyza.accounts u ON u.id=who WHERE f.registration_id=a.registration_id AND lower(btrim(o.verified_email))=lower(btrim(u.email))) THEN RETURN false; END IF;
 IF p_decision='approve' THEN
  IF r.submitted_at<clock_timestamp()-interval '7 days' THEN RETURN false; END IF;
  -- Hold an obvious duplicate of an already-approved business. This is
  -- supplementary to the independent local directory search by Admin.
  IF EXISTS(SELECT 1 FROM teyza_registration.applications other WHERE other.registration_id<>a.registration_id AND other.status='approved'
    AND lower(btrim(other.record#>>'{business,name}'))=lower(btrim(a.record#>>'{business,name}'))
    AND CASE WHEN jsonb_typeof(other.record#>'{location,latitude}')='number' AND jsonb_typeof(other.record#>'{location,longitude}')='number'
    THEN teyza_registration.commerce_distance_m(r.latitude,r.longitude,(other.record#>>'{location,latitude}')::double precision,(other.record#>>'{location,longitude}')::double precision)<=100 ELSE false END)
   THEN RETURN false; END IF;
  loc:=a.record->'location'||jsonb_build_object('latitude',r.latitude,'longitude',r.longitude,'accuracyM',r.accuracy_m,
    'capturedAt',teyza_registration.final_epoch(r.captured_at),'onSiteDeclared',true,'source','gps','reviewMethod','post_approval_independent_admin',
    'geographyChecked',true,'mapPublicationPending',false,'postApprovalReviewId',r.request_id,'postApprovalReviewedAt',teyza_registration.final_epoch(clock_timestamp()));
  UPDATE teyza_registration.applications SET revision=revision+1,updated_at=clock_timestamp(),
    record=jsonb_set(jsonb_set(jsonb_set(record,'{location}',loc),'{revision}',to_jsonb(revision+1)),
    '{claim}',(record->'claim')||jsonb_build_object('directorySearchCompleted',true,'postApprovalLocationReviewed',true))
  WHERE registration_id=a.registration_id AND revision=a.revision;
  IF NOT FOUND THEN RETURN false; END IF;
 END IF;
 UPDATE teyza_registration.approved_location_followups SET state=CASE WHEN p_decision='approve' THEN 'approved' ELSE 'needs_correction' END,
 reviewer_id=who,reviewed_at=clock_timestamp(),review_note=btrim(p_note) WHERE request_id=p_request;
 RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.approved_location_owner(text,text,text,text,text,jsonb),teyza_registration.approved_location_review(uuid,text,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.approved_location_owner(text,text,text,text,text,jsonb) TO teyza_commerce_api;
COMMIT;
