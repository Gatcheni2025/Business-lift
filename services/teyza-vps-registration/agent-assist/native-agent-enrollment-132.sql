-- Independent root-controlled free onboarding admission; no payment/test flags.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
ALTER TABLE teyza_agent_assist.native_release_control ADD COLUMN agent_enrollment_enabled boolean NOT NULL DEFAULT false;
CREATE FUNCTION teyza_agent_assist.native_agent_enrollment_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT coalesce((SELECT agent_enrollment_enabled FROM teyza_agent_assist.native_release_control WHERE singleton),false)
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_agent_enrollment_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_agent_enrollment_ready() TO teyza_agent_native;
DO $$
DECLARE f regprocedure:='teyza_agent_assist.native_pilot_evidence_context(text)'::regprocedure;
 src text:=pg_get_functiondef(f);
 anchor constant text:='teyza_agent_assist.native_public_release_ready() AND c.details';
BEGIN
 IF array_length(string_to_array(src,anchor),1) IS DISTINCT FROM 2
 OR strpos(src,'native_owner_evidence_principal(p_hash)')=0
 OR strpos(src,'native_bound_intake(b.intake_id,b.uid)')=0
 OR strpos(src,'native_agent_eligible(c.agent_uid)')=0
 OR strpos(src,'native-owner-pilot-evidence-v1')=0
 THEN RAISE EXCEPTION 'Evidence binding differs'; END IF;
 EXECUTE replace(src,anchor,'(teyza_agent_assist.native_public_release_ready() OR teyza_agent_assist.native_agent_enrollment_ready()) AND c.details');
END $$;
DO $$ BEGIN
 IF teyza_agent_assist.native_agent_enrollment_ready()
 OR has_table_privilege('teyza_agent_native','teyza_agent_assist.native_release_control','INSERT,UPDATE,DELETE')
 OR has_table_privilege('teyza_agent_evidence_125','teyza_agent_assist.native_release_control','INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'Enrollment control isolation failed'; END IF;
END $$;
SET LOCAL ROLE teyza_agent_native;
DO $$ BEGIN
 IF teyza_agent_assist.native_agent_enrollment_ready() IS DISTINCT FROM false
 OR teyza_agent_assist.native_agent_eligible('invalid') THEN RAISE EXCEPTION 'Closed admission or agent denial failed'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE teyza_agent_evidence_125;
DO $$ BEGIN
 IF teyza_agent_assist.native_pilot_evidence_context(repeat('0',64)) IS NOT NULL THEN RAISE EXCEPTION 'Unauthenticated evidence accepted'; END IF;
END $$;
RESET ROLE;
COMMIT;
