-- Teyza VPS platform. Apply after a PostgreSQL backup.
-- Existing commerce tables in this database are left unchanged.
CREATE SCHEMA IF NOT EXISTS teyza_platform;

CREATE TABLE IF NOT EXISTS teyza_platform.documents (
  path text PRIMARY KEY,
  collection text NOT NULL,
  doc_id text NOT NULL,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teyza_platform_documents_collection
  ON teyza_platform.documents (collection, doc_id);

CREATE TABLE IF NOT EXISTS teyza_platform.users (
  uid text PRIMARY KEY,
  email text,
  phone text,
  email_verified boolean NOT NULL DEFAULT false,
  phone_verified boolean NOT NULL DEFAULT false,
  disabled boolean NOT NULL DEFAULT false,
  display_name text,
  password_hash text,
  password_salt text,
  hash_algorithm text NOT NULL DEFAULT 'firebase-scrypt',
  firebase_uid text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS teyza_platform_users_email
  ON teyza_platform.users (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS teyza_platform_users_phone
  ON teyza_platform.users (phone) WHERE phone IS NOT NULL;

CREATE TABLE IF NOT EXISTS teyza_platform.sessions (
  id text PRIMARY KEY,
  uid text NOT NULL REFERENCES teyza_platform.users(uid),
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS teyza_platform.otp_challenges (
  id text PRIMARY KEY,
  destination text NOT NULL,
  channel text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS teyza_platform.files (
  object_path text PRIMARY KEY,
  content_type text,
  byte_size bigint NOT NULL,
  sha256 text NOT NULL,
  owner_uid text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS teyza_platform.jobs (
  id text PRIMARY KEY,
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued',
  run_after timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teyza_platform_jobs_due
  ON teyza_platform.jobs (status, run_after);

CREATE TABLE IF NOT EXISTS teyza_platform.import_runs (
  id text PRIMARY KEY,
  source text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  ok boolean
);
