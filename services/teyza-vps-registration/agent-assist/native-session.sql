-- Release 125 candidate: private, additive VPS session storage.
-- This migration does not grant access, change existing identities, or enable ingress.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_agent_assist;
CREATE TABLE teyza_agent_assist.native_sessions (
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 owner_uid text REFERENCES teyza_agent_assist.owner_bindings(uid),
 agent_uid text REFERENCES teyza_agent_assist.agent_profiles(auth_uid),
 proof_id uuid UNIQUE REFERENCES teyza_agent_assist.owner_otp_proofs(id),
 credential_version integer CHECK(credential_version>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 CHECK ((owner_uid IS NOT NULL) <> (agent_uid IS NOT NULL)),
 CHECK ((proof_id IS NOT NULL) <> (credential_version IS NOT NULL)),
 CHECK (agent_uid IS NULL OR proof_id IS NULL),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '8 hours 1 minute')
);
CREATE INDEX native_sessions_owner_idx ON teyza_agent_assist.native_sessions(owner_uid);
CREATE INDEX native_sessions_agent_idx ON teyza_agent_assist.native_sessions(agent_uid);
CREATE INDEX native_sessions_expiry_idx ON teyza_agent_assist.native_sessions(expires_at);
-- Only provision via independently verified staff authority and private setup.
-- This table does not itself approve anyone or assign a new agent UID.
CREATE TABLE teyza_agent_assist.native_agent_credentials (
 uid text PRIMARY KEY REFERENCES teyza_agent_assist.agent_profiles(auth_uid),
 algorithm text NOT NULL CHECK(algorithm='scrypt-32768-8-3-v1'),
 salt text NOT NULL CHECK(salt ~ '^[0-9a-f]{32}$'),
 hash text NOT NULL CHECK(hash ~ '^[0-9a-f]{64}$'),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 email_verified_at timestamptz NOT NULL,
 disabled_at timestamptz
);
REVOKE ALL ON teyza_agent_assist.native_sessions,teyza_agent_assist.native_agent_credentials FROM PUBLIC;
COMMIT;
