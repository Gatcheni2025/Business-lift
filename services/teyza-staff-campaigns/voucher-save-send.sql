-- Save a prospect on the first verified permission record, without requiring a manual assignment.
-- Existing mail jobs, unique keys, opt-outs and provider-attempt history are retained.
BEGIN;
CREATE FUNCTION teyza.voucher_campaign_actor(p_token bytea)
RETURNS TABLE(actor uuid, actor_role text, province text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
 SELECT s.account_id,f.role,f.province FROM teyza.staff_sessions s
 JOIN teyza.staff_credentials c ON c.account_id=s.account_id
 JOIN teyza.accounts a ON a.id=s.account_id
 JOIN teyza.staff_assignments f ON f.account_id=s.account_id
 WHERE s.token_hash=p_token AND s.role=f.role AND s.province IS NOT DISTINCT FROM f.province
 AND f.role IN ('admin','nbc') AND f.status='active' AND c.enabled AND a.status='active' AND a.email_verified
 AND lower(btrim(a.email))=c.login_email AND s.absolute_expires_at>statement_timestamp()
 AND s.last_activity_at>statement_timestamp()-interval '5 minutes' FOR UPDATE OF s,c,a,f
$$;
REVOKE ALL ON FUNCTION teyza.voucher_campaign_actor(bytea) FROM PUBLIC;

CREATE OR REPLACE FUNCTION teyza.voucher_campaign_state(p_token bytea,p_place text,p_recipient text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; p teyza.nbc_prospects%ROWTYPE; existing text; can_verify boolean;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$' OR p_recipient IS NULL OR
 p_recipient<>lower(btrim(p_recipient)) OR length(p_recipient)>254 OR p_recipient !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][a-z]{2,63}$'
 THEN RETURN jsonb_build_object('state','unavailable'); END IF;
 can_verify:=u.actor_role='admin';
 SELECT * INTO p FROM teyza.nbc_prospects WHERE place_id=p_place;
 IF FOUND AND u.actor_role='nbc' AND (p.consultant<>u.actor OR p.province IS DISTINCT FROM u.province)
 THEN RETURN jsonb_build_object('state','unavailable'); END IF;
 IF EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE place_id=p_place AND action='email_sent')
 THEN RETURN jsonb_build_object('state','recorded'); END IF;
 SELECT m.status INTO existing FROM teyza.mail_v6_jobs m JOIN teyza.voucher_campaign_attempt a ON a.job_id=m.id
 WHERE m.place_id=p_place AND m.recipient=p_recipient ORDER BY a.created_at DESC LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_object('state',CASE WHEN existing IN ('accepted','attempting','unconfirmed','blocked') THEN existing ELSE 'locked' END); END IF;
 IF EXISTS(SELECT 1 FROM teyza.mail_v6_jobs m WHERE m.place_id=p_place OR lower(m.recipient)=p_recipient)
 THEN RETURN jsonb_build_object('state','locked'); END IF;
 IF EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE place_id=p_place AND action='opt_out')
 OR EXISTS(SELECT 1 FROM teyza.mail_v6_suppression WHERE recipient=p_recipient)
 OR EXISTS(SELECT 1 FROM teyza.voucher_campaign_permission WHERE place_id=p_place AND recipient=p_recipient AND revoked_at IS NOT NULL)
 THEN RETURN jsonb_build_object('state','blocked'); END IF;
 IF NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_permission WHERE place_id=p_place AND recipient=p_recipient AND revoked_at IS NULL)
 THEN RETURN jsonb_build_object('state','permission_required','canRecordPermission',can_verify); END IF;
 RETURN jsonb_build_object('state','ready');
END $$;

-- This function receives only a directory entry resolved on the trusted gateway.
-- A public directory address is not marketing permission.
CREATE FUNCTION teyza.voucher_campaign_prepare(p_token bytea,p_place text,p_recipient text,p_entry jsonb,p_evidence text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; st text; evidence text; result jsonb; p teyza.nbc_prospects%ROWTYPE;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$'
 OR p_entry->>'placeId' IS DISTINCT FROM p_place OR p_recipient IS NULL
 OR p_recipient<>lower(btrim(p_recipient)) OR length(p_recipient)>254
 OR p_recipient !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][a-z]{2,63}$'
 THEN RETURN jsonb_build_object('status',403,'error','Invalid session or directory recipient.'); END IF;
 IF u.actor_role='nbc' AND p_entry->>'province' IS DISTINCT FROM u.province
 THEN RETURN jsonb_build_object('status',403,'error','Assigned province only.'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_place,517));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_recipient,518));
 st:=teyza.voucher_campaign_state(p_token,p_place,p_recipient)->>'state';
 IF p_evidence IS NOT NULL THEN
   IF u.actor_role<>'admin' OR length(btrim(p_evidence)) NOT BETWEEN 3 AND 160 OR p_evidence ~ '[[:cntrl:]]'
   THEN RETURN jsonb_build_object('status',403,'error','Full Admin must verify actual email permission.'); END IF;
   IF st IS DISTINCT FROM 'permission_required' THEN RETURN jsonb_build_object('status',409,'error','Permission already recorded or sending unavailable.'); END IF;
   evidence:=btrim(p_evidence);
 ELSE
   IF st IS DISTINCT FROM 'ready' THEN RETURN jsonb_build_object('status',409,'error','Sending unavailable or permission required.'); END IF;
   SELECT evidence_ref INTO evidence FROM teyza.voucher_campaign_permission WHERE place_id=p_place AND recipient=p_recipient AND revoked_at IS NULL;
   IF NOT FOUND THEN RETURN jsonb_build_object('status',403,'error','Verified email permission required.'); END IF;
 END IF;
 -- The real permission evidence is saved as the first CRM event; this creates
 -- the required snapshot prospect using the existing authorized save operation.
 IF NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE place_id=p_place AND action='email_consent') THEN
   result:=teyza.nbc_ops_v5(p_token,'event',p_place,jsonb_build_object('entry',p_entry,'action','email_consent','evidence',evidence,'attested',true));
   IF result->>'status' IS DISTINCT FROM '200' THEN RETURN result; END IF;
 END IF;
 SELECT * INTO p FROM teyza.nbc_prospects WHERE place_id=p_place;
 IF NOT FOUND OR p.province IS DISTINCT FROM p_entry->>'province'
 OR (u.actor_role='nbc' AND (p.consultant<>u.actor OR p.province IS DISTINCT FROM u.province))
 THEN RETURN jsonb_build_object('status',403,'error','Saved business is unavailable.'); END IF;
 IF p_evidence IS NOT NULL THEN
   INSERT INTO teyza.voucher_campaign_permission(place_id,recipient,evidence_ref,verified_by)
   VALUES(p_place,p_recipient,evidence,u.actor::text);
 END IF;
 RETURN jsonb_build_object('status',200,'state','ready');
