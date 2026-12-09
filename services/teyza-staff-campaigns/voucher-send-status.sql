-- Persistent one-invitation state. No provider call occurs on a status read.
BEGIN;
CREATE FUNCTION teyza.voucher_campaign_state(p_token bytea,p_place text,p_recipient text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE existing text;
BEGIN
 IF p_place IS NULL OR p_place !~ '^ovt_[0-9a-f]{64}$' OR p_recipient IS NULL OR
 p_recipient<>lower(btrim(p_recipient)) OR length(p_recipient)>254 OR
 NOT coalesce((teyza.email_v72_open(p_token,p_place)->>'status')='200',false)
 OR NOT EXISTS(SELECT 1 FROM teyza.staff_sessions s JOIN teyza.nbc_prospects p ON p.consultant=s.account_id
 WHERE s.token_hash=p_token AND p.place_id=p_place AND (s.role='admin' OR (s.role='nbc' AND s.province=p.province)))
 THEN RETURN jsonb_build_object('state','unavailable'); END IF;
 IF EXISTS(SELECT 1 FROM teyza.nbc_operations_events e WHERE e.place_id=p_place AND e.action='email_sent')
 THEN RETURN jsonb_build_object('state','recorded'); END IF;
 SELECT m.status::text INTO existing FROM teyza.mail_v6_jobs m JOIN teyza.voucher_campaign_attempt a ON a.job_id=m.id
 WHERE m.place_id=p_place AND m.recipient=p_recipient ORDER BY a.created_at DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('state',CASE WHEN existing IN ('accepted','attempting','unconfirmed','blocked') THEN existing ELSE 'locked' END); END IF;
 IF EXISTS(SELECT 1 FROM teyza.mail_v6_jobs m WHERE m.place_id=p_place OR lower(m.recipient)=p_recipient)
 THEN RETURN jsonb_build_object('state','locked'); END IF;
 IF NOT teyza.voucher_campaign_eligible(p_token,p_place,p_recipient)
 OR NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_permission p WHERE p.place_id=p_place AND p.recipient=p_recipient AND p.revoked_at IS NULL)
 THEN RETURN jsonb_build_object('state','unavailable'); END IF;
 RETURN jsonb_build_object('state','ready');
END $$;
REVOKE ALL ON FUNCTION teyza.voucher_campaign_state(bytea,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.voucher_campaign_state(bytea,text,text) TO teyza_staff_app;

CREATE OR REPLACE FUNCTION teyza.voucher_campaign_reserve_one_click(p_token bytea,p_place text,p_recipient text,p_subject text,p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE evidence text; current_state text;
BEGIN
 IF p_place IS NULL OR p_place !~ '^ovt_[0-9a-f]{64}$' OR p_recipient IS NULL OR p_recipient<>lower(btrim(p_recipient))
 OR length(p_recipient)>254 OR p_body IS NULL OR length(btrim(p_body)) NOT BETWEEN 1 AND 2000
 THEN RETURN jsonb_build_object('status',400); END IF;
 -- Same lock order and namespace as the existing reservation function.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_place,517));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_recipient,518));
 current_state:=teyza.voucher_campaign_state(p_token,p_place,p_recipient)->>'state';
 IF current_state IS DISTINCT FROM 'ready' THEN
 RETURN jsonb_build_object('status',CASE WHEN current_state='unavailable' THEN 403 ELSE 409 END);
 END IF;
 SELECT evidence_ref INTO evidence FROM teyza.voucher_campaign_permission
 WHERE place_id=p_place AND recipient=p_recipient AND revoked_at IS NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza.voucher_campaign_reserve(p_token,p_place,p_recipient,p_subject,p_body,evidence);
END $$;
COMMIT;
