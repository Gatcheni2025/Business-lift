-- One-time owner confirmation for approved address-only listings.
-- Keep the original approved address, identity, evidence, claim and billing unchanged.
BEGIN;
SET LOCAL lock_timeout='8s';
SET LOCAL statement_timeout='30s';
ALTER TABLE teyza_registration.approved_location_followups
 DROP CONSTRAINT approved_location_followups_state_check,
 DROP CONSTRAINT approved_location_followups_check,
 ADD CONSTRAINT approved_location_followups_state_check CHECK(state IN ('pending_review','approved','needs_correction','superseded')),
 ADD CONSTRAINT approved_location_followups_check CHECK((state IN ('pending_review','superseded'))=(reviewer_id IS NULL AND reviewed_at IS NULL AND review_note IS NULL));
CREATE TABLE teyza_registration.owner_shop_pin_confirmations(
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 confirmation_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL,
 prior_revision integer NOT NULL,
 prior_location jsonb NOT NULL,
 latitude double precision NOT NULL CHECK(latitude BETWEEN -35 AND -22),
 longitude double precision NOT NULL CHECK(longitude BETWEEN 16 AND 34),
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE teyza_registration.owner_shop_pin_confirmations FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_real_review,teyza_staff_app,teyza_commerce_moderator;
CREATE FUNCTION teyza_registration.owner_confirm_shop_pin(p_uid text,p_provider text,p_subject text,p_email text,p_reg text,p_pin jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE a teyza_registration.applications%ROWTYPE; reg text; lat double precision; lon double precision; loc jsonb; receipt uuid;
BEGIN
 reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF reg IS NULL OR reg IS DISTINCT FROM p_reg THEN RETURN jsonb_build_object('status',403); END IF;
 IF jsonb_typeof(p_pin) IS DISTINCT FROM 'object' OR NOT(p_pin ?& ARRAY['method','latitude','longitude','publicationConsent','addressConfirmed'])
 OR (SELECT count(*) FROM jsonb_object_keys(p_pin))<>5 OR p_pin->>'method' IS DISTINCT FROM 'owner_pin'
 OR p_pin->'publicationConsent' IS DISTINCT FROM 'true'::jsonb OR p_pin->'addressConfirmed' IS DISTINCT FROM 'true'::jsonb
 OR jsonb_typeof(p_pin->'latitude') IS DISTINCT FROM 'number' OR jsonb_typeof(p_pin->'longitude') IS DISTINCT FROM 'number'
 THEN RETURN jsonb_build_object('status',400); END IF;
 IF (p_pin->>'latitude')::numeric NOT BETWEEN -35 AND -22 OR (p_pin->>'longitude')::numeric NOT BETWEEN 16 AND 34
 THEN RETURN jsonb_build_object('status',400); END IF;
 lat:=(p_pin->>'latitude')::double precision; lon:=(p_pin->>'longitude')::double precision;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=reg FOR UPDATE;
 IF NOT FOUND OR a.status<>'approved' OR NOT teyza_registration.commerce_listing_active(reg)
 OR teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email) IS DISTINCT FROM reg
 THEN RETURN jsonb_build_object('status',403); END IF;
 IF a.record#>>'{location,mapPublicationPending}' IS DISTINCT FROM 'true' THEN
  IF EXISTS(SELECT 1 FROM teyza_registration.owner_shop_pin_confirmations c WHERE c.registration_id=reg AND c.owner_id=a.owner_id AND c.latitude=lat AND c.longitude=lon)
  THEN RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'state','not_required')); END IF;
  RETURN jsonb_build_object('status',409);
 END IF;
 IF a.record#>>'{location,source}' IS DISTINCT FROM 'address_only'
 OR a.record#>>'{business,locationPublicationConsent}' IS DISTINCT FROM 'true'
 OR length(btrim(coalesce(a.record#>>'{location,address}','')))=0
 OR a.record#>>'{claim,kind}' IS DISTINCT FROM 'new'
 OR NOT EXISTS(SELECT 1 FROM teyza_registration.approved_claims c WHERE c.registration_id=reg AND c.directory_place_id IS NULL)
 THEN RETURN jsonb_build_object('status',409); END IF;
 -- No area lookup or device GPS match. Do not take over any directory claim.
 IF EXISTS(SELECT 1 FROM teyza_registration.applications other WHERE other.registration_id<>reg AND other.status='approved'
  AND lower(btrim(other.record#>>'{business,name}'))=lower(btrim(a.record#>>'{business,name}'))
  AND CASE WHEN jsonb_typeof(other.record#>'{location,latitude}')='number' AND jsonb_typeof(other.record#>'{location,longitude}')='number'
   THEN teyza_registration.commerce_distance_m(lat,lon,(other.record#>>'{location,latitude}')::double precision,(other.record#>>'{location,longitude}')::double precision)<=100 ELSE false END)
 THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.owner_shop_pin_confirmations(registration_id,owner_id,prior_revision,prior_location,latitude,longitude)
 VALUES(reg,a.owner_id,a.revision,a.record->'location',lat,lon) RETURNING confirmation_id INTO receipt;
 loc:=((a.record->'location')-ARRAY['accuracyM','capturedAt','onSiteDeclared','reviewMethod','postApprovalReviewId','postApprovalReviewedAt'])||
  jsonb_build_object('latitude',lat,'longitude',lon,'source','owner_pin','geographyChecked',false,'mapPublicationPending',false,
    'ownerConfirmedPin',true,'ownerPinConfirmationId',receipt,'ownerPinConfirmedAt',teyza_registration.final_epoch(clock_timestamp()));
 UPDATE teyza_registration.applications SET revision=revision+1,updated_at=clock_timestamp(),
  record=jsonb_set(jsonb_set(record,'{location}',loc),'{revision}',to_jsonb(revision+1))
 WHERE registration_id=reg AND revision=a.revision;
 IF NOT FOUND THEN RAISE EXCEPTION 'Concurrent approved location change'; END IF;
 -- Keep pending GPS evidence, but explicitly supersede it without inventing an Admin decision.
 UPDATE teyza_registration.approved_location_followups SET state='superseded' WHERE registration_id=reg AND state='pending_review';
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'state','not_required'));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.owner_confirm_shop_pin(text,text,text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.owner_confirm_shop_pin(text,text,text,text,text,jsonb) TO teyza_commerce_api;
COMMIT;
