-- Candidate migration. Apply only after owner-login-storage.sql and the live
-- release preflight. Existing social admission and recovery rules are retained.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza,pg_temp;
ALTER TABLE owner_intake DROP CONSTRAINT owner_intake_provider_id_check,
 ALTER COLUMN verified_email DROP NOT NULL,
 ADD CONSTRAINT owner_intake_provider_id_check CHECK(provider_id IN ('google.com','apple.com','facebook.com','teyza.phone')),
 ADD CONSTRAINT agent_phone_identity_shape CHECK(
  (provider_id='teyza.phone' AND verified_email IS NULL AND provider_subject=auth_uid)
  OR (provider_id IN ('google.com','apple.com','facebook.com') AND verified_email IS NOT NULL));
-- Never use a synthetic email as a login alias.
CREATE FUNCTION teyza_agent_assist.bound_intake(p_who uuid,p_uid text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
 SELECT EXISTS(SELECT FROM owner_bindings b JOIN cases c ON c.id=b.case_id
  JOIN teyza_registration.owner_intake o ON o.intake_id=b.intake_id
  WHERE b.intake_id=p_who AND b.uid=p_uid AND c.owner_uid=b.uid
  AND b.state='verified_phone' AND o.auth_uid=b.uid AND o.provider_id='teyza.phone'
  AND o.provider_subject=b.uid AND o.verified_email IS NULL)
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.bound_intake(uuid,text) FROM PUBLIC;
-- The only phone admission writer. The service must first verify the
-- Twilio response against the reserved challenge and current phone HMAC.
-- The SQL claim atomically consumes the case, creates the existing
-- registration intake, and transfers the primary SMS proof to its original
-- evidence pipeline. No canonical approval or payment occurs.
CREATE FUNCTION teyza_agent_assist.admit_verified_phone(p_case uuid,p_claim uuid,p_uid text,p_phone text,p_hash text,p_challenge text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
DECLARE c teyza_agent_assist.cases%ROWTYPE; who uuid; proof uuid; now_at timestamptz;
BEGIN
 IF p_uid IS NULL OR p_uid IS DISTINCT FROM 'teyza-phone-'||p_case::text
 OR p_phone IS NULL OR p_phone !~ '^[+]27[1-9][0-9]{8}$'
 OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$'
 OR p_challenge IS NULL OR p_claim IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT * INTO c FROM teyza_agent_assist.cases WHERE id=p_case FOR UPDATE;
 IF NOT FOUND OR c.claim_id IS DISTINCT FROM p_claim OR c.challenge_id IS DISTINCT FROM p_challenge
 OR c.phone_hash IS DISTINCT FROM p_hash OR c.last4 IS DISTINCT FROM right(p_phone,4)
 OR c.owner_uid IS NOT NULL OR c.expires_at<=clock_timestamp()
 OR c.claimed_at IS NULL OR c.claimed_at<clock_timestamp()-interval '45 seconds'
 OR NOT EXISTS(SELECT FROM teyza_agent_assist.agent_profiles a WHERE a.auth_uid=c.agent_uid AND a.state='approved' AND a.phone_hash<>p_hash)
 THEN RETURN jsonb_build_object('status',409); END IF;
 -- Existing current, pending or previously verified phone owners must go
 -- to assisted matching. Never transfer a business or payment by phone alone.
 IF EXISTS(SELECT FROM teyza_agent_assist.owner_bindings b WHERE b.uid=p_uid OR b.phone_hash=p_hash)
 OR EXISTS(SELECT FROM teyza_registration.owner_intake o WHERE o.auth_uid=p_uid)
 OR EXISTS(SELECT FROM teyza.identity_links l WHERE l.issuer='firebase:business-lift-3c19c:teyza.phone' AND l.subject=p_uid)
 OR EXISTS(SELECT FROM teyza_registration.pilot_phone_challenges p WHERE p.phone=p_phone
  AND (p.state='verified' OR (p.state IN ('reserved','confirming') AND p.expires_at>clock_timestamp())))
 THEN RETURN jsonb_build_object('status',409,'reason','assisted_review'); END IF;
 IF (SELECT count(*) FROM teyza_registration.public_contact_admissions WHERE consent_at>clock_timestamp()-interval '24 hours')>=30
 THEN RETURN jsonb_build_object('status',429); END IF;
 who:=gen_random_uuid();proof:=gen_random_uuid();now_at:=clock_timestamp();
 INSERT INTO teyza_registration.owner_intake(intake_id,auth_project,auth_uid,provider_id,provider_subject,verified_email,declared_intent)
 VALUES(who,'business-lift-3c19c',p_uid,'teyza.phone',p_uid,NULL,'new_business');
 INSERT INTO teyza_registration.public_contact_admissions(intake_id,notice_version,consent_at)
 VALUES(who,'public-contact-v1',now_at);
 INSERT INTO teyza_registration.pilot_phone_challenges(id,intake_id,phone,state,created_at,expires_at,verified_at,verification_provider,consent_recorded_at,verification_purpose)
 VALUES(gen_random_uuid(),who,p_phone,'verified',now_at,now_at+interval '5 minutes',now_at,'twilio',now_at,'primary');
 UPDATE teyza_agent_assist.cases SET owner_uid=p_uid WHERE id=p_case;
 INSERT INTO teyza_agent_assist.owner_bindings(uid,phone_hash,case_id,intake_id)
 VALUES(p_uid,p_hash,p_case,who);
 INSERT INTO teyza_agent_assist.owner_otp_proofs(id,uid,purpose,expires_at)
 VALUES(proof,p_uid,'initial_password',now_at+interval '5 minutes');
 RETURN jsonb_build_object('status',200,'intakeId',who,'proofId',proof);
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.admit_verified_phone(uuid,uuid,text,text,text,text) FROM PUBLIC;
-- Extend only the two existing private identity selectors. For all three
-- social providers retain the original comparison, including NULL rejection.
CREATE FUNCTION pg_temp.agent_identity_patch(sig regprocedure,anchor text,replacement text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE code text:=replace(pg_get_functiondef(sig),chr(13),'');
BEGIN
 IF array_length(string_to_array(code,anchor),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected live identity function %',sig; END IF;
 EXECUTE replace(code,anchor,replacement);
END $$;
SELECT pg_temp.agent_identity_patch('teyza_registration.public_contact_owner(text,text,text,text)',
 'lower(btrim(o.verified_email))=lower(btrim(p_email))',
 '(CASE WHEN o.provider_id=''teyza.phone'' THEN p_email IS NULL AND teyza_agent_assist.bound_intake(o.intake_id,p_uid) ELSE lower(btrim(o.verified_email))=lower(btrim(p_email)) END)');
SELECT pg_temp.agent_identity_patch('teyza_registration.pilot_phone_intake(text,text,text,text)',
 'lower(btrim(verified_email))=lower(btrim(p_email))',
 '(CASE WHEN provider_id=''teyza.phone'' THEN p_email IS NULL AND teyza_agent_assist.bound_intake(intake_id,p_uid) ELSE lower(btrim(verified_email))=lower(btrim(p_email)) END)');
-- Native status does not replace the installed owner-access monitor.
CREATE FUNCTION teyza_agent_assist.phone_final_status(p_uid text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE who uuid;
BEGIN
 SELECT b.intake_id INTO who FROM teyza_agent_assist.owner_bindings b
 WHERE b.uid=p_uid AND teyza_agent_assist.bound_intake(b.intake_id,p_uid);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.final_owner_projection(who));
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.phone_final_status(text) FROM PUBLIC;
-- Staff authority is the existing VPS Admin session, not a Firebase role.
CREATE OR REPLACE FUNCTION teyza_agent_assist.admin_create_agent(p_token bytea,p_id uuid,p_name text,p_email text,p_hash text,p_last4 text,p_province text,p_area text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE staff uuid;
BEGIN
 staff:=teyza_registration.active_admin(p_token);
 IF staff IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 2 AND 160
 OR p_email IS NULL OR length(p_email)>254 OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$'
 OR p_last4 IS NULL OR p_last4 !~ '^[0-9]{4}$'
 OR p_province IS NULL OR p_province NOT IN ('Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape')
 OR p_area IS NULL OR length(btrim(p_area)) NOT BETWEEN 2 AND 120 THEN RETURN jsonb_build_object('status',400); END IF;
 INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by)
 VALUES(p_id,btrim(p_name),lower(btrim(p_email)),p_hash,p_last4,p_province,btrim(p_area),staff::text)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',201,'result',jsonb_build_object('schema',1,'id',p_id,'state','awaiting_password_setup'));
END $$;
CREATE OR REPLACE FUNCTION teyza_agent_assist.admin_agent_list(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE staff uuid; rows jsonb;
BEGIN
 staff:=teyza_registration.active_admin(p_token);
 IF staff IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC),'[]'::jsonb) INTO rows
 FROM (SELECT id,name,email,last4,province,area,state,created_at FROM teyza_agent_assist.agent_profiles ORDER BY created_at DESC LIMIT 500) a;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'agents',rows));
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.admin_create_agent(bytea,uuid,text,text,text,text,text,text),teyza_agent_assist.admin_agent_list(bytea) FROM PUBLIC;
-- No runtime grants in this migration; production grants are narrowly
-- scoped to the separately reviewed service roles during installation.
COMMIT;
