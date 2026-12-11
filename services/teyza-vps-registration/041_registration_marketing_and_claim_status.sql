BEGIN;
-- Store the actual choice and version independently from membership or payments.
CREATE TABLE teyza_registration.registration_marketing_consent (
 intake_id uuid NOT NULL REFERENCES teyza_registration.public_final_submissions(intake_id) ON DELETE RESTRICT,
 submission_revision integer NOT NULL CHECK(submission_revision>0),
 verified_email text NOT NULL CHECK(length(verified_email) BETWEEN 3 AND 254),
 marketing_consent_status text NOT NULL CHECK(marketing_consent_status IN ('granted','not_granted')),
 notice_version text NOT NULL CHECK(notice_version='teyza-email-marketing-v1-20261211'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(intake_id,submission_revision)
);
REVOKE ALL ON teyza_registration.registration_marketing_consent FROM PUBLIC,teyza_public_evidence,teyza_staff_app,teyza_mail_live;
CREATE FUNCTION teyza_registration.public_final_submit_marketing(p_uid text,p_provider text,p_subject text,p_email text,p_review integer,p_services jsonb,p_terms text,p_confirm boolean,p_marketing boolean,p_notice text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE result jsonb; who uuid; f teyza_registration.public_final_submissions%ROWTYPE; chosen text; actual text;
BEGIN
 IF p_marketing IS NULL OR p_notice IS DISTINCT FROM 'teyza-email-marketing-v1-20261211' THEN RETURN jsonb_build_object('status',400);END IF;
 result:=teyza_registration.public_final_submit(p_uid,p_provider,p_subject,p_email,p_review,p_services,p_terms,p_confirm);
 IF result->>'status' IS DISTINCT FROM '200' THEN RETURN result;END IF;
 who:=teyza_registration.public_contact_owner(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL THEN RAISE EXCEPTION 'Owner context changed' USING ERRCODE='42501';END IF;
 SELECT * INTO f FROM teyza_registration.public_final_submissions WHERE intake_id=who FOR UPDATE;
 IF NOT FOUND OR f.state<>'pending_review' OR f.review_revision<>p_review THEN RAISE EXCEPTION 'Submission context changed' USING ERRCODE='42501';END IF;
 chosen:=CASE WHEN p_marketing THEN 'granted' ELSE 'not_granted' END;
 INSERT INTO teyza_registration.registration_marketing_consent(intake_id,submission_revision,verified_email,marketing_consent_status,notice_version)
 VALUES(who,f.revision,lower(btrim(p_email)),chosen,p_notice)
 ON CONFLICT(intake_id,submission_revision) DO NOTHING;
 SELECT marketing_consent_status INTO actual FROM teyza_registration.registration_marketing_consent
 WHERE intake_id=who AND submission_revision=f.revision AND verified_email=lower(btrim(p_email));
 IF actual IS NULL THEN RAISE EXCEPTION 'Consent identity changed' USING ERRCODE='42501';END IF;
 RETURN jsonb_set(result,'{result,marketingConsentStatus}',to_jsonb(actual),true);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_final_submit_marketing(text,text,text,text,integer,jsonb,text,boolean,boolean,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_final_submit_marketing(text,text,text,text,integer,jsonb,text,boolean,boolean,text) TO teyza_public_evidence;
-- No fuzzy match, guessed contact, URL parameter, or unsubmitted draft is a link.
CREATE FUNCTION teyza_registration.acquisition_registration_state(p_place text)
RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
 SELECT CASE
 WHEN EXISTS(SELECT 1 FROM teyza_registration.approved_claims c JOIN teyza_registration.applications a USING(registration_id)
  WHERE c.directory_place_id=p_place AND a.status='approved') THEN 'onboarded'
 WHEN EXISTS(SELECT 1 FROM teyza_registration.public_final_submissions f
  JOIN teyza_registration.real_review_requests r USING(intake_id)
  JOIN teyza_registration.real_location_requests l USING(intake_id)
  WHERE f.state IN ('pending_review','needs_correction') AND r.snapshot_hash=f.snapshot_hash AND r.revision=f.review_revision
  AND l.claim_kind='existing' AND l.place_id=p_place) THEN 'registered'
 ELSE 'unregistered' END
$fn$;
REVOKE ALL ON FUNCTION teyza_registration.acquisition_registration_state(text) FROM PUBLIC;
COMMIT;
