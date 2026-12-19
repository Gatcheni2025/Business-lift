-- Stage explicit release control only. Default closed; do not mark tests complete.
-- Existing pilot context fingerprint and cryptographic evidence boundary stay intact.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE teyza_agent_assist.native_release_control(
 singleton boolean PRIMARY KEY CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false,
 owner_flow_verified boolean NOT NULL DEFAULT false,
 whatsapp_fallback_verified boolean NOT NULL DEFAULT false,
 shop_verified boolean NOT NULL DEFAULT false,
 CHECK(NOT enabled OR (owner_flow_verified AND whatsapp_fallback_verified AND shop_verified))
);
INSERT INTO teyza_agent_assist.native_release_control(singleton) VALUES(true);
REVOKE ALL ON teyza_agent_assist.native_release_control FROM PUBLIC;
CREATE FUNCTION teyza_agent_assist.native_public_release_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT coalesce((SELECT enabled AND owner_flow_verified AND whatsapp_fallback_verified AND shop_verified
 FROM teyza_agent_assist.native_release_control WHERE singleton),false)
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_public_release_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_public_release_ready() TO teyza_agent_native;
-- Replace only pilot binding predicate, preserving every other condition and
-- the original evidence context hash. A full release still requires a
-- password-backed owner session, matching case, eligible agent and intake.
DO $$
DECLARE f regprocedure:='teyza_agent_assist.native_pilot_evidence_context(text)'::regprocedure;
 original text:=pg_get_functiondef(f); updated text;
 anchor constant text:=$x$ JOIN teyza_agent_assist.native_pilot_evidence_config cfg ON cfg.singleton AND cfg.agent_uid=c.agent_uid AND cfg.phone_hash=b.phone_hash AND cfg.expires_at>clock_timestamp()
$x$;
 where_anchor constant text:=$x$ WHERE b.uid=s->>'uid' AND b.intake_id::text=s->>'intakeId' AND b.phone_hash=c.phone_hash$x$;
 replacement constant text:=$x$ WHERE b.uid=s->>'uid' AND b.intake_id::text=s->>'intakeId' AND b.phone_hash=c.phone_hash
 AND (EXISTS(SELECT 1 FROM teyza_agent_assist.native_pilot_evidence_config cfg WHERE cfg.singleton AND cfg.agent_uid=c.agent_uid AND cfg.phone_hash=b.phone_hash AND cfg.expires_at>clock_timestamp())
 OR (teyza_agent_assist.native_public_release_ready() AND c.details->>'legalType'='individual'))$x$;
BEGIN
 IF array_length(string_to_array(original,anchor),1) IS DISTINCT FROM 2
 OR array_length(string_to_array(original,where_anchor),1) IS DISTINCT FROM 2
 OR strpos(original,'native_owner_evidence_principal(p_hash)')=0
 OR strpos(original,'native_bound_intake(b.intake_id,b.uid)')=0
 OR strpos(original,'native_agent_eligible(c.agent_uid)')=0
 OR strpos(original,'native-owner-pilot-evidence-v1')=0
 THEN RAISE EXCEPTION 'Existing evidence context differs'; END IF;
 updated:=replace(replace(original,anchor,''),where_anchor,replacement);
 EXECUTE updated;
END $$;
-- Check privilege metadata as the migration owner, then exercise restricted calls.
DO $$ BEGIN
 IF teyza_agent_assist.native_public_release_ready()
 OR has_table_privilege('teyza_agent_native','teyza_agent_assist.native_release_control','INSERT,UPDATE,DELETE')
 OR has_table_privilege('teyza_agent_evidence_125','teyza_agent_assist.native_release_control','INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'Native release control isolation failed'; END IF;
END $$;
SET LOCAL ROLE teyza_agent_native;
DO $$ BEGIN
 IF teyza_agent_assist.native_public_release_ready() IS DISTINCT FROM false THEN RAISE EXCEPTION 'Native release must stay closed'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE teyza_agent_evidence_125;
DO $$ BEGIN
 IF teyza_agent_assist.native_pilot_evidence_context(repeat('0',64)) IS NOT NULL THEN RAISE EXCEPTION 'Unauthenticated evidence context accepted'; END IF;
END $$;
RESET ROLE;
COMMIT;
