BEGIN;
SET LOCAL lock_timeout='4s';
SET LOCAL statement_timeout='20s';
CREATE SCHEMA trial181;
REVOKE ALL ON SCHEMA trial181 FROM PUBLIC;
CREATE TABLE trial181.pilot(
 intake uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE CASCADE,
 uid text NOT NULL UNIQUE, email text NOT NULL CHECK(email=lower(btrim(email)) AND length(email)<=254 AND email~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
 email_verified_at timestamptz NOT NULL,consented_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL, revoked boolean NOT NULL DEFAULT false,
 CHECK(expires_at>consented_at AND expires_at<=consented_at+interval '7 days'));
CREATE TABLE trial181.ledger(intake uuid PRIMARY KEY REFERENCES trial181.pilot(intake) ON DELETE CASCADE,
 payload jsonb NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<16384 AND
 NOT(payload ?| array['sale','paidAt','reference']) AND coalesce(payload->>'state','card_required') IN ('card_required','documents','review','trial','cancelled')));
CREATE TABLE trial181.cards(
 setup uuid PRIMARY KEY,intake uuid UNIQUE NOT NULL REFERENCES trial181.pilot(intake) ON DELETE CASCADE,
 ticket text UNIQUE NOT NULL,valid_until timestamptz NOT NULL,consent_ms bigint NOT NULL,
 started_at timestamptz,proof text UNIQUE,confirmed_at timestamptz,box text,revoked boolean NOT NULL DEFAULT false);
