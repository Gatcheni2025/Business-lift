-- Separate provider-specific completion; the Zoho history and finish function remain unchanged.
BEGIN;
CREATE FUNCTION teyza.mail_v6_brevo_finish(p_id uuid,p_status text,p_message text,p_internet text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE m teyza.mail_v6_jobs%ROWTYPE;
BEGIN
 IF p_status IS NULL OR p_status NOT IN ('accepted','unconfirmed','blocked') THEN RETURN false; END IF;
 IF p_status='accepted' AND (p_message IS NULL OR p_message IS DISTINCT FROM p_internet OR length(p_message) NOT BETWEEN 3 AND 502 OR p_message !~ '^<[^<>[:space:][:cntrl:]]+> OR position('@' in p_message)=0) THEN RETURN false; END IF;
 SELECT * INTO m FROM teyza.mail_v6_jobs WHERE id=p_id AND status='attempting' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_status='accepted' AND (m.artwork OR NOT EXISTS(SELECT 1 FROM teyza.business_mail_request g WHERE g.job_id=m.id AND g.place_id=m.place_id AND g.recipient=m.recipient AND g.actor=m.actor AND g.request_ref=m.consent_ref) OR EXISTS(SELECT 1 FROM teyza.voucher_campaign_attempt a WHERE a.job_id=m.id)) THEN RETURN false; END IF;
 UPDATE teyza.mail_v6_jobs SET status=p_status,
 provider_id=CASE WHEN p_status='accepted' THEN p_message END,
 internet_id=CASE WHEN p_status='accepted' THEN p_internet END,
 accepted_at=CASE WHEN p_status='accepted' THEN statement_timestamp() END,
 note=CASE p_status WHEN 'accepted' THEN 'Accepted by Brevo; inbox delivery not independently confirmed.' WHEN 'blocked' THEN 'Permission or session changed before dispatch; not sent.' ELSE 'Brevo outcome uncertain; inspect provider logs. Never retry automatically.' END
 WHERE id=p_id;
 IF p_status='accepted' THEN
  INSERT INTO teyza.nbc_operations_events(place_id,actor,consultant,province,action,evidence_ref)
  VALUES(m.place_id,m.actor,m.actor,m.province,'email_sent','Brevo accepted: '||m.id::text) ON CONFLICT DO NOTHING;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION teyza.mail_v6_brevo_finish(uuid,text,text,text) FROM PUBLIC,teyza_staff_app;
GRANT EXECUTE ON FUNCTION teyza.mail_v6_brevo_finish(uuid,text,text,text) TO teyza_mail_live;
COMMIT;
 OR position('@' in p_message)=0) THEN RETURN false; END IF;
 SELECT * INTO m FROM teyza.mail_v6_jobs WHERE id=p_id AND status='attempting' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_status='accepted' AND (m.artwork OR NOT EXISTS(SELECT 1 FROM teyza.business_mail_request g WHERE g.job_id=m.id AND g.place_id=m.place_id AND g.recipient=m.recipient AND g.actor=m.actor AND g.request_ref=m.consent_ref) OR EXISTS(SELECT 1 FROM teyza.voucher_campaign_attempt a WHERE a.job_id=m.id)) THEN RETURN false; END IF;
 UPDATE teyza.mail_v6_jobs SET status=p_status,
 provider_id=CASE WHEN p_status='accepted' THEN p_message END,
 internet_id=CASE WHEN p_status='accepted' THEN p_internet END,
 accepted_at=CASE WHEN p_status='accepted' THEN statement_timestamp() END,
 note=CASE p_status WHEN 'accepted' THEN 'Accepted by Brevo; inbox delivery not independently confirmed.' WHEN 'blocked' THEN 'Permission or session changed before dispatch; not sent.' ELSE 'Brevo outcome uncertain; inspect provider logs. Never retry automatically.' END
 WHERE id=p_id;
 IF p_status='accepted' THEN
  INSERT INTO teyza.nbc_operations_events(place_id,actor,consultant,province,action,evidence_ref)
  VALUES(m.place_id,m.actor,m.actor,m.province,'email_sent','Brevo accepted: '||m.id::text) ON CONFLICT DO NOTHING;
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION teyza.mail_v6_brevo_finish(uuid,text,text,text) FROM PUBLIC,teyza_staff_app;
GRANT EXECUTE ON FUNCTION teyza.mail_v6_brevo_finish(uuid,text,text,text) TO teyza_mail_live;
COMMIT;