EXCEPTION WHEN unique_violation THEN
 RETURN jsonb_build_object('status',409,'error','Permission already recorded.');
END $$;
REVOKE ALL ON FUNCTION teyza.voucher_campaign_prepare(bytea,text,text,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.voucher_campaign_prepare(bytea,text,text,jsonb,text) TO teyza_staff_app;

CREATE OR REPLACE FUNCTION teyza.voucher_campaign_eligible(p_token bytea,p_place text,p_recipient text)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path=pg_catalog,teyza AS $$
 SELECT EXISTS(SELECT 1 FROM teyza.voucher_campaign_actor(p_token) u JOIN teyza.nbc_prospects p ON p.place_id=p_place
 WHERE u.actor_role='admin' OR (u.actor_role='nbc' AND p.consultant=u.actor AND p.province=u.province))
 AND EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE place_id=p_place AND action='email_consent')
 AND EXISTS(SELECT 1 FROM teyza.voucher_campaign_permission WHERE place_id=p_place AND recipient=p_recipient AND revoked_at IS NULL)
 AND NOT EXISTS(SELECT 1 FROM teyza.nbc_operations_events WHERE place_id=p_place AND action IN ('opt_out','email_sent'))
 AND NOT EXISTS(SELECT 1 FROM teyza.mail_v6_suppression WHERE recipient=p_recipient)
$$;

CREATE OR REPLACE FUNCTION teyza.voucher_campaign_reserve(p_token bytea,p_place text,p_recipient text,p_subject text,p_body text,p_evidence text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE jid uuid:=gen_random_uuid(); u record;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$' OR p_recipient IS NULL OR p_recipient<>lower(btrim(p_recipient))
 OR length(p_recipient)>254 OR p_recipient !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][a-z]{2,63}$'
 OR p_subject IS NULL OR length(btrim(p_subject)) NOT BETWEEN 1 AND 300 OR p_subject ~ '[[:cntrl:]]'
 OR p_body IS NULL OR length(btrim(p_body)) NOT BETWEEN 1 AND 2000
 OR p_evidence IS NULL OR length(btrim(p_evidence)) NOT BETWEEN 3 AND 160 OR p_evidence ~ '[[:cntrl:]]'
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_place,517));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_recipient,518));
 IF NOT teyza.voucher_campaign_eligible(p_token,p_place,p_recipient)
 OR NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_permission WHERE place_id=p_place AND recipient=p_recipient AND evidence_ref=p_evidence AND revoked_at IS NULL)
 THEN RETURN jsonb_build_object('status',403); END IF;
 INSERT INTO teyza.mail_v6_jobs(id,place_id,actor,province,session_hash,recipient,subject,body,consent_ref,artwork,status,attempted_at,note)
 SELECT jid,p.place_id,u.actor,p.province,p_token,p_recipient,p_subject,p_body,p_evidence,false,'attempting',statement_timestamp(),'Voucher introduction submitted for Campaigns processing.'
 FROM teyza.nbc_prospects p WHERE p.place_id=p_place;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 INSERT INTO teyza.voucher_campaign_attempt(job_id) VALUES(jid);
 RETURN jsonb_build_object('status',200,'id',jid);
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $$;
REVOKE EXECUTE ON FUNCTION teyza.voucher_campaign_reserve(bytea,text,text,text,text,text) FROM PUBLIC,teyza_staff_app;

CREATE OR REPLACE FUNCTION teyza.voucher_campaign_reserve_one_click(p_token bytea,p_place text,p_recipient text,p_subject text,p_body text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE evidence text; st text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_actor(p_token)) THEN RETURN jsonb_build_object('status',403); END IF;
 IF coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$' OR p_recipient IS NULL OR p_recipient<>lower(btrim(p_recipient)) OR length(p_recipient)>254
 OR p_body IS NULL OR length(btrim(p_body)) NOT BETWEEN 1 AND 2000 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_place,517));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_recipient,518));
 st:=teyza.voucher_campaign_state(p_token,p_place,p_recipient)->>'state';
 IF st IS DISTINCT FROM 'ready' THEN RETURN jsonb_build_object('status',CASE WHEN st IN ('unavailable','permission_required','blocked') THEN 403 ELSE 409 END); END IF;
 SELECT evidence_ref INTO evidence FROM teyza.voucher_campaign_permission WHERE place_id=p_place AND recipient=p_recipient AND revoked_at IS NULL;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza.voucher_campaign_reserve(p_token,p_place,p_recipient,p_subject,p_body,evidence);
END $$;
COMMIT;
