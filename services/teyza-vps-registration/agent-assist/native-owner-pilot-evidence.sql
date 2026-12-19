BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='25s';
DO $$
BEGIN
 IF md5(pg_get_functiondef('teyza_agent_assist.native_owner_evidence_principal(text)'::regprocedure))<>'b4d73d72e4035ed6007e24d3aa5c8ec2'
 OR md5(pg_get_functiondef('teyza_agent_assist.native_bound_intake(uuid,text)'::regprocedure))<>'1fd7eabda6248c22fff74a0ff659597f'
 OR md5(pg_get_functiondef('teyza_registration.real_capture_purge_expired()'::regprocedure))<>'427ccf056663848de7ebfd349da47863'
 THEN RAISE EXCEPTION 'Unexpected live owner/evidence/retention contract'; END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='teyza_agent_evidence_125') THEN RAISE EXCEPTION 'Evidence role already exists'; END IF;
END $$;
CREATE ROLE teyza_agent_evidence_125 LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 3;
GRANT CONNECT ON DATABASE teyza_staff TO teyza_agent_evidence_125;
GRANT USAGE ON SCHEMA teyza_agent_assist TO teyza_agent_evidence_125;
CREATE TABLE teyza_agent_assist.native_pilot_evidence_config (
 singleton boolean PRIMARY KEY CHECK(singleton),
 agent_uid text NOT NULL CHECK(agent_uid ~ '^teyza-native-agent-[0-9a-f-]{36}$'),
 phone_hash text NOT NULL CHECK(phone_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL
);
CREATE TABLE teyza_agent_assist.native_pilot_evidence_packets (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.real_capture_permits(intake_id) ON DELETE CASCADE,
 context_hash text NOT NULL CHECK(context_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON teyza_agent_assist.native_pilot_evidence_config,teyza_agent_assist.native_pilot_evidence_packets FROM PUBLIC;
-- Only an active native owner session, verified phone, password setup, exact
-- agent/case/phone and the original restricted pilot expiry can access evidence.
CREATE FUNCTION teyza_agent_assist.native_pilot_evidence_context(p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_agent_assist,teyza_registration,pg_temp AS $$
DECLARE s jsonb; who uuid; ctx text; legal text; saved jsonb;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' THEN RETURN NULL; END IF;
 s:=teyza_agent_assist.native_owner_evidence_principal(p_hash);
 IF s->>'kind' IS DISTINCT FROM 'owner' THEN RETURN NULL; END IF;
 SELECT b.intake_id,encode(sha256(convert_to(jsonb_build_array('native-owner-pilot-evidence-v1',b.intake_id,c.id,c.details)::text,'UTF8')),'hex'),c.details->>'legalType'
 INTO who,ctx,legal
 FROM teyza_agent_assist.owner_bindings b
 JOIN teyza_agent_assist.cases c ON c.id=b.case_id
 JOIN teyza_agent_assist.native_pilot_evidence_config cfg ON cfg.singleton AND cfg.agent_uid=c.agent_uid AND cfg.phone_hash=b.phone_hash AND cfg.expires_at>clock_timestamp()
 JOIN teyza_registration.owner_intake o ON o.intake_id=b.intake_id
 JOIN teyza_agent_assist.owner_credentials k ON k.uid=b.uid AND k.phone_hash=b.phone_hash
 WHERE b.uid=s->>'uid' AND b.intake_id::text=s->>'intakeId' AND b.phone_hash=c.phone_hash
 AND o.state='pending_identity_review' AND o.canonical_owner_id IS NULL AND teyza_agent_assist.native_bound_intake(b.intake_id,b.uid)
 AND teyza_agent_assist.native_agent_eligible(c.agent_uid);
 IF who IS NULL OR legal NOT IN ('company','individual') THEN RETURN NULL; END IF;
 -- Do not attach test evidence to a pre-existing or submitted review.
 IF EXISTS(SELECT FROM teyza_registration.real_review_requests WHERE intake_id=who)
 OR EXISTS(SELECT FROM teyza_registration.real_business_attestations WHERE intake_id=who)
 OR EXISTS(SELECT FROM teyza_registration.real_capture_permits p WHERE p.intake_id=who
  AND NOT EXISTS(SELECT FROM teyza_agent_assist.native_pilot_evidence_packets n WHERE n.intake_id=who AND n.context_hash=ctx AND p.expires_at>clock_timestamp()))
 THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('slot',a.slot,'kind',a.kind) ORDER BY a.slot),'[]'::jsonb) INTO saved
 FROM teyza_registration.real_evidence_assets a JOIN teyza_agent_assist.native_pilot_evidence_packets n USING(intake_id)
 WHERE a.intake_id=who AND a.context_hash=ctx AND n.context_hash=ctx;
 RETURN jsonb_build_object('intakeId',who,'contextHash',ctx,'legalType',legal,'assets',saved);
END $$;
CREATE FUNCTION teyza_agent_assist.native_pilot_evidence_save(p_hash text,p_context text,p_asset uuid,p_slot text,p_kind text,p_iv bytea,p_tag bytea,p_cipher bytea,p_consent boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_agent_assist,teyza_registration,pg_temp AS $$
DECLARE g jsonb; who uuid; n timestamptz;
BEGIN
 IF p_consent IS DISTINCT FROM true OR p_asset IS NULL OR p_context IS NULL OR p_iv IS NULL OR p_tag IS NULL OR p_cipher IS NULL
 OR octet_length(p_iv)<>12 OR octet_length(p_tag)<>16 OR octet_length(p_cipher) NOT BETWEEN 5 AND 10485760
 OR NOT coalesce((p_slot='selfie' AND p_kind='selfie') OR (p_slot='frontage' AND p_kind='shop_front') OR (p_slot='legal' AND p_kind IN ('id','passport')),false)
 THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 g:=teyza_agent_assist.native_pilot_evidence_context(p_hash);
 IF g IS NULL OR g->>'contextHash' IS DISTINCT FROM p_context THEN RETURN false; END IF;
 who:=(g->>'intakeId')::uuid;
 IF NOT EXISTS(SELECT FROM teyza_agent_assist.native_pilot_evidence_packets WHERE intake_id=who) THEN
  n:=clock_timestamp();
  INSERT INTO teyza_registration.real_capture_permits(intake_id,permit_id,reviewer_id,granted_at,expires_at,auto_issued)
  VALUES(who,gen_random_uuid(),NULL,n,n+interval '7 days',true);
  INSERT INTO teyza_agent_assist.native_pilot_evidence_packets(intake_id,context_hash) VALUES(who,p_context);
 END IF;
 INSERT INTO teyza_registration.real_evidence_assets(intake_id,slot,asset_id,context_hash,kind,iv,auth_tag,ciphertext,key_version)
 VALUES(who,p_slot,p_asset,p_context,p_kind,p_iv,p_tag,p_cipher,1)
 ON CONFLICT(intake_id,slot) DO UPDATE SET asset_id=EXCLUDED.asset_id,context_hash=EXCLUDED.context_hash,kind=EXCLUDED.kind,
 iv=EXCLUDED.iv,auth_tag=EXCLUDED.auth_tag,ciphertext=EXCLUDED.ciphertext,key_version=1,recorded_at=clock_timestamp();
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_pilot_evidence_context(text),
 teyza_agent_assist.native_pilot_evidence_save(text,text,uuid,text,text,bytea,bytea,bytea,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_pilot_evidence_context(text),
 teyza_agent_assist.native_pilot_evidence_save(text,text,uuid,text,text,bytea,bytea,bytea,boolean) TO teyza_agent_evidence_125;
COMMIT;
