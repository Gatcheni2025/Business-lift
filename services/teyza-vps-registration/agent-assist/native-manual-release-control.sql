-- Allow a verified manual route instead of verified automatic fallback.
-- All admission, owner and shop checks remain required. No flag is set true.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
LOCK TABLE teyza_agent_assist.native_release_control IN ACCESS EXCLUSIVE MODE;
DO $$
DECLARE constraint_name text; n integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM teyza_agent_assist.native_release_control WHERE singleton AND NOT enabled AND NOT owner_flow_verified AND NOT whatsapp_fallback_verified AND NOT shop_verified) THEN
   RAISE EXCEPTION 'Expected closed unverified release';
 END IF;
 SELECT count(*),min(conname) INTO n,constraint_name FROM pg_constraint
 WHERE conrelid='teyza_agent_assist.native_release_control'::regclass AND contype='c'
 AND regexp_replace(pg_get_constraintdef(oid),'[[:space:]()]','','g')='CHECKNOTenabledORowner_flow_verifiedANDwhatsapp_fallback_verifiedANDshop_verified';
 IF n<>1 THEN RAISE EXCEPTION 'Existing release constraint differs'; END IF;
 EXECUTE format('ALTER TABLE teyza_agent_assist.native_release_control DROP CONSTRAINT %I',constraint_name);
END $$;
ALTER TABLE teyza_agent_assist.native_release_control ADD COLUMN manual_sms_fallback_verified boolean NOT NULL DEFAULT false;
ALTER TABLE teyza_agent_assist.native_release_control ADD CONSTRAINT native_release_verified_paths CHECK(NOT enabled OR (owner_flow_verified AND (whatsapp_fallback_verified OR manual_sms_fallback_verified) AND shop_verified));
CREATE OR REPLACE FUNCTION teyza_agent_assist.native_public_release_ready()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 SELECT coalesce((SELECT enabled AND owner_flow_verified AND (whatsapp_fallback_verified OR manual_sms_fallback_verified) AND shop_verified
 FROM teyza_agent_assist.native_release_control WHERE singleton),false)
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_public_release_ready() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_public_release_ready() TO teyza_agent_native;
DO $$ BEGIN
 IF teyza_agent_assist.native_public_release_ready()
 OR has_table_privilege('teyza_agent_native','teyza_agent_assist.native_release_control','INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'Release isolation failed'; END IF;
END $$;
COMMIT;
