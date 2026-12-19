-- Release 125: Admin-authorised, email-possession setup and native agent login.
-- Private tables and functions only. No PUBLIC grants, no live account creates.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_agent_assist,pg_temp;
CREATE TABLE teyza_agent_assist.native_agent_invites (
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 agent_id uuid NOT NULL REFERENCES teyza_agent_assist.agent_profiles(id),
 email text NOT NULL CHECK(email=lower(btrim(email)) AND length(email)<=254),
 issued_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 revoked_at timestamptz,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '1 hour 1 minute')
);
CREATE INDEX native_agent_invites_agent_time ON teyza_agent_assist.native_agent_invites(agent_id,created_at DESC);
CREATE TABLE teyza_agent_assist.native_agent_auth_attempts (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 purpose text NOT NULL CHECK(purpose IN ('setup','login')),
 subject_hash text NOT NULL CHECK(subject_hash ~ '^[0-9a-f]{64}$'),
 source_hash text NOT NULL CHECK(source_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX native_agent_auth_attempt_subject ON teyza_agent_assist.native_agent_auth_attempts(purpose,subject_hash,created_at DESC);
CREATE INDEX native_agent_auth_attempt_source ON teyza_agent_assist.native_agent_auth_attempts(purpose,source_hash,created_at DESC);
CREATE INDEX native_agent_auth_attempt_time ON teyza_agent_assist.native_agent_auth_attempts(created_at);
REVOKE ALL ON teyza_agent_assist.native_agent_invites,teyza_agent_assist.native_agent_auth_attempts FROM PUBLIC;
-- A verified active Admin session is required; no raw invite ever stored.
-- Issuance is separate from credential creation. Caller must send the token
-- privately to the recorded email address (no caller-supplied destination).
CREATE FUNCTION teyza_agent_assist.admin_issue_native_agent_invite(p_staff_token bytea,p_id uuid,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,teyza_registration,pg_temp AS $$
DECLARE staff uuid; a teyza_agent_assist.agent_profiles%ROWTYPE; now_at timestamptz;
BEGIN
 staff:=teyza_registration.active_admin(p_staff_token);
 IF staff IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_id IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO a FROM teyza_agent_assist.agent_profiles WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR a.state<>'awaiting_password_setup' OR a.auth_uid IS NOT NULL THEN RETURN jsonb_build_object('status',409); END IF;
 now_at:=clock_timestamp();
 IF (SELECT count(*) FROM teyza_agent_assist.native_agent_invites WHERE agent_id=p_id AND created_at>now_at-interval '24 hours')>=3
 OR EXISTS(SELECT FROM teyza_agent_assist.native_agent_invites WHERE agent_id=p_id AND created_at>now_at-interval '2 minutes')
 THEN RETURN jsonb_build_object('status',429); END IF;
 UPDATE teyza_agent_assist.native_agent_invites SET revoked_at=now_at WHERE agent_id=p_id AND consumed_at IS NULL AND revoked_at IS NULL;
 INSERT INTO teyza_agent_assist.native_agent_invites(token_hash,agent_id,email,issued_by,expires_at)
 VALUES(p_hash,p_id,a.email,staff,now_at+interval '1 hour');
 RETURN jsonb_build_object('status',201,'email',a.email);
END $$;
CREATE FUNCTION teyza_agent_assist.native_agent_reserve_attempt(p_purpose text,p_subject text,p_source text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE n record;
BEGIN
 IF p_purpose IS NULL OR p_purpose NOT IN ('setup','login') OR p_subject IS NULL OR p_subject !~ '^[0-9a-f]{64}$'
 OR p_source IS NULL OR p_source !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(7348627,2);
 SELECT count(*) FILTER(WHERE purpose=p_purpose AND subject_hash=p_subject) AS subject,
 count(*) FILTER(WHERE source_hash=p_source) AS source,count(*) AS total INTO n
 FROM teyza_agent_assist.native_agent_auth_attempts WHERE created_at>clock_timestamp()-interval '10 minutes';
 IF n.subject>=5 OR n.source>=20 OR n.total>=150 THEN RETURN false; END IF;
 INSERT INTO teyza_agent_assist.native_agent_auth_attempts(purpose,subject_hash,source_hash) VALUES(p_purpose,p_subject,p_source);
 RETURN true;
END $$;
-- Email possession is established by the one-time link sent to the
-- Admin-recorded address, never by an untrusted email_verified flag.
CREATE FUNCTION teyza_agent_assist.native_agent_redeem(p_hash text,p_email text,p_algorithm text,p_salt text,p_password_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE a_id uuid; agent_uid text; now_at timestamptz;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_email IS NULL OR length(p_email)>254
 OR p_algorithm IS DISTINCT FROM 'scrypt-32768-8-3-v1' OR p_salt IS NULL OR p_salt !~ '^[0-9a-f]{32}$'
 OR p_password_hash IS NULL OR p_password_hash !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
 -- Lock the profile first, matching the Admin issuance order.
 SELECT agent_id INTO a_id FROM teyza_agent_assist.native_agent_invites WHERE token_hash=p_hash;
 IF a_id IS NULL THEN RETURN false; END IF;
 PERFORM 1 FROM teyza_agent_assist.agent_profiles a WHERE a.id=a_id AND a.state='awaiting_password_setup'
 AND a.auth_uid IS NULL AND a.email=p_email FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 now_at:=clock_timestamp();
 PERFORM 1 FROM teyza_agent_assist.native_agent_invites i WHERE i.token_hash=p_hash AND i.agent_id=a_id
 AND i.email=p_email AND i.expires_at>now_at AND i.consumed_at IS NULL AND i.revoked_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 agent_uid:='teyza-native-agent-'||a_id::text;
 UPDATE teyza_agent_assist.agent_profiles SET auth_uid=agent_uid,state='approved' WHERE id=a_id;
 INSERT INTO teyza_agent_assist.native_agent_credentials(uid,algorithm,salt,hash,email_verified_at)
 VALUES(agent_uid,p_algorithm,p_salt,p_password_hash,now_at);
 UPDATE teyza_agent_assist.native_agent_invites SET consumed_at=now_at WHERE token_hash=p_hash;
 RETURN true;
END $$;
CREATE FUNCTION teyza_agent_assist.native_agent_login_lookup(p_email text)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT jsonb_build_object('uid',a.auth_uid,'version',c.version,'stored',jsonb_build_object('algorithm',c.algorithm,'salt',c.salt,'hash',c.hash))
 FROM teyza_agent_assist.agent_profiles a JOIN teyza_agent_assist.native_agent_credentials c ON c.uid=a.auth_uid
 WHERE a.email=p_email AND a.state='approved' AND c.disabled_at IS NULL AND a.auth_uid='teyza-native-agent-'||a.id::text
$$;
CREATE FUNCTION teyza_agent_assist.native_agent_eligible(p_uid text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT EXISTS(SELECT FROM teyza_agent_assist.agent_profiles a JOIN teyza_agent_assist.native_agent_credentials c ON c.uid=a.auth_uid
 WHERE a.auth_uid=p_uid AND a.state='approved' AND c.disabled_at IS NULL AND a.auth_uid='teyza-native-agent-'||a.id::text)
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.admin_issue_native_agent_invite(bytea,uuid,text),
teyza_agent_assist.native_agent_reserve_attempt(text,text,text),
teyza_agent_assist.native_agent_redeem(text,text,text,text,text),
teyza_agent_assist.native_agent_login_lookup(text),
teyza_agent_assist.native_agent_eligible(text) FROM PUBLIC;
-- Narrow agent-only session functions avoid granting the runtime SELECT on
-- owner credentials or raw agent profile tables.
CREATE FUNCTION teyza_agent_assist.native_agent_session_issue(p_uid text,p_version integer,p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_version IS NULL OR p_version<=0 THEN RETURN false; END IF;
 INSERT INTO teyza_agent_assist.native_sessions(token_hash,agent_uid,credential_version,expires_at)
 SELECT p_hash,a.auth_uid,c.version,clock_timestamp()+interval '8 hours'
 FROM teyza_agent_assist.agent_profiles a JOIN teyza_agent_assist.native_agent_credentials c ON c.uid=a.auth_uid
 WHERE a.auth_uid=p_uid AND a.state='approved' AND c.version=p_version AND c.disabled_at IS NULL
 AND a.auth_uid='teyza-native-agent-'||a.id::text ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
CREATE FUNCTION teyza_agent_assist.native_agent_session_find(p_hash text)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT jsonb_build_object('kind','agent','uid',s.agent_uid,'credentialVersion',s.credential_version,'authTimeMs',extract(epoch FROM s.created_at)*1000)
 FROM teyza_agent_assist.native_sessions s JOIN teyza_agent_assist.agent_profiles a ON a.auth_uid=s.agent_uid
 JOIN teyza_agent_assist.native_agent_credentials c ON c.uid=s.agent_uid
 WHERE s.token_hash=p_hash AND s.agent_uid IS NOT NULL AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND a.state='approved' AND c.disabled_at IS NULL AND c.version=s.credential_version AND a.auth_uid='teyza-native-agent-'||a.id::text
$$;
CREATE FUNCTION teyza_agent_assist.native_agent_session_revoke(p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 UPDATE teyza_agent_assist.native_sessions SET revoked_at=clock_timestamp()
 WHERE token_hash=p_hash AND agent_uid IS NOT NULL AND revoked_at IS NULL;
 RETURN FOUND;
END $$;
CREATE FUNCTION teyza_agent_assist.native_agent_profile(p_uid text)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT jsonb_build_object('uid',a.auth_uid,'name',a.name,'area',a.area,'province',a.province,'state',a.state,'phoneHash',a.phone_hash)
 FROM teyza_agent_assist.agent_profiles a WHERE a.auth_uid=p_uid AND teyza_agent_assist.native_agent_eligible(p_uid)
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_agent_session_issue(text,integer,text),
teyza_agent_assist.native_agent_session_find(text),teyza_agent_assist.native_agent_session_revoke(text),
teyza_agent_assist.native_agent_profile(text) FROM PUBLIC;
COMMIT;
