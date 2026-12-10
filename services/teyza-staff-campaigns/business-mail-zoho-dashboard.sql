-- Human-initiated individual Zoho correspondence and isolated internal tests.
-- No directory marketing permission is inferred. The existing request audit
-- and worker eligibility checks remain in place. Opted-in offers use Brevo.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION teyza.mail_v6_dashboard_transport(p_id uuid)
RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
 SELECT CASE
 WHEN EXISTS(SELECT 1 FROM teyza.business_mail_offer_authorization g WHERE g.job_id=m.id AND g.place_id=m.place_id AND g.recipient=m.recipient AND g.actor=m.actor AND g.evidence_ref=m.consent_ref)
 AND NOT EXISTS(SELECT 1 FROM teyza.business_mail_request g WHERE g.job_id=m.id) THEN 'brevo'
 WHEN EXISTS(SELECT 1 FROM teyza.business_mail_request g WHERE g.job_id=m.id AND g.place_id=m.place_id AND g.recipient=m.recipient AND g.actor=m.actor AND g.request_ref=m.consent_ref)
 AND NOT EXISTS(SELECT 1 FROM teyza.business_mail_offer_authorization g WHERE g.job_id=m.id) THEN 'zoho'
 ELSE NULL END
 FROM teyza.mail_v6_jobs m WHERE m.id=p_id AND m.status='attempting' AND NOT m.artwork
 AND NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_attempt a WHERE a.job_id=m.id)
$$;
CREATE FUNCTION teyza.mail_v6_dashboard_finish(p_id uuid,p_status text,p_message text,p_internet text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE m teyza.mail_v6_jobs%ROWTYPE; transport text; provider text;
BEGIN
 IF p_status IS NULL OR p_status NOT IN ('accepted','unconfirmed','blocked') THEN RETURN false; END IF;
 SELECT * INTO m FROM teyza.mail_v6_jobs WHERE id=p_id AND status='attempting' FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 transport:=teyza.mail_v6_dashboard_transport(p_id);
 IF transport IS NULL THEN RETURN false; END IF;
 provider:=CASE transport WHEN 'zoho' THEN 'Zoho' ELSE 'Brevo' END;
 IF p_status='accepted' AND (
 p_message IS NULL OR p_internet IS NULL OR length(p_internet) NOT BETWEEN 3 AND 502 OR p_internet !~ '^<[^<>[:space:][:cntrl:]]+>$' OR position('@' in p_internet)=0
 OR (transport='zoho' AND p_message !~ '^[0-9]{1,30}$')
 OR (transport='brevo' AND p_message IS DISTINCT FROM p_internet)) THEN RETURN false; END IF;
 UPDATE teyza.mail_v6_jobs SET status=p_status,provider_id=CASE WHEN p_status='accepted' THEN p_message END,
 internet_id=CASE WHEN p_status='accepted' THEN p_internet END,accepted_at=CASE WHEN p_status='accepted' THEN statement_timestamp() END,
 note=CASE p_status WHEN 'accepted' THEN provider||' accepted; inbox delivery not independently confirmed.' WHEN 'blocked' THEN 'Permission or session changed before dispatch; not sent.' ELSE provider||' outcome uncertain; inspect provider logs. Never retry automatically.' END
 WHERE id=p_id;
 IF p_status='accepted' THEN
 INSERT INTO teyza.nbc_operations_events(place_id,actor,consultant,province,action,evidence_ref)
 VALUES(m.place_id,m.actor,m.actor,m.province,'email_sent',provider||' accepted: '||m.id::text) ON CONFLICT DO NOTHING;
 END IF;
 RETURN true;
END $$;

CREATE TABLE teyza.zoho_dashboard_test_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor uuid NOT NULL REFERENCES teyza.accounts(id),
 session_hash bytea NOT NULL,recipient text NOT NULL CHECK(length(recipient)<=254 AND recipient ~ '^[a-z0-9.!#$%&''*+/=?^_~{}|-]+@teyza[.]co[.]za$' AND recipient<>'support@teyza.co.za'),
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','attempting','accepted','blocked','unconfirmed')),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),attempted_at timestamptz,accepted_at timestamptz,provider_id text,internet_id text
);
REVOKE ALL ON teyza.zoho_dashboard_test_jobs FROM PUBLIC,teyza_staff_app,teyza_mail_live;
CREATE FUNCTION teyza.zoho_dashboard_test_access(p_token bytea) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
 SELECT EXISTS(SELECT 1 FROM teyza.voucher_campaign_actor(p_token) u WHERE u.actor_role='admin')
