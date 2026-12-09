-- Individual, recipient-requested ordinary correspondence only.
-- Never infer permission from a directory listing or send unsolicited promotion.
-- Reuse the existing durable job queue, worker, sent history, and replies.
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE teyza.mail_v6_jobs IN SHARE ROW EXCLUSIVE MODE;
DO $guard$ BEGIN
 IF EXISTS(SELECT 1 FROM teyza.mail_v6_jobs WHERE status IN ('queued','attempting')) THEN
  RAISE EXCEPTION 'Existing queued or attempting email must be reconciled before migration';
 END IF;
END $guard$;
CREATE TABLE teyza.business_mail_control(singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL);
INSERT INTO teyza.business_mail_control VALUES(true,false);
REVOKE ALL ON teyza.business_mail_control FROM PUBLIC,teyza_staff_app,teyza_mail_live;
CREATE TABLE teyza.business_mail_request (
 job_id uuid PRIMARY KEY REFERENCES teyza.mail_v6_jobs(id),
 place_id text NOT NULL REFERENCES teyza.nbc_prospects(place_id),
 recipient text NOT NULL CHECK(recipient=lower(btrim(recipient)) AND length(recipient)<=254),
 actor uuid NOT NULL REFERENCES teyza.accounts(id),
 request_ref text NOT NULL CHECK(length(btrim(request_ref)) BETWEEN 8 AND 160 AND request_ref !~ '[[:cntrl:]]'),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
REVOKE ALL ON teyza.business_mail_request FROM PUBLIC,teyza_staff_app,teyza_mail_live;

CREATE FUNCTION teyza.business_mail_state(p_token bytea,p_place text,p_recipient text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE prior jsonb; u record; p teyza.nbc_prospects%ROWTYPE;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$' OR p_recipient IS NULL
 OR p_recipient<>lower(btrim(p_recipient)) OR length(p_recipient)>254
 OR p_recipient !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][a-z]{2,63}$'
 THEN RETURN jsonb_build_object('state','unavailable'); END IF;
 -- Preserve all existing reservations, manual records, and suppression.
 prior:=teyza.introduction_pilot_state(p_token,p_place,p_recipient);
 IF prior->>'state' NOT IN ('ready','pilot_only','pilot_admin','assignment_required') THEN RETURN prior; END IF;
 IF NOT EXISTS(SELECT 1 FROM teyza.business_mail_control WHERE singleton AND enabled) THEN RETURN jsonb_build_object('state','unavailable'); END IF;
 SELECT * INTO p FROM teyza.nbc_prospects WHERE place_id=p_place;
 IF FOUND AND (p.consultant IS DISTINCT FROM u.actor OR (u.actor_role='nbc' AND p.province IS DISTINCT FROM u.province))
 THEN RETURN jsonb_build_object('state','assignment_required'); END IF;
 RETURN jsonb_build_object('state','ready');
END $$;

CREATE FUNCTION teyza.business_mail_queue(p_token bytea,p_place text,p_recipient text,p_entry jsonb,p_subject text,p_body text,p_request text,p_attested boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; p teyza.nbc_prospects%ROWTYPE; j uuid; ref text;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 ref:=btrim(p_request);
 IF NOT FOUND OR p_attested IS DISTINCT FROM true OR p_entry->>'placeId' IS DISTINCT FROM p_place
 OR coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$' OR p_recipient IS NULL
 OR p_recipient<>lower(btrim(p_recipient)) OR length(p_recipient)>254
 OR p_recipient !~ '^[a-z0-9.!#$%&''*+/=?^_~{}|-]+@[a-z0-9.-]+[.][a-z]{2,63}$'
 OR ref IS NULL OR length(ref) NOT BETWEEN 8 AND 160 OR ref ~ '[[:cntrl:]]'
 OR p_subject IS NULL OR length(btrim(p_subject)) NOT BETWEEN 1 AND 240 OR p_subject ~ '[[:cntrl:]]'
 OR p_body IS NULL OR length(btrim(p_body)) NOT BETWEEN 1 AND 3000
 OR p_entry->>'name' IS NULL OR length(p_entry->>'name') NOT BETWEEN 1 AND 300
 OR p_entry->>'area' IS NULL OR length(p_entry->>'area') NOT BETWEEN 1 AND 200
 OR p_entry->>'province' IS NULL OR p_entry->>'province' NOT IN ('KwaZulu-Natal','Eastern Cape','Western Cape','Gauteng','Limpopo','Mpumalanga','North West','Northern Cape','Free State')
 OR (u.actor_role='nbc' AND p_entry->>'province' IS DISTINCT FROM u.province)
 THEN RETURN jsonb_build_object('status',403,'error','An actual individual request for this email and the authorized business contact are required.'); END IF;
 -- The exact recipient and place are resolved by the gateway; staff cannot
 -- send arbitrary client-supplied message bodies or add extra recipients.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_place,517));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_recipient,518));
 IF teyza.business_mail_state(p_token,p_place,p_recipient)->>'state' IS DISTINCT FROM 'ready'
 THEN RETURN jsonb_build_object('status',409,'error','Email blocked, already reserved, or requires reconciliation.'); END IF;
 SELECT * INTO p FROM teyza.nbc_prospects WHERE place_id=p_place FOR UPDATE;
 IF NOT FOUND THEN
  INSERT INTO teyza.nbc_prospects(place_id,name,area,province,consultant,location_basis)
  VALUES(p_place,p_entry->>'name',p_entry->>'area',p_entry->>'province',u.actor,'snapshot_approximate');
 ELSIF p.consultant IS DISTINCT FROM u.actor OR p.province IS DISTINCT FROM p_entry->>'province' THEN
  RETURN jsonb_build_object('status',403,'error','Business is assigned to another consultant.');
 END IF;
 j:=gen_random_uuid();
 INSERT INTO teyza.mail_v6_jobs(id,place_id,actor,province,session_hash,recipient,subject,body,consent_ref,artwork)
 VALUES(j,p_place,u.actor,p_entry->>'province',p_token,p_recipient,btrim(p_subject)||' [Teyza '||j::text||']',
 btrim(p_body)||E'\n\nIf you do not wish to receive further correspondence about this request, please reply STOP.',ref,false);
 INSERT INTO teyza.business_mail_request(job_id,place_id,recipient,actor,request_ref)
 VALUES(j,p_place,p_recipient,u.actor,ref);
 -- This is a request-specific audit, not marketing consent.
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',j,'status','queued'));
EXCEPTION WHEN unique_violation THEN
 RETURN jsonb_build_object('status',409,'error','Email already reserved; do not resend.');
