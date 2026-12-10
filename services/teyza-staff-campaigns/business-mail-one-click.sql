-- One-click listing offers use the existing, explicitly verified exact-address permission.
-- No directory-derived consent, no new permission, and no fabricated request record.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE teyza.business_mail_offer_authorization (
 job_id uuid PRIMARY KEY REFERENCES teyza.mail_v6_jobs(id),
 place_id text NOT NULL REFERENCES teyza.nbc_prospects(place_id),
 recipient text NOT NULL CHECK(recipient=lower(btrim(recipient)) AND length(recipient)<=254),
 actor uuid NOT NULL REFERENCES teyza.accounts(id),
 evidence_ref text NOT NULL CHECK(length(btrim(evidence_ref)) BETWEEN 3 AND 160 AND evidence_ref !~ '[[:cntrl:]]'),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
REVOKE ALL ON teyza.business_mail_offer_authorization FROM PUBLIC,teyza_staff_app,teyza_mail_live;
CREATE FUNCTION teyza.business_mail_offer_queue(p_token bytea,p_place text,p_recipient text,p_entry jsonb,p_subject text,p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; p teyza.nbc_prospects%ROWTYPE; j uuid; ref text;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR p_entry->>'placeId' IS DISTINCT FROM p_place
 OR coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$' OR p_recipient IS NULL
 OR p_recipient<>lower(btrim(p_recipient)) OR length(p_recipient)>254
 OR p_recipient !~ '^[a-z0-9.!#$%&''*+/=?^_~{}|-]+@[a-z0-9.-]+[.][a-z]{2,63}$'
 OR p_subject IS NULL OR length(btrim(p_subject)) NOT BETWEEN 1 AND 240 OR p_subject ~ '[[:cntrl:]]'
 OR p_body IS NULL OR length(btrim(p_body)) NOT BETWEEN 1 AND 3000
 OR p_entry->>'name' IS NULL OR length(p_entry->>'name') NOT BETWEEN 1 AND 300
 OR p_entry->>'area' IS NULL OR length(p_entry->>'area') NOT BETWEEN 1 AND 200
 OR p_entry->>'province' IS NULL OR p_entry->>'province' NOT IN ('KwaZulu-Natal','Eastern Cape','Western Cape','Gauteng','Limpopo','Mpumalanga','North West','Northern Cape','Free State')
 OR (u.actor_role='nbc' AND p_entry->>'province' IS DISTINCT FROM u.province)
 THEN RETURN jsonb_build_object('status',403,'error','An authorized business contact and verified listing-offer permission are required.'); END IF;
 -- The exact recipient and place are resolved by the gateway; staff cannot
 -- send arbitrary client-supplied message bodies or add extra recipients.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_place,517));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_recipient,518));
 IF teyza.business_mail_state(p_token,p_place,p_recipient)->>'state' IS DISTINCT FROM 'ready'
 THEN RETURN jsonb_build_object('status',409,'error','Email blocked, already reserved, or requires reconciliation.'); END IF;
 IF teyza.voucher_campaign_state(p_token,p_place,p_recipient)->>'state' IS DISTINCT FROM 'ready'
 THEN RETURN jsonb_build_object('status',403,'error','Verified permission for this exact email address is required.'); END IF;
 SELECT evidence_ref INTO ref FROM teyza.voucher_campaign_permission WHERE place_id=p_place AND recipient=p_recipient AND revoked_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403,'error','Verified email permission is no longer available.'); END IF;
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
 btrim(p_body)||E'\n\nTo stop receiving Teyza marketing emails, please reply STOP.',ref,false);
 INSERT INTO teyza.business_mail_offer_authorization(job_id,place_id,recipient,actor,evidence_ref)
 VALUES(j,p_place,p_recipient,u.actor,ref);
 -- This audit references existing verified permission; never creates consent.
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',j,'status','queued'));
EXCEPTION WHEN unique_violation THEN
 RETURN jsonb_build_object('status',409,'error','Email already reserved; do not resend.');
END $$;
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
  (m.artwork=false AND EXISTS(SELECT 1 FROM teyza.business_mail_control WHERE singleton AND enabled) AND (EXISTS(SELECT 1 FROM teyza.business_mail_request g
    WHERE g.job_id=m.id AND g.place_id=m.place_id AND g.recipient=m.recipient AND g.actor=m.actor AND g.request_ref=m.consent_ref)
   OR EXISTS(SELECT 1 FROM teyza.business_mail_offer_authorization g JOIN teyza.voucher_campaign_permission v
      ON v.place_id=g.place_id AND v.recipient=g.recipient AND v.evidence_ref=g.evidence_ref AND v.revoked_at IS NULL
    WHERE g.job_id=m.id AND g.place_id=m.place_id AND g.recipient=m.recipient AND g.actor=m.actor AND g.evidence_ref=m.consent_ref)))
  OR
  (EXISTS(SELECT 1 FROM teyza.mail_v6_policy q WHERE q.singleton AND q.enabled AND q.recipient=m.recipient)
   AND EXISTS(SELECT 1 FROM teyza.nbc_operations_events e WHERE e.place_id=m.place_id AND e.action='email_consent' AND e.actor=m.actor))
 ));
$$;
REVOKE ALL ON FUNCTION teyza.business_mail_offer_queue(bytea,text,text,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.business_mail_offer_queue(bytea,text,text,jsonb,text,text) TO teyza_staff_app;
REVOKE ALL ON FUNCTION teyza.mail_v6_allowed(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.mail_v6_allowed(uuid) TO teyza_mail_live;
COMMIT;
