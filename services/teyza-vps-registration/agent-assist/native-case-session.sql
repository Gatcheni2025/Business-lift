-- Private native case/session repository. No grants, public routes, payment
-- actions or canonical account approval. Pending native intakes only until
-- the independent canonical closure/identity lifecycle adapter is wired.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp;

CREATE FUNCTION teyza_agent_assist.native_owner_pending(p_uid text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
 SELECT EXISTS(SELECT FROM teyza_agent_assist.owner_bindings b JOIN teyza_registration.owner_intake o USING(intake_id)
 WHERE b.uid=p_uid AND o.state='pending_identity_review' AND o.canonical_owner_id IS NULL
 AND teyza_agent_assist.native_bound_intake(b.intake_id,b.uid))
$$;

-- Limit all invitation reservations before sending SMS, including uncertain
-- deliveries. Never expose a stored phone hash or claim token to agents.
CREATE FUNCTION teyza_agent_assist.native_case_create(p_id uuid,p_agent text,p_hash text,p_last4 text,p_token text,p_details jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF p_id IS NULL OR NOT teyza_agent_assist.native_agent_eligible(p_agent)
 OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_last4 IS NULL OR p_last4 !~ '^[0-9]{4}$'
 OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$'
 OR p_details IS NULL OR jsonb_typeof(p_details)<>'object' OR octet_length(p_details::text)>12000
 OR p_details->>'ownerPermission' IS DISTINCT FROM 'true'
 OR EXISTS(SELECT FROM teyza_agent_assist.agent_profiles WHERE auth_uid=p_agent AND phone_hash=p_hash)
 THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(7348627,3);
 IF (SELECT count(*) FROM teyza_agent_assist.cases WHERE created_at>clock_timestamp()-interval '24 hours')>=30
 OR (SELECT count(*) FROM teyza_agent_assist.cases WHERE agent_uid=p_agent AND created_at>clock_timestamp()-interval '24 hours')>=15
 OR (SELECT count(*) FROM teyza_agent_assist.cases WHERE phone_hash=p_hash AND created_at>clock_timestamp()-interval '24 hours')>=3
 OR EXISTS(SELECT FROM teyza_agent_assist.cases WHERE phone_hash=p_hash AND created_at>clock_timestamp()-interval '2 minutes')
 THEN RETURN false; END IF;
 INSERT INTO teyza_agent_assist.cases(id,agent_uid,phone_hash,last4,token_hash,details,expires_at)
 VALUES(p_id,p_agent,p_hash,p_last4,p_token,p_details,clock_timestamp()+interval '10 minutes') ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;

CREATE FUNCTION teyza_agent_assist.native_case_sent(p_id uuid,p_challenge text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF p_challenge IS NULL OR p_challenge !~ '^VE[0-9a-fA-F]{32}$' THEN RETURN false; END IF;
 UPDATE teyza_agent_assist.cases SET challenge_id=p_challenge
 WHERE id=p_id AND challenge_id IS NULL AND owner_uid IS NULL AND expires_at>clock_timestamp()
 AND teyza_agent_assist.native_agent_eligible(agent_uid);
 RETURN FOUND;
END $$;

CREATE FUNCTION teyza_agent_assist.native_case_list(p_agent text)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,teyza_registration,pg_temp AS $$
 SELECT CASE WHEN teyza_agent_assist.native_agent_eligible(p_agent)
 THEN coalesce((SELECT jsonb_agg(x ORDER BY x->>'createdAt' DESC) FROM
  (SELECT jsonb_build_object('id',c.id,'name',c.details->>'name','last4',c.last4,'createdAt',c.created_at,
  'state',CASE WHEN c.owner_uid IS NOT NULL THEN 'owner_verified' WHEN c.expires_at<=clock_timestamp() THEN 'expired'
    WHEN c.challenge_id IS NOT NULL THEN 'invited' ELSE 'delivery_unconfirmed' END) x
  FROM teyza_agent_assist.cases c WHERE c.agent_uid=p_agent ORDER BY c.created_at DESC LIMIT 200) q),'[]'::jsonb)
 ELSE NULL END
$$;

CREATE FUNCTION teyza_agent_assist.native_case_claim(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE c teyza_agent_assist.cases%ROWTYPE; claim uuid:=gen_random_uuid();
BEGIN
 UPDATE teyza_agent_assist.cases SET attempts=attempts+1,claim_id=claim,claimed_at=clock_timestamp()
 WHERE token_hash=p_token AND attempts<5 AND owner_uid IS NULL AND challenge_id IS NOT NULL
 AND expires_at>clock_timestamp() AND (claim_id IS NULL OR claimed_at<clock_timestamp()-interval '45 seconds')
 AND teyza_agent_assist.native_agent_eligible(agent_uid)
 RETURNING * INTO c;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('id',c.id,'agentUid',c.agent_uid,'phoneHash',c.phone_hash,'claimId',claim,'challengeId',c.challenge_id,'details',c.details);
END $$;

CREATE FUNCTION teyza_agent_assist.native_case_release(p_id uuid,p_claim uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 UPDATE teyza_agent_assist.cases SET claim_id=NULL,claimed_at=NULL WHERE id=p_id AND claim_id=p_claim AND owner_uid IS NULL;
 RETURN FOUND;
END $$;

-- Opaque session tokens are stored only as hashes. Each OTP proof can mint
-- one session and cannot be used for another owner. Existing agent-session
-- functions remain unchanged.
CREATE FUNCTION teyza_agent_assist.native_owner_session_issue(p_uid text,p_proof uuid,p_version integer,p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF NOT teyza_agent_assist.native_owner_pending(p_uid) OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$'
 OR (p_proof IS NULL)=(p_version IS NULL) THEN RETURN false; END IF;
 IF p_proof IS NOT NULL THEN
  INSERT INTO teyza_agent_assist.native_sessions(token_hash,owner_uid,proof_id,expires_at)
  SELECT p_hash,b.uid,p.id,clock_timestamp()+interval '8 hours'
  FROM teyza_agent_assist.owner_bindings b JOIN teyza_agent_assist.owner_otp_proofs p USING(uid)
  WHERE b.uid=p_uid AND p.id=p_proof AND p.purpose IN ('initial_password','login')
  AND p.consumed_at IS NULL AND p.expires_at>clock_timestamp() ON CONFLICT DO NOTHING;
 ELSE
  INSERT INTO teyza_agent_assist.native_sessions(token_hash,owner_uid,credential_version,expires_at)
  SELECT p_hash,b.uid,c.version,clock_timestamp()+interval '8 hours'
  FROM teyza_agent_assist.owner_bindings b JOIN teyza_agent_assist.owner_credentials c USING(uid)
  WHERE b.uid=p_uid AND c.version=p_version AND c.phone_hash=b.phone_hash ON CONFLICT DO NOTHING;
 END IF;
 RETURN FOUND;
END $$;

CREATE FUNCTION teyza_agent_assist.native_owner_session_find(p_hash text)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT jsonb_build_object('kind','owner','uid',s.owner_uid,'proofId',s.proof_id,'credentialVersion',s.credential_version,'authTimeMs',extract(epoch FROM s.created_at)*1000)
 FROM teyza_agent_assist.native_sessions s JOIN teyza_agent_assist.owner_bindings b ON b.uid=s.owner_uid
 LEFT JOIN teyza_agent_assist.owner_credentials c ON c.uid=b.uid
 WHERE s.token_hash=p_hash AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
 AND teyza_agent_assist.native_owner_pending(b.uid)
 AND (s.proof_id IS NOT NULL OR (c.version=s.credential_version AND c.phone_hash=b.phone_hash))
$$;

CREATE FUNCTION teyza_agent_assist.native_owner_session_revoke(p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 UPDATE teyza_agent_assist.native_sessions SET revoked_at=clock_timestamp()
 WHERE token_hash=p_hash AND owner_uid IS NOT NULL AND revoked_at IS NULL;
 RETURN FOUND;
END $$;

CREATE FUNCTION teyza_agent_assist.native_owner_proof(p_uid text,p_proof uuid,p_purpose text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT teyza_agent_assist.native_owner_pending(p_uid) AND EXISTS(SELECT FROM teyza_agent_assist.owner_otp_proofs
 WHERE id=p_proof AND uid=p_uid AND purpose=p_purpose AND consumed_at IS NULL AND expires_at>clock_timestamp())
$$;

CREATE FUNCTION teyza_agent_assist.native_owner_binding(p_uid text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,teyza_registration,pg_temp AS $$
 SELECT jsonb_build_object('uid',b.uid,'phoneHash',b.phone_hash)
 FROM teyza_agent_assist.owner_bindings b WHERE b.uid=p_uid AND teyza_agent_assist.native_owner_pending(b.uid)
$$;

-- Read only the one Twilio-verified primary number tied to the exact
-- native intake; caller must compare its HMAC with the returned binding.
CREATE FUNCTION teyza_agent_assist.native_owner_phone(p_uid text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,teyza_registration,pg_temp AS $$
 SELECT CASE WHEN count(*)=1 THEN to_jsonb(min(p.phone)) ELSE NULL END
 FROM teyza_agent_assist.owner_bindings b JOIN teyza_registration.pilot_phone_challenges p USING(intake_id)
 WHERE b.uid=p_uid AND teyza_agent_assist.native_owner_pending(b.uid) AND p.state='verified'
 AND p.verification_provider='twilio' AND p.verification_purpose='primary'
$$;

CREATE FUNCTION teyza_agent_assist.native_owner_password_initial(p_uid text,p_proof uuid,p_hash text,p_algorithm text,p_salt text,p_password_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF NOT teyza_agent_assist.native_owner_pending(p_uid)
 OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_algorithm IS DISTINCT FROM 'scrypt-32768-8-3-v1'
 OR p_salt IS NULL OR p_salt !~ '^[0-9a-f]{32}$' OR p_password_hash IS NULL OR p_password_hash !~ '^[0-9a-f]{64}$'
 THEN RETURN false; END IF;
 PERFORM 1 FROM teyza_agent_assist.owner_bindings WHERE uid=p_uid AND phone_hash=p_hash AND state='verified_phone' FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT FROM teyza_agent_assist.owner_credentials WHERE uid=p_uid) THEN RETURN false; END IF;
 UPDATE teyza_agent_assist.owner_otp_proofs SET consumed_at=clock_timestamp()
 WHERE id=p_proof AND uid=p_uid AND purpose='initial_password' AND consumed_at IS NULL AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO teyza_agent_assist.owner_credentials(uid,phone_hash,algorithm,salt,hash)
 VALUES(p_uid,p_hash,p_algorithm,p_salt,p_password_hash);
 RETURN true;
END $$;

CREATE FUNCTION teyza_agent_assist.native_owner_login_attempt(p_hash text,p_source text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE n record;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_source IS NULL OR p_source !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(7348627,4);
 SELECT count(*) FILTER(WHERE phone_hash=p_hash) AS phone,count(*) FILTER(WHERE source_hash=p_source) AS source,count(*) AS total INTO n
 FROM teyza_agent_assist.login_attempts WHERE created_at>clock_timestamp()-interval '10 minutes';
 IF n.phone>=5 OR n.source>=20 OR n.total>=150 THEN RETURN false; END IF;
 INSERT INTO teyza_agent_assist.login_attempts(phone_hash,source_hash) VALUES(p_hash,p_source);
 RETURN true;
END $$;

CREATE FUNCTION teyza_agent_assist.native_owner_password_lookup(p_hash text)
RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT jsonb_build_object('uid',c.uid,'version',c.version,'stored',jsonb_build_object('algorithm',c.algorithm,'salt',c.salt,'hash',c.hash))
 FROM teyza_agent_assist.owner_credentials c JOIN teyza_agent_assist.owner_bindings b USING(uid,phone_hash)
 WHERE c.phone_hash=p_hash AND teyza_agent_assist.native_owner_pending(c.uid)
$$;

CREATE FUNCTION teyza_agent_assist.native_owner_login_otp_reserve(p_hash text,p_source text,p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE q uuid:=gen_random_uuid(); u text;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_source IS NULL OR p_source !~ '^[0-9a-f]{64}$'
 OR p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(7348627,5);
 IF (SELECT count(*) FROM teyza_agent_assist.owner_login_challenges WHERE created_at>clock_timestamp()-interval '24 hours')>=100
 OR (SELECT count(*) FROM teyza_agent_assist.owner_login_challenges WHERE phone_hash=p_hash AND created_at>clock_timestamp()-interval '24 hours')>=5
 OR (SELECT count(*) FROM teyza_agent_assist.owner_login_challenges WHERE source_hash=p_source AND created_at>clock_timestamp()-interval '10 minutes')>=10
 OR EXISTS(SELECT FROM teyza_agent_assist.owner_login_challenges WHERE phone_hash=p_hash AND created_at>clock_timestamp()-interval '2 minutes')
 THEN RETURN NULL; END IF;
 SELECT uid INTO u FROM teyza_agent_assist.owner_bindings WHERE phone_hash=p_hash AND teyza_agent_assist.native_owner_pending(uid);
 INSERT INTO teyza_agent_assist.owner_login_challenges(id,phone_hash,source_hash,token_hash,uid,expires_at)
 VALUES(q,p_hash,p_source,p_token,u,clock_timestamp()+interval '10 minutes');
 RETURN jsonb_build_object('id',q,'uid',u);
END $$;

CREATE FUNCTION teyza_agent_assist.native_owner_login_otp_sent(p_id uuid,p_challenge text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 IF p_challenge IS NULL OR p_challenge !~ '^VE[0-9a-fA-F]{32}$' THEN RETURN false; END IF;
 UPDATE teyza_agent_assist.owner_login_challenges SET challenge_id=p_challenge
 WHERE id=p_id AND challenge_id IS NULL AND uid IS NOT NULL AND consumed_at IS NULL AND expires_at>clock_timestamp()
 AND teyza_agent_assist.native_owner_pending(uid);
 RETURN FOUND;
END $$;

CREATE FUNCTION teyza_agent_assist.native_owner_login_otp_claim(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE r teyza_agent_assist.owner_login_challenges%ROWTYPE; q uuid:=gen_random_uuid();
BEGIN
 UPDATE teyza_agent_assist.owner_login_challenges SET attempts=attempts+1,claim_id=q,claimed_at=clock_timestamp()
 WHERE token_hash=p_token AND challenge_id IS NOT NULL AND consumed_at IS NULL AND attempts<5 AND expires_at>clock_timestamp()
 AND (claim_id IS NULL OR claimed_at<clock_timestamp()-interval '45 seconds') AND teyza_agent_assist.native_owner_pending(uid)
 RETURNING * INTO r;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('id',r.id,'claimId',q,'uid',r.uid,'phoneHash',r.phone_hash,'challengeId',r.challenge_id);
END $$;

CREATE FUNCTION teyza_agent_assist.native_owner_login_otp_release(p_id uuid,p_claim uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
BEGIN
 UPDATE teyza_agent_assist.owner_login_challenges SET claim_id=NULL,claimed_at=NULL
 WHERE id=p_id AND claim_id=p_claim AND consumed_at IS NULL;
 RETURN FOUND;
END $$;

CREATE FUNCTION teyza_agent_assist.native_owner_login_otp_consume(p_id uuid,p_claim uuid,p_uid text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE q uuid:=gen_random_uuid();
BEGIN
 UPDATE teyza_agent_assist.owner_login_challenges SET consumed_at=clock_timestamp()
 WHERE id=p_id AND claim_id=p_claim AND uid=p_uid AND challenge_id IS NOT NULL AND consumed_at IS NULL
 AND expires_at>clock_timestamp() AND claimed_at>clock_timestamp()-interval '45 seconds' AND teyza_agent_assist.native_owner_pending(uid);
 IF NOT FOUND THEN RETURN NULL; END IF;
 INSERT INTO teyza_agent_assist.owner_otp_proofs(id,uid,purpose,expires_at) VALUES(q,p_uid,'login',clock_timestamp()+interval '5 minutes');
 RETURN jsonb_build_object('proofId',q);
END $$;

REVOKE ALL ON FUNCTION
 teyza_agent_assist.native_owner_pending(text),
 teyza_agent_assist.native_case_create(uuid,text,text,text,text,jsonb),
 teyza_agent_assist.native_case_sent(uuid,text),
 teyza_agent_assist.native_case_list(text),
 teyza_agent_assist.native_case_claim(text),
 teyza_agent_assist.native_case_release(uuid,uuid),
 teyza_agent_assist.native_owner_session_issue(text,uuid,integer,text),
 teyza_agent_assist.native_owner_session_find(text),
 teyza_agent_assist.native_owner_session_revoke(text),
 teyza_agent_assist.native_owner_proof(text,uuid,text),
 teyza_agent_assist.native_owner_binding(text),
 teyza_agent_assist.native_owner_phone(text),
 teyza_agent_assist.native_owner_password_initial(text,uuid,text,text,text,text),
 teyza_agent_assist.native_owner_login_attempt(text,text),
 teyza_agent_assist.native_owner_password_lookup(text),
 teyza_agent_assist.native_owner_login_otp_reserve(text,text,text),
 teyza_agent_assist.native_owner_login_otp_sent(uuid,text),
 teyza_agent_assist.native_owner_login_otp_claim(text),
 teyza_agent_assist.native_owner_login_otp_release(uuid,uuid),
 teyza_agent_assist.native_owner_login_otp_consume(uuid,uuid,text)
FROM PUBLIC;
COMMIT;