END $$;

-- Extend the existing worker eligibility check only for an exact audited
-- request-specific job; retain the original pilot branch and role grants.
CREATE OR REPLACE FUNCTION teyza.mail_v6_allowed(p_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
 SELECT EXISTS(SELECT 1 FROM teyza.mail_v6_jobs m
 JOIN teyza.nbc_prospects p ON p.place_id=m.place_id
 JOIN teyza.staff_sessions s ON s.token_hash=m.session_hash AND s.account_id=m.actor
 JOIN teyza.staff_assignments f ON f.account_id=m.actor
 JOIN teyza.staff_credentials c ON c.account_id=m.actor
 JOIN teyza.accounts a ON a.id=m.actor
 WHERE m.id=p_id AND m.status IN ('queued','attempting')
 AND p.consultant=m.actor AND p.province=m.province AND f.status='active' AND f.role IN ('admin','nbc')
 AND (f.role='admin' OR f.province=m.province) AND s.role=f.role AND s.province IS NOT DISTINCT FROM f.province
 AND s.absolute_expires_at>statement_timestamp() AND s.last_activity_at>statement_timestamp()-interval '5 minutes'
 AND c.enabled AND a.status='active' AND a.email_verified AND lower(btrim(a.email))=c.login_email
 AND NOT EXISTS(SELECT 1 FROM teyza.mail_v6_suppression z WHERE z.recipient=m.recipient)
 AND NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events e WHERE e.place_id=m.place_id AND e.action IN ('opt_out','email_sent'))
 AND NOT EXISTS(SELECT 1 FROM teyza.mailbox_correspondence_sent z WHERE z.place_id=m.place_id OR z.recipient=m.recipient)
 AND NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_permission v WHERE v.place_id=m.place_id AND v.recipient=m.recipient AND v.revoked_at IS NOT NULL)
 AND (
  (m.artwork=false AND EXISTS(SELECT 1 FROM teyza.business_mail_control WHERE singleton AND enabled) AND EXISTS(SELECT 1 FROM teyza.business_mail_request g
    WHERE g.job_id=m.id AND g.place_id=m.place_id AND g.recipient=m.recipient AND g.actor=m.actor AND g.request_ref=m.consent_ref))
  OR
  (EXISTS(SELECT 1 FROM teyza.mail_v6_policy q WHERE q.singleton AND q.enabled AND q.recipient=m.recipient)
   AND EXISTS(SELECT 1 FROM teyza.nbc_operations_events e WHERE e.place_id=m.place_id AND e.action='email_consent' AND e.actor=m.actor))
 ));
$$;
REVOKE ALL ON FUNCTION teyza.business_mail_state(bytea,text,text),teyza.business_mail_queue(bytea,text,text,jsonb,text,text,text,boolean),teyza.mail_v6_allowed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.business_mail_state(bytea,text,text),teyza.business_mail_queue(bytea,text,text,jsonb,text,text,text,boolean) TO teyza_staff_app;
GRANT EXECUTE ON FUNCTION teyza.mail_v6_allowed(uuid) TO teyza_mail_live;
-- The internal transport test is finished. Do not leave its pilot open.
UPDATE teyza.mail_v6_policy SET enabled=false WHERE singleton;
COMMIT;