$$;
CREATE FUNCTION teyza.zoho_dashboard_test_queue(p_token bytea,p_recipient text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; j uuid;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR u.actor_role<>'admin' OR p_recipient IS NULL OR length(p_recipient)>254 OR p_recipient='support@teyza.co.za' OR p_recipient !~ '^[a-z0-9.!#$%&''*+/=?^_~{}|-]+@teyza[.]co[.]za$'
 THEN RETURN jsonb_build_object('status',403,'error','Use a valid internal test mailbox and full Administrator session.'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(u.actor::text,8201));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_recipient,8202));
 IF EXISTS(SELECT 1 FROM teyza.zoho_dashboard_test_jobs WHERE recipient=p_recipient AND status IN ('queued','attempting','unconfirmed'))
 OR EXISTS(SELECT 1 FROM teyza.zoho_dashboard_test_jobs WHERE actor=u.actor AND created_at>statement_timestamp()-interval '1 minute')
 OR (SELECT count(*) FROM teyza.zoho_dashboard_test_jobs WHERE actor=u.actor AND created_at>statement_timestamp()-interval '24 hours')>=10
 THEN RETURN jsonb_build_object('status',409,'error','Existing test or internal diagnostic rate limit. Check the previous result.'); END IF;
 INSERT INTO teyza.zoho_dashboard_test_jobs(actor,session_hash,recipient) VALUES(u.actor,p_token,p_recipient) RETURNING id INTO j;
 RETURN jsonb_build_object('status',200,'state','queued','reference',j);
END $$;
CREATE FUNCTION teyza.zoho_dashboard_test_status(p_token bytea,p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; r jsonb;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR u.actor_role<>'admin' THEN RETURN jsonb_build_object('state','unavailable'); END IF;
 SELECT jsonb_build_object('state',status,'messageId',provider_id) INTO r FROM teyza.zoho_dashboard_test_jobs WHERE id=p_id AND actor=u.actor;
 RETURN coalesce(r,jsonb_build_object('state','unavailable'));
END $$;
CREATE FUNCTION teyza.zoho_dashboard_test_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE j teyza.zoho_dashboard_test_jobs%ROWTYPE;
BEGIN
 SELECT * INTO j FROM teyza.zoho_dashboard_test_jobs WHERE status='queued' ORDER BY created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE teyza.zoho_dashboard_test_jobs SET status='attempting',attempted_at=statement_timestamp() WHERE id=j.id;
 RETURN jsonb_build_object('id',j.id,'recipient',j.recipient);
END $$;
CREATE FUNCTION teyza.zoho_dashboard_test_allowed(p_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
 SELECT EXISTS(SELECT 1 FROM teyza.zoho_dashboard_test_jobs j
 CROSS JOIN LATERAL teyza.voucher_campaign_actor(j.session_hash) u
 WHERE j.id=p_id AND j.status='attempting' AND u.actor=j.actor AND u.actor_role='admin')
$$;
CREATE FUNCTION teyza.zoho_dashboard_test_finish(p_id uuid,p_status text,p_message text,p_internet text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
BEGIN
 IF p_status IS NULL OR p_status NOT IN ('accepted','unconfirmed','blocked') THEN RETURN false; END IF;
 IF p_status='accepted' AND (p_message IS NULL OR p_message !~ '^[0-9]{1,30}$' OR p_internet IS NULL OR length(p_internet) NOT BETWEEN 3 AND 502 OR p_internet !~ '^<[^<>[:space:][:cntrl:]]+>$' OR position('@' in p_internet)=0) THEN RETURN false; END IF;
 UPDATE teyza.zoho_dashboard_test_jobs SET status=p_status,provider_id=CASE WHEN p_status='accepted' THEN p_message END,internet_id=CASE WHEN p_status='accepted' THEN p_internet END,accepted_at=CASE WHEN p_status='accepted' THEN statement_timestamp() END WHERE id=p_id AND status='attempting';
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION teyza.mail_v6_dashboard_transport(uuid),teyza.mail_v6_dashboard_finish(uuid,text,text,text),teyza.zoho_dashboard_test_claim(),teyza.zoho_dashboard_test_allowed(uuid),teyza.zoho_dashboard_test_finish(uuid,text,text,text) FROM PUBLIC,teyza_staff_app;
GRANT EXECUTE ON FUNCTION teyza.mail_v6_dashboard_transport(uuid),teyza.mail_v6_dashboard_finish(uuid,text,text,text),teyza.zoho_dashboard_test_claim(),teyza.zoho_dashboard_test_allowed(uuid),teyza.zoho_dashboard_test_finish(uuid,text,text,text) TO teyza_mail_live;
REVOKE ALL ON FUNCTION teyza.zoho_dashboard_test_access(bytea),teyza.zoho_dashboard_test_queue(bytea,text),teyza.zoho_dashboard_test_status(bytea,uuid) FROM PUBLIC,teyza_mail_live;
GRANT EXECUTE ON FUNCTION teyza.zoho_dashboard_test_access(bytea),teyza.zoho_dashboard_test_queue(bytea,text),teyza.zoho_dashboard_test_status(bytea,uuid) TO teyza_staff_app;
COMMIT;
