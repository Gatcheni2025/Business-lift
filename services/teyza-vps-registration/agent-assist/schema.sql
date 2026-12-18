-- Additive, private staging schema. Does not change any existing registration,
-- identity, membership, payment, or publication table. No runtime grants.
BEGIN;
CREATE SCHEMA teyza_agent_assist;
REVOKE ALL ON SCHEMA teyza_agent_assist FROM PUBLIC;
SET LOCAL search_path=pg_catalog,teyza_agent_assist;
CREATE TABLE agent_profiles (
 id uuid PRIMARY KEY,
 name text NOT NULL CHECK(length(name) BETWEEN 2 AND 160),
 email text NOT NULL UNIQUE CHECK(email=lower(btrim(email)) AND length(email)<=254),
 phone_hash text NOT NULL UNIQUE CHECK(phone_hash ~ '^[0-9a-f]{64}$'),
 last4 text NOT NULL CHECK(last4 ~ '^[0-9]{4}$'),
 province text NOT NULL,
 area text NOT NULL,
 created_by text NOT NULL,
 auth_uid text UNIQUE,
 state text NOT NULL DEFAULT 'awaiting_password_setup'
  CHECK(state IN ('awaiting_password_setup','approved','suspended')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(state<>'approved' OR auth_uid IS NOT NULL)
);
CREATE TABLE cases (
 id uuid PRIMARY KEY,
 agent_uid text NOT NULL REFERENCES agent_profiles(auth_uid),
 phone_hash text NOT NULL CHECK(phone_hash ~ '^[0-9a-f]{64}$'),
 last4 text NOT NULL CHECK(last4 ~ '^[0-9]{4}$'),
 token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 details jsonb NOT NULL CHECK(jsonb_typeof(details)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 challenge_id text UNIQUE,
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 claim_id uuid,
 claimed_at timestamptz,
 owner_uid text,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '11 minutes'),
 UNIQUE(id,phone_hash),
 CHECK(owner_uid IS NULL OR (owner_uid<>agent_uid AND challenge_id IS NOT NULL))
);
CREATE INDEX cases_phone_time ON cases(phone_hash,created_at DESC);
CREATE INDEX cases_agent_time ON cases(agent_uid,created_at DESC);
-- Verified phone identities are explicitly bound once. A phone hash or email
-- by itself is not an authentication credential or evidence of ownership.
CREATE TABLE owner_bindings (
 uid text PRIMARY KEY CHECK(uid ~ '^[A-Za-z0-9_.:-]{1,128}$'),
 phone_hash text NOT NULL UNIQUE CHECK(phone_hash ~ '^[0-9a-f]{64}$'),
 case_id uuid NOT NULL UNIQUE REFERENCES cases(id),
 intake_id uuid UNIQUE REFERENCES teyza_registration.owner_intake(intake_id),
 state text NOT NULL DEFAULT 'verified_phone' CHECK(state IN ('verified_phone','disabled')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(uid,phone_hash),
 FOREIGN KEY(case_id,phone_hash) REFERENCES cases(id,phone_hash)
);
CREATE TABLE owner_otp_proofs (
 id uuid PRIMARY KEY,
 uid text NOT NULL REFERENCES owner_bindings(uid),
 purpose text NOT NULL CHECK(purpose IN ('initial_password','login','recovery')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '5 minutes')
);
CREATE TABLE owner_credentials (
 uid text PRIMARY KEY,
 phone_hash text NOT NULL UNIQUE,
 algorithm text NOT NULL CHECK(algorithm='scrypt-32768-8-3-v1'),
 salt text NOT NULL CHECK(salt ~ '^[0-9a-f]{32}$'),
 hash text NOT NULL CHECK(hash ~ '^[0-9a-f]{64}$'),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(uid,phone_hash) REFERENCES owner_bindings(uid,phone_hash)
);
CREATE TABLE login_attempts (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 phone_hash text NOT NULL CHECK(phone_hash ~ '^[0-9a-f]{64}$'),
 source_hash text NOT NULL CHECK(source_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX login_phone_time ON login_attempts(phone_hash,created_at DESC);
CREATE INDEX login_source_time ON login_attempts(source_hash,created_at DESC);
REVOKE ALL ON ALL TABLES IN SCHEMA teyza_agent_assist FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA teyza_agent_assist FROM PUBLIC;
COMMIT;
