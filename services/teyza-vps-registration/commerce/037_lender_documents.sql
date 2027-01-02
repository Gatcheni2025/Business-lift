-- Private lender rental documents on the VPS PostgreSQL database.
-- Apply after a backup. Re-running is safe.
CREATE SCHEMA IF NOT EXISTS teyza_lender;
CREATE TABLE IF NOT EXISTS teyza_lender.documents (
  path text PRIMARY KEY,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS teyza_lender_documents_path_prefix
  ON teyza_lender.documents (path text_pattern_ops);
