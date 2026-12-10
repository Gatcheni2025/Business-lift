-- Internal Administrator test recipient only; all business rules remain unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE teyza.zoho_dashboard_test_jobs DROP CONSTRAINT zoho_dashboard_test_jobs_recipient_check,
 ADD CONSTRAINT zoho_dashboard_test_jobs_recipient_check CHECK(length(recipient)<=254 AND recipient ~ '^[a-z0-9.!#$%&''*+/=?^_~{}|-]+@teyza[.]co[.]za$');
CREATE OR REPLACE FUNCTION teyza.zoho_dashboard_test_queue(p_token bytea,p_recipient text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; j uuid;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR u.actor_role<>'admin' OR p_recipient IS NULL OR length(p_recipient)>254 OR p_recipient !~ '^[a-z0-9.!#$%&''*+/=?^_~{}|-]+@teyza[.]co[.]za$'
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
COMMIT;
