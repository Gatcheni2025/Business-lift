CREATE OR REPLACE FUNCTION teyza.introduction_pilot_state(p_token bytea,p_place text,p_recipient text)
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
 SELECT m.place_id,m.recipient,m.status,m.provider_id,m.internet_id,
 EXISTS(SELECT 1 FROM teyza.voucher_campaign_attempt a WHERE a.job_id=m.id) AS campaign
 INTO j FROM teyza.mail_v6_jobs m WHERE m.place_id=p_place OR lower(m.recipient)=p_recipient
 ORDER BY (m.place_id=p_place AND m.recipient=p_recipient) DESC LIMIT 1;
 IF FOUND THEN
   IF j.place_id<>p_place OR j.recipient<>p_recipient THEN RETURN jsonb_build_object('state','locked'); END IF;
   IF j.status='accepted' AND NOT j.campaign THEN
     RETURN jsonb_build_object('state',CASE WHEN j.provider_id ~ '^[0-9]{1,30} ELSE 'unconfirmed' END);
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
END $$; OR (j.provider_id=j.internet_id AND length(j.provider_id) BETWEEN 3 AND 502 AND j.provider_id ~ '^<[^<>[:space:][:cntrl:]]+> ELSE 'unconfirmed' END);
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
END $$; AND position('@' in j.provider_id)>0) THEN 'confirmed_sent' ELSE 'unconfirmed' END);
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