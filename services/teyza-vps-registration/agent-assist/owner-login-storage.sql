-- Additive upgrade to the six installed private tables. No grants.
BEGIN;
SET LOCAL search_path=teyza_agent_assist,pg_catalog;
CREATE TABLE owner_login_challenges (
 id uuid PRIMARY KEY,
 phone_hash text NOT NULL CHECK(phone_hash ~ '^[0-9a-f]{64}$'),
 source_hash text NOT NULL CHECK(source_hash ~ '^[0-9a-f]{64}$'),
 token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 uid text,
 challenge_id text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 claim_id uuid,
 claimed_at timestamptz,
 consumed_at timestamptz,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '11 minutes'),
 CHECK(challenge_id IS NULL OR uid IS NOT NULL),
 FOREIGN KEY(uid,phone_hash) REFERENCES owner_bindings(uid,phone_hash)
);
CREATE INDEX owner_login_challenges_phone_time ON owner_login_challenges(phone_hash,created_at DESC);
CREATE INDEX owner_login_challenges_source_time ON owner_login_challenges(source_hash,created_at DESC);
REVOKE ALL ON owner_login_challenges FROM PUBLIC;
COMMIT;
