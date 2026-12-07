-- Isolated, explicitly enabled transactional decision delivery. No provider calls
-- from approval transactions, no historic backfill, and no payment privileges.
ALTER TABLE teyza_registration.decision_notification_outbox
 ADD COLUMN attempt_token uuid UNIQUE,
 ADD COLUMN attempted_at timestamptz,
 ADD COLUMN provider_reference text CHECK(provider_reference IS NULL OR length(provider_reference) BETWEEN 1 AND 500),
 ADD COLUMN accepted_at timestamptz,
 ADD CONSTRAINT decision_attempt_shape CHECK(
  (status IN ('sending','accepted','needs_review'))=(attempt_token IS NOT NULL AND attempted_at IS NOT NULL)
  AND (status='accepted')=(provider_reference IS NOT NULL AND accepted_at IS NOT NULL));
CREATE ROLE teyza_registration_notifier NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 1;
GRANT CONNECT ON DATABASE teyza_staff TO teyza_registration_notifier;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_registration_notifier;
CREATE FUNCTION teyza_registration.claim_registration_decision(p_channel text,p_rollout_start timestamptz,p_attempt uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE e teyza_registration.decision_notification_outbox%ROWTYPE;
 f teyza_registration.public_final_submissions%ROWTYPE; recipient text; rec jsonb; probe jsonb; active boolean:=false; free_active boolean:=false;
BEGIN
 IF p_channel IS NULL OR p_channel NOT IN ('email','whatsapp') OR p_rollout_start IS NULL OR p_rollout_start>clock_timestamp() OR p_attempt IS NULL
 THEN RETURN jsonb_build_object('status','invalid'); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT * INTO e FROM teyza_registration.decision_notification_outbox o
 WHERE o.status='held' AND o.channel=p_channel AND o.created_at>=p_rollout_start
 ORDER BY o.created_at,o.intake_id,o.decision_revision LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN jsonb_build_object('status','empty'); END IF;
 SELECT * INTO f FROM teyza_registration.public_final_submissions WHERE intake_id=e.intake_id;
 IF NOT FOUND OR f.revision IS DISTINCT FROM e.decision_revision OR f.state IS DISTINCT FROM e.decision THEN
  UPDATE teyza_registration.decision_notification_outbox SET status='skipped'
  WHERE intake_id=e.intake_id AND decision_revision=e.decision_revision AND channel=e.channel;
  RETURN jsonb_build_object('status','skipped');
 END IF;
 IF p_channel='email' THEN
  SELECT verified_email INTO recipient FROM teyza_registration.owner_intake WHERE intake_id=e.intake_id;
 ELSE
  SELECT ph.phone INTO recipient FROM teyza_registration.pilot_whatsapp_preferences w
  JOIN teyza_registration.pilot_phone_challenges ph ON ph.id=CASE WHEN w.choice='different' THEN w.secondary_proof_id ELSE w.primary_proof_id END
  WHERE w.intake_id=e.intake_id AND w.choice IN ('same','different') AND w.service_contact_consent
   AND ph.intake_id=w.intake_id AND ph.state='verified' AND ph.verification_provider='twilio' AND ph.verified_at IS NOT NULL
   AND ph.verification_purpose=CASE WHEN w.choice='different' THEN 'whatsapp' ELSE 'primary' END;
 END IF;
 IF recipient IS NULL OR (p_channel='email' AND (length(recipient)>254 OR recipient !~ '^[^[:space:],;<>]+@[^[:space:],;<>]+[.][^[:space:],;<>]+$'))
 OR (p_channel='whatsapp' AND recipient !~ '^[+]27[1-9][0-9]{8}$') THEN
  UPDATE teyza_registration.decision_notification_outbox SET status='skipped'
  WHERE intake_id=e.intake_id AND decision_revision=e.decision_revision AND channel=e.channel;
  RETURN jsonb_build_object('status','skipped');
 END IF;
 IF f.state='approved' THEN
  SELECT record INTO rec FROM teyza_registration.applications WHERE registration_id=f.registration_id AND status='approved';
  IF NOT FOUND THEN RETURN jsonb_build_object('status','blocked'); END IF;
  SELECT EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements x WHERE x.registration_id=f.registration_id AND x.revoked_at IS NULL AND x.starts_at<=clock_timestamp() AND x.ends_at>clock_timestamp()),
         EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements x WHERE x.registration_id=f.registration_id AND x.source='voucher' AND x.revoked_at IS NULL AND x.starts_at<=clock_timestamp() AND x.ends_at>clock_timestamp())
  INTO active,free_active;
  IF active AND coalesce(rec#>>'{location,mapPublicationPending}','false')<>'true'
   AND rec#>>'{business,locationPublicationConsent}'='true'
   AND jsonb_typeof(rec#>'{location,latitude}')='number' AND jsonb_typeof(rec#>'{location,longitude}')='number'
   AND rec#>>'{business,category}' IN ('spaza','retail','wholesale') THEN
   probe:=jsonb_build_object('id',f.registration_id,'lat',rec#>'{location,latitude}','lon',rec#>'{location,longitude}',
    'category',CASE rec#>>'{business,category}' WHEN 'retail' THEN 'variety' ELSE rec#>>'{business,category}' END);
  END IF;
 END IF;
 UPDATE teyza_registration.decision_notification_outbox SET status='sending',attempt_token=p_attempt,attempted_at=clock_timestamp()
 WHERE intake_id=e.intake_id AND decision_revision=e.decision_revision AND channel=e.channel;
 RETURN jsonb_build_object('status','claimed','attempt',p_attempt,'channel',e.channel,'decision',e.decision,
 'recipient',recipient,'businessName',coalesce(rec#>>'{business,name}',e.payload->>'businessName','Your business'),
 'reason',e.reason,'active',active,'freeActive',free_active,'probe',probe);
END $fn$;
CREATE FUNCTION teyza_registration.settle_registration_decision(p_attempt uuid,p_status text,p_reference text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF p_attempt IS NULL OR p_status IS NULL OR p_status NOT IN ('accepted','needs_review') OR
 (p_status='accepted' AND (p_reference IS NULL OR length(p_reference) NOT BETWEEN 1 AND 500 OR p_reference ~ '[[:cntrl:]]')) OR
 (p_status='needs_review' AND p_reference IS NOT NULL) THEN RETURN false; END IF;
 UPDATE teyza_registration.decision_notification_outbox SET status=p_status,provider_reference=p_reference,
 accepted_at=CASE WHEN p_status='accepted' THEN clock_timestamp() END
 WHERE attempt_token=p_attempt AND status='sending';
 RETURN FOUND;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.claim_registration_decision(text,timestamptz,uuid),teyza_registration.settle_registration_decision(uuid,text,text) FROM PUBLIC,teyza_public_evidence,teyza_real_review,teyza_staff_app;
GRANT EXECUTE ON FUNCTION teyza_registration.claim_registration_decision(text,timestamptz,uuid),teyza_registration.settle_registration_decision(uuid,text,text) TO teyza_registration_notifier;
