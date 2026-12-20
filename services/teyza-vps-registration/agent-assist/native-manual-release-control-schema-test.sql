\set ON_ERROR_STOP on
-- Disposable CI database; reproduce only the existing release-control table.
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
\ir native-manual-release-control.sql
BEGIN;
DO $$ BEGIN
 IF teyza_agent_assist.native_public_release_ready() THEN RAISE EXCEPTION 'Unexpected open release'; END IF;
 BEGIN
 UPDATE teyza_agent_assist.native_release_control SET enabled=true,manual_sms_fallback_verified=true;
 RAISE EXCEPTION 'Incomplete owner/shop checks bypassed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
 UPDATE teyza_agent_assist.native_release_control SET enabled=true,owner_flow_verified=true,shop_verified=true;
 RAISE EXCEPTION 'Both delivery checks bypassed';
 EXCEPTION WHEN check_violation THEN NULL; END;
 UPDATE teyza_agent_assist.native_release_control SET enabled=true,owner_flow_verified=true,shop_verified=true,manual_sms_fallback_verified=true;
 IF NOT teyza_agent_assist.native_public_release_ready() OR EXISTS(SELECT 1 FROM teyza_agent_assist.native_release_control WHERE whatsapp_fallback_verified) THEN RAISE EXCEPTION 'Manual path incorrectly requires or marks automatic fallback'; END IF;
END $$;
ROLLBACK;
DROP FUNCTION teyza_agent_assist.native_public_release_ready();
DROP TABLE teyza_agent_assist.native_release_control;
