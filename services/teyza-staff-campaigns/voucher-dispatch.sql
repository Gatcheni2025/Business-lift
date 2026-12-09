-- Individual, staff-reviewed Campaigns submissions use their own dispatch path.
-- A job starts in attempting so the historical Zoho Mail worker never claims it.
BEGIN;
CREATE TABLE teyza.voucher_campaign_attempt (
  job_id uuid PRIMARY KEY REFERENCES teyza.mail_v6_jobs(id),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
REVOKE ALL ON teyza.voucher_campaign_attempt FROM PUBLIC,teyza_staff_app,teyza_mail_live;

CREATE FUNCTION teyza.voucher_campaign_eligible(p_token bytea,p_place text,p_recipient text)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path=pg_catalog,teyza AS $$
 SELECT coalesce((teyza.email_v72_open(p_token,p_place)->>'status')='200',false)
 AND EXISTS (
  SELECT 1 FROM teyza.staff_sessions s JOIN teyza.nbc_prospects p ON p.consultant=s.account_id
  WHERE s.token_hash=p_token AND p.place_id=p_place AND (s.role='admin' OR (s.role='nbc' AND s.province=p.province))
    AND EXISTS(SELECT 1 FROM teyza.nbc_operations_events e WHERE e.place_id=p_place AND e.actor=s.account_id AND e.action='email_consent')
    AND NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events e WHERE e.place_id=p_place AND e.action IN ('opt_out','email_sent'))
    AND NOT EXISTS(SELECT 1 FROM teyza.mail_v6_suppression z WHERE z.recipient=p_recipient)
 )
$$;
REVOKE ALL ON FUNCTION teyza.voucher_campaign_eligible(bytea,text,text) FROM PUBLIC;

CREATE FUNCTION teyza.voucher_campaign_reserve(p_token bytea,p_place text,p_recipient text,p_subject text,p_body text,p_evidence text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE jid uuid:=gen_random_uuid();
BEGIN
 IF p_place IS NULL OR p_place !~ '^ovt_[0-9a-f]{64}$' OR p_recipient IS NULL OR p_recipient<>lower(btrim(p_recipient))
 OR length(p_recipient)>254 OR p_recipient !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[a-z]{2,63}$'
 OR p_subject IS NULL OR length(btrim(p_subject)) NOT BETWEEN 1 AND 300 OR p_subject ~ '[[:cntrl:]]'
 OR p_body IS NULL OR length(btrim(p_body)) NOT BETWEEN 1 AND 5000
 OR p_evidence IS NULL OR length(btrim(p_evidence)) NOT BETWEEN 3 AND 160 OR p_evidence ~ '[[:cntrl:]]'
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_place,517));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_recipient,518));
 IF NOT teyza.voucher_campaign_eligible(p_token,p_place,p_recipient) THEN RETURN jsonb_build_object('status',403); END IF;
 INSERT INTO teyza.mail_v6_jobs(id,place_id,actor,province,session_hash,recipient,subject,body,consent_ref,artwork,status,attempted_at,note)
 SELECT jid,p.place_id,s.account_id,p.province,p_token,p_recipient,p_subject,p_body,p_evidence,false,'attempting',statement_timestamp(),'Voucher introduction submitted for Campaigns processing.'
 FROM teyza.nbc_prospects p JOIN teyza.staff_sessions s ON s.account_id=p.consultant WHERE s.token_hash=p_token AND p.place_id=p_place;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 INSERT INTO teyza.voucher_campaign_attempt(job_id) VALUES(jid);
 RETURN jsonb_build_object('status',200,'id',jid);
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $$;

CREATE FUNCTION teyza.voucher_campaign_allowed(p_token bytea,p_job uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
 SELECT EXISTS(SELECT 1 FROM teyza.mail_v6_jobs m JOIN teyza.voucher_campaign_attempt a ON a.job_id=m.id
 WHERE m.id=p_job AND m.session_hash=p_token AND m.status='attempting' AND teyza.voucher_campaign_eligible(p_token,m.place_id,m.recipient))
$$;

CREATE FUNCTION teyza.voucher_campaign_finish(p_token bytea,p_job uuid,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('accepted','unconfirmed','blocked') THEN RETURN false; END IF;
 UPDATE teyza.mail_v6_jobs m SET status=p_state,accepted_at=CASE WHEN p_state='accepted' THEN statement_timestamp() END,
 note=CASE p_state WHEN 'accepted' THEN 'Zoho Campaigns accepted the recipient into the voucher workflow. Delivery is unconfirmed.'
 WHEN 'blocked' THEN 'Dispatch blocked before the campaign trigger.' ELSE 'Check Zoho Campaigns for the outcome before retrying.' END
 FROM teyza.voucher_campaign_attempt a WHERE a.job_id=m.id AND m.id=p_job AND m.session_hash=p_token AND m.status='attempting';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION teyza.voucher_campaign_reserve(bytea,text,text,text,text,text),teyza.voucher_campaign_allowed(bytea,uuid),teyza.voucher_campaign_finish(bytea,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.voucher_campaign_reserve(bytea,text,text,text,text,text),teyza.voucher_campaign_allowed(bytea,uuid),teyza.voucher_campaign_finish(bytea,uuid,text) TO teyza_staff_app;
COMMIT;
