-- Controlled first-introduction test using the existing live mailbox queue.
-- Do not broaden the singleton pilot policy, grant marketing consent, or reset history.
BEGIN;
CREATE FUNCTION teyza.introduction_pilot_state(p_token bytea,p_place text,p_recipient text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; p teyza.nbc_prospects%ROWTYPE; j record; logged record; prior jsonb;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$'
 OR p_recipient IS NULL OR p_recipient<>lower(btrim(p_recipient)) OR length(p_recipient)>254
 OR p_recipient !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][a-z]{2,63}$'
 THEN RETURN jsonb_build_object('state','unavailable'); END IF;
 SELECT * INTO p FROM teyza.nbc_prospects WHERE place_id=p_place;
 IF FOUND AND u.actor_role='nbc' AND (p.consultant<>u.actor OR p.province IS DISTINCT FROM u.province)
 THEN RETURN jsonb_build_object('state','unavailable'); END IF;
 SELECT m.place_id,m.recipient,m.status,m.provider_id,
 EXISTS(SELECT 1 FROM teyza.voucher_campaign_attempt a WHERE a.job_id=m.id) AS campaign
 INTO j FROM teyza.mail_v6_jobs m WHERE m.place_id=p_place OR lower(m.recipient)=p_recipient
 ORDER BY (m.place_id=p_place AND m.recipient=p_recipient) DESC LIMIT 1;
 IF FOUND THEN
   IF j.place_id<>p_place OR j.recipient<>p_recipient THEN RETURN jsonb_build_object('state','locked'); END IF;
   IF j.status='accepted' AND NOT j.campaign THEN
     RETURN jsonb_build_object('state',CASE WHEN j.provider_id ~ '^[0-9]{1,30}$' THEN 'confirmed_sent' ELSE 'unconfirmed' END);
   END IF;
   RETURN jsonb_build_object('state',CASE WHEN j.status IN ('queued','attempting','accepted','unconfirmed','blocked') THEN j.status ELSE 'locked' END);
 END IF;
 SELECT c.place_id,c.recipient INTO logged FROM teyza.mailbox_correspondence_sent c
 WHERE c.place_id=p_place OR c.recipient=p_recipient
 ORDER BY (c.place_id=p_place AND c.recipient=p_recipient) DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('state',CASE WHEN logged.place_id=p_place AND logged.recipient=p_recipient THEN 'manual_review' ELSE 'locked' END); END IF;
 prior:=teyza.voucher_campaign_state(p_token,p_place,p_recipient);
 IF prior->>'state' NOT IN ('ready','permission_required') THEN RETURN prior-'canRecordPermission'; END IF;
 IF u.actor_role<>'admin' THEN RETURN jsonb_build_object('state','pilot_admin'); END IF;
 IF NOT EXISTS(SELECT 1 FROM teyza.mail_v6_policy WHERE singleton AND enabled AND recipient=p_recipient)
 THEN RETURN jsonb_build_object('state','pilot_only'); END IF;
 IF p.place_id IS NOT NULL AND p.consultant<>u.actor THEN RETURN jsonb_build_object('state','assignment_required'); END IF;
 IF EXISTS(SELECT 1 FROM teyza.nbc_operations_events e WHERE e.place_id=p_place AND e.action='email_consent')
 AND NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events e WHERE e.place_id=p_place AND e.action='email_consent' AND e.actor=u.actor)
 THEN RETURN jsonb_build_object('state','assignment_required'); END IF;
 RETURN jsonb_build_object('state','ready');
END $$;

-- The explicit attestation means permission for this single internal test,
-- not permission to send promotions. It is only valid at the approved pilot address.
CREATE FUNCTION teyza.introduction_pilot_queue(p_token bytea,p_place text,p_recipient text,p_entry jsonb,p_subject text,p_body text,p_test_authorized boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; result jsonb; ref text:='Internal test only: staff confirmed mailbox owner authorized this exact test email.';
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR u.actor_role<>'admin' OR p_test_authorized IS DISTINCT FROM true
 OR p_entry->>'placeId' IS DISTINCT FROM p_place OR coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$'
 OR p_recipient IS NULL OR p_recipient<>lower(btrim(p_recipient)) OR length(p_recipient)>254
 OR p_recipient !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][a-z]{2,63}$'
 OR p_subject IS NULL OR length(btrim(p_subject)) NOT BETWEEN 1 AND 240 OR p_subject ~ '[[:cntrl:]]'
 OR p_body IS NULL OR length(btrim(p_body)) NOT BETWEEN 1 AND 3000
 THEN RETURN jsonb_build_object('status',403,'error','Authorized internal test and exact approved recipient required.'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_place,517));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_recipient,518));
 IF teyza.introduction_pilot_state(p_token,p_place,p_recipient)->>'state' IS DISTINCT FROM 'ready'
 THEN RETURN jsonb_build_object('status',409,'error','Pilot address unavailable or a prior email exists.'); END IF;
 -- Serialize against policy changes. No policy is written by this function.
 PERFORM 1 FROM teyza.mail_v6_policy WHERE singleton AND enabled AND recipient=p_recipient FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403,'error','Pilot is not enabled for this address.'); END IF;
 BEGIN
  -- Record only the genuine authorization of the actual internal test. This
  -- existing CRM operation creates a prospect if needed. No Campaigns permission
  -- is created and the legacy worker's exact-address pilot gate remains intact.
  IF NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events e WHERE e.place_id=p_place AND e.action='email_consent' AND e.actor=u.actor) THEN
   result:=teyza.nbc_ops_v5(p_token,'event',p_place,jsonb_build_object('entry',p_entry,'action','email_consent','evidence',ref,'attested',true));
   IF result->>'status' IS DISTINCT FROM '200' THEN RAISE EXCEPTION USING ERRCODE='PZ001',MESSAGE='CRM save failed'; END IF;
  END IF;
  result:=teyza.mail_v6_staff(p_token,'queue',jsonb_build_object('placeId',p_place,'recipient',p_recipient,'subject',p_subject,'body',p_body,'evidence',ref,'attested',true,'artwork',false));
  IF result->>'status' IS DISTINCT FROM '200' OR result->'result'->>'status' IS DISTINCT FROM 'queued'
  THEN RAISE EXCEPTION USING ERRCODE='PZ001',MESSAGE='Existing queue rejected test'; END IF;
 EXCEPTION WHEN SQLSTATE 'PZ001' THEN
  -- Roll back any new CRM event/prospect if the queue did not accept the test.
  RETURN coalesce(result,jsonb_build_object('status',503,'error','Queue unavailable.'));
 END;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION teyza.introduction_pilot_state(bytea,text,text),teyza.introduction_pilot_queue(bytea,text,text,jsonb,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.introduction_pilot_state(bytea,text,text),teyza.introduction_pilot_queue(bytea,text,text,jsonb,text,text,boolean) TO teyza_staff_app;
COMMIT;