REVOKE ALL ON ALL TABLES IN SCHEMA trial181 FROM PUBLIC;
CREATE FUNCTION trial181.scoped(u text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT FROM trial181.pilot WHERE uid=u)
$$;
CREATE FUNCTION trial181.snapshot(u text,session_hash text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p trial181.pilot%ROWTYPE;ctx jsonb;rev text;agent text;
BEGIN
 SELECT * INTO p FROM trial181.pilot WHERE uid=u AND NOT revoked AND expires_at>clock_timestamp()
 AND consented_at<=clock_timestamp() AND email_verified_at<=clock_timestamp();
 IF NOT FOUND OR teyza_agent_assist.native_public_release_ready() IS DISTINCT FROM false THEN RETURN NULL; END IF;
 SELECT c.agent_uid INTO agent FROM teyza_agent_assist.owner_bindings b
 JOIN teyza_agent_assist.cases c ON c.id=b.case_id AND c.phone_hash=b.phone_hash AND c.owner_uid=b.uid
 WHERE b.uid=u AND b.intake_id=p.intake AND teyza_agent_assist.native_agent_eligible(c.agent_uid)
 AND teyza_agent_assist.native_bound_intake(b.intake_id,u)
 AND EXISTS(SELECT FROM teyza_agent_assist.owner_otp_proofs o WHERE o.uid=b.uid AND o.purpose='initial_password' AND o.consumed_at IS NOT NULL);
 IF agent IS NULL OR (teyza_agent_assist.native_owner_session_find(session_hash)->>'uid') IS DISTINCT FROM u THEN RETURN NULL; END IF;
 ctx:=teyza_agent_assist.native_free_owner_review_context(session_hash)->'result';
 IF ctx->>'state' IS DISTINCT FROM 'draft' OR ctx#>>'{details,legalType}' IS DISTINCT FROM 'individual' THEN RETURN NULL; END IF;
 SELECT encode(sha256(convert_to(string_agg(slot||':'||asset_id::text,',' ORDER BY slot),'UTF8')),'hex') INTO rev
 FROM teyza_registration.real_evidence_assets WHERE intake_id=p.intake AND context_hash=ctx->>'contextHash';
 RETURN jsonb_build_object('uid',u,'id',p.intake,'agentUid',agent,'details',ctx->'details','assets',ctx->'assets',
  'contextHash',ctx->>'contextHash','evidenceRevision',rev);
END $$;
CREATE FUNCTION trial181.issue(i uuid,u text,s uuid,h text,ms bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF h!~'^[0-9a-f]{64}$' OR abs(extract(epoch FROM clock_timestamp())*1000-ms)>600000 THEN RETURN false; END IF;
 INSERT INTO trial181.cards(setup,intake,ticket,valid_until,consent_ms)
 SELECT s,i,h,least(expires_at,clock_timestamp()+interval '10 minutes'),ms FROM trial181.pilot
 WHERE uid=u AND intake=i AND NOT revoked AND expires_at>clock_timestamp() AND email_verified_at<=clock_timestamp() AND consented_at<=clock_timestamp()
 ON CONFLICT(setup) DO UPDATE SET ticket=excluded.ticket,valid_until=excluded.valid_until
 WHERE cards.intake=i AND cards.started_at IS NULL AND NOT cards.revoked;
 RETURN FOUND;
END $$;
CREATE FUNCTION trial181.card_start(h text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE val jsonb;
BEGIN
 UPDATE trial181.cards c SET started_at=clock_timestamp() FROM trial181.pilot p,trial181.ledger l
 WHERE c.ticket=h AND c.intake=p.intake AND l.intake=c.intake AND l.payload->>'state'='card_required'
 AND l.payload->>'setup'=c.setup::text AND l.payload->>'terms'='za-agent-181-72h-99-v1'
 AND NOT p.revoked AND NOT c.revoked AND p.expires_at>clock_timestamp() AND c.valid_until>clock_timestamp() AND c.started_at IS NULL
 RETURNING jsonb_build_object('setup',c.setup,'email',p.email) INTO val;
 RETURN val;
END $$;
CREATE FUNCTION trial181.card_access(s uuid,h text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE trial181.cards SET proof=h WHERE setup=s AND proof IS NULL AND h~'^[a-f0-9]{64}$' AND NOT revoked AND started_at IS NOT NULL AND valid_until>clock_timestamp();
 RETURN FOUND;
END $$;
CREATE FUNCTION trial181.card_binding(h text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('setup',c.setup,'email',p.email,'consentedAt',c.consent_ms,'complete',c.confirmed_at IS NOT NULL)
 FROM trial181.cards c JOIN trial181.pilot p USING(intake) WHERE proof=h AND NOT c.revoked AND NOT p.revoked AND p.expires_at>now()
$$;
CREATE FUNCTION trial181.card_finish(s uuid,h text,at_time timestamptz,token_box text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 UPDATE trial181.cards c SET box=token_box,confirmed_at=greatest(at_time,to_timestamp(c.consent_ms/1000.0))
 FROM trial181.pilot p WHERE c.setup=s AND proof=h AND c.intake=p.intake AND c.confirmed_at IS NULL AND NOT c.revoked AND NOT p.revoked
 AND at_time BETWEEN c.started_at-interval '1 second' AND c.valid_until AND p.expires_at>clock_timestamp() AND length(token_box) BETWEEN 40 AND 2048;
 RETURN FOUND;
END $$;
CREATE FUNCTION trial181.status(s uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('setup',s,'uid',p.uid,'intake',p.intake,'at',floor(extract(epoch FROM c.confirmed_at)*1000)::bigint)
 FROM trial181.cards c JOIN trial181.pilot p USING(intake) WHERE c.setup=s AND NOT c.revoked AND NOT p.revoked AND p.expires_at>now() AND c.confirmed_at IS NOT NULL AND c.box IS NOT NULL
$$;
CREATE FUNCTION trial181.cancel(s uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN UPDATE trial181.cards SET revoked=true,box=NULL WHERE setup=s;RETURN FOUND;END $$;
CREATE FUNCTION trial181.nearby(i uuid,lat float8,lon float8) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE rows_found jsonb;
BEGIN
 IF NOT EXISTS(SELECT FROM trial181.pilot WHERE intake=i AND NOT revoked AND expires_at>clock_timestamp()) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(7348627,181);
 WITH candidates AS (
 SELECT a.record#>>'{business,name}' AS name, c.directory_place_id AS place,
 CASE WHEN jsonb_typeof(a.record#>'{location,latitude}')='number' THEN (a.record#>>'{location,latitude}')::float8 END AS y,
 CASE WHEN jsonb_typeof(a.record#>'{location,longitude}')='number' THEN (a.record#>>'{location,longitude}')::float8 END AS x,
 EXISTS(SELECT FROM teyza_registration.public_final_submissions f
 JOIN teyza_registration.pilot_phone_challenges prev ON prev.intake_id=f.intake_id AND prev.state='verified' AND prev.verification_purpose='primary'
 JOIN teyza_registration.pilot_phone_challenges cur ON cur.intake_id=i AND cur.phone=prev.phone AND cur.state='verified' AND cur.verification_purpose='primary'
 WHERE f.registration_id=a.registration_id AND prev.verified_at IS NOT NULL AND cur.verified_at IS NOT NULL) AS same_owner,false AS pending
 FROM teyza_registration.applications a LEFT JOIN teyza_registration.approved_claims c ON c.registration_id=a.registration_id
 WHERE a.status='approved'
 UNION ALL
 SELECT ca.details->>'name',NULL,(l.payload#>>'{declaration,premises,latitude}')::float8,
 (l.payload#>>'{declaration,premises,longitude}')::float8,false,true FROM trial181.ledger l
 JOIN teyza_agent_assist.owner_bindings ob ON ob.intake_id=l.intake JOIN teyza_agent_assist.cases ca ON ca.id=ob.case_id
 WHERE l.intake<>i AND l.payload->>'state'='trial'
 ), ranked AS (
 SELECT *,CASE WHEN y IS NULL OR x IS NULL THEN 999999 ELSE
  12742000*asin(sqrt(least(1,power(sin(radians(y-lat)/2),2)+cos(radians(lat))*cos(radians(y))*power(sin(radians(x-lon)/2),2)))) END AS metres FROM candidates
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('name',name,'placeId',place,'ownerMatch',same_owner,'pending',pending,'metres',metres)),'[]'::jsonb)
 INTO rows_found FROM ranked WHERE metres<=1000 OR metres=999999;
 RETURN rows_found;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA trial181 FROM PUBLIC;
GRANT USAGE ON SCHEMA trial181 TO teyza_agent_native,teyza_registration_payment;
GRANT SELECT,INSERT,UPDATE ON trial181.ledger TO teyza_agent_native;
GRANT EXECUTE ON FUNCTION trial181.nearby(uuid,float8,float8),trial181.scoped(text),trial181.snapshot(text,text),trial181.issue(uuid,text,uuid,text,bigint),trial181.status(uuid),trial181.cancel(uuid) TO teyza_agent_native;
GRANT EXECUTE ON FUNCTION trial181.card_start(text),trial181.card_access(uuid,text),trial181.card_binding(text),trial181.card_finish(uuid,text,timestamptz,text) TO teyza_registration_payment;
COMMIT;
