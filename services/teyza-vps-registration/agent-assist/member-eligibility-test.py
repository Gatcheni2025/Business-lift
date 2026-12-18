#!/usr/bin/env python3
"""Run the actual view migration fragment on a disposable CI PostgreSQL DB."""
from pathlib import Path
import subprocess
ROOT=Path(__file__).parent
migration=(ROOT/'approval-payment-bridge.sql').read_text()
start=migration.index("DO $$\nDECLARE code text:=pg_get_viewdef")
end=migration.index("END $$;",start)+len("END $$;")
fragment=migration[start:end]
setup="""
BEGIN;
DO $$ BEGIN
 IF current_database()<>'agent_fixture' THEN RAISE EXCEPTION 'Fixture database required'; END IF;
END $$;
SET LOCAL search_path=pg_catalog,teyza_registration,pg_temp;
ALTER TABLE teyza_registration.owner_intake ALTER COLUMN verified_email DROP NOT NULL,
 ADD COLUMN auth_uid text, ADD COLUMN provider_id text;
UPDATE teyza_registration.owner_intake SET auth_uid='social-1',provider_id='google.com';
INSERT INTO teyza_registration.owner_intake(intake_id,verified_email,auth_uid,provider_id)
 VALUES('00000000-0000-0000-0000-000000000099',NULL,'phone-1','teyza.phone');
CREATE TABLE teyza_registration.memberships(intake_id uuid PRIMARY KEY,approved_at timestamptz);
INSERT INTO teyza_registration.memberships SELECT intake_id,now() FROM teyza_registration.owner_intake;
CREATE TABLE teyza_agent_assist.activation_consents(intake_id uuid,owner_uid text,billing_email text);
CREATE FUNCTION teyza_agent_assist.is_agent_membership(uuid) RETURNS boolean LANGUAGE sql AS $$
 SELECT $1='00000000-0000-0000-0000-000000000099'::uuid
$$;
CREATE VIEW teyza_registration.member_eligible AS
 SELECT m.intake_id,m.intake_id::text AS registration_id,o.verified_email,o.auth_uid
 FROM memberships m JOIN owner_intake o USING(intake_id)
 WHERE m.approved_at IS NOT NULL;
"""
checks="""
DO $$ BEGIN
 IF (SELECT count(*) FROM teyza_registration.member_eligible)<>1
 OR NOT EXISTS(SELECT FROM teyza_registration.member_eligible WHERE auth_uid='social-1' AND verified_email='fixture@example.invalid' AND collection_mode='direct_r0_first') THEN
  RAISE EXCEPTION 'Social eligibility changed or unconsented agent eligible';
 END IF;
END $$;
INSERT INTO teyza_agent_assist.activation_consents VALUES('00000000-0000-0000-0000-000000000099','phone-1','receipt@example.invalid');
DO $$ BEGIN
 IF (SELECT count(*) FROM teyza_registration.member_eligible)<>2
 OR NOT EXISTS(SELECT FROM teyza_registration.member_eligible WHERE auth_uid='phone-1' AND verified_email='receipt@example.invalid' AND collection_mode='agent_approval_first') THEN
  RAISE EXCEPTION 'Agent activation projection incorrect';
 END IF;
END $$;
UPDATE teyza_registration.memberships SET approved_at=NULL WHERE intake_id='00000000-0000-0000-0000-000000000099';
DO $$ BEGIN
 IF EXISTS(SELECT FROM teyza_registration.member_eligible WHERE auth_uid='phone-1') THEN RAISE EXCEPTION 'Unapproved phone eligible'; END IF;
END $$;
ROLLBACK;
SELECT 'Payment eligibility migration passed: direct preserved; approval and activation required.';
"""
subprocess.run(['psql','-h','127.0.0.1','-U','postgres','-d','agent_fixture','-X','-v','ON_ERROR_STOP=1','-f','-'],input=setup+fragment+checks,text=True,check=True)
