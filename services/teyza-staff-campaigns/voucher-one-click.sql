-- Private, exact-address permission register for the one-click composer.
-- Import only genuine, documented permission for this campaign from authorized
-- records. The installer deliberately does not infer or create permission.
BEGIN;
CREATE TABLE teyza.voucher_campaign_permission (
 place_id text NOT NULL CHECK(place_id ~ '^ovt_[0-9a-f]{64}$'),
 recipient text NOT NULL CHECK(recipient=lower(btrim(recipient)) AND length(recipient)<=254 AND recipient ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][a-z]{2,63}$'),
 evidence_ref text NOT NULL CHECK(length(btrim(evidence_ref)) BETWEEN 3 AND 160 AND evidence_ref !~ '[[:cntrl:]]'),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 verified_by text NOT NULL CHECK(length(btrim(verified_by)) BETWEEN 1 AND 160),
 revoked_at timestamptz,
 PRIMARY KEY(place_id,recipient)
);
REVOKE ALL ON teyza.voucher_campaign_permission FROM PUBLIC,teyza_staff_app,teyza_mail_live;

CREATE FUNCTION teyza.voucher_campaign_reserve_one_click(p_token bytea,p_place text,p_recipient text,p_subject text,p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE evidence text;
BEGIN
 IF NOT teyza.voucher_campaign_eligible(p_token,p_place,p_recipient) THEN
   RETURN jsonb_build_object('status',403);
 END IF;
 SELECT evidence_ref INTO evidence FROM teyza.voucher_campaign_permission
 WHERE place_id=p_place AND recipient=p_recipient AND revoked_at IS NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza.voucher_campaign_reserve(p_token,p_place,p_recipient,p_subject,p_body,evidence);
END $$;

-- Recheck the exact recipient permission and all existing assignment,
-- consent, opt-out and suppression conditions immediately before dispatch.
CREATE OR REPLACE FUNCTION teyza.voucher_campaign_allowed(p_token bytea,p_job uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
 SELECT EXISTS(SELECT 1 FROM teyza.mail_v6_jobs m
 JOIN teyza.voucher_campaign_attempt a ON a.job_id=m.id
 JOIN teyza.voucher_campaign_permission p ON p.place_id=m.place_id AND p.recipient=m.recipient AND p.evidence_ref=m.consent_ref
 WHERE m.id=p_job AND m.session_hash=p_token AND m.status='attempting' AND p.revoked_at IS NULL
 AND teyza.voucher_campaign_eligible(p_token,m.place_id,m.recipient))
$$;

REVOKE ALL ON FUNCTION teyza.voucher_campaign_reserve_one_click(bytea,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.voucher_campaign_reserve_one_click(bytea,text,text,text,text) TO teyza_staff_app;
-- Only the stored-permission reservation path may be called by the gateway.
REVOKE EXECUTE ON FUNCTION teyza.voucher_campaign_reserve(bytea,text,text,text,text,text) FROM teyza_staff_app;
COMMIT;
