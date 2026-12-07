-- Synthetic permanent staff schema for disposable CI only.
CREATE SCHEMA teyza;
CREATE TABLE teyza.accounts(id uuid PRIMARY KEY,email text,email_verified boolean,display_name text,status text,created_at timestamptz DEFAULT now());
CREATE TABLE teyza.identity_links(issuer text,subject text,account_id uuid REFERENCES teyza.accounts(id),created_at timestamptz DEFAULT now(),PRIMARY KEY(issuer,subject));
CREATE TABLE teyza.staff_credentials(account_id uuid PRIMARY KEY REFERENCES teyza.accounts(id),login_email text,salt bytea,password_hash bytea,enabled boolean);
CREATE TABLE teyza.staff_assignments(account_id uuid REFERENCES teyza.accounts(id),role text,province text,status text,PRIMARY KEY(account_id,role));
CREATE TABLE teyza.staff_sessions(account_id uuid REFERENCES teyza.accounts(id),token_hash bytea PRIMARY KEY,role text,province text,created_at timestamptz,last_activity_at timestamptz,activity_seq bigint,absolute_expires_at timestamptz);
CREATE TABLE teyza.app_business_registrations(registration_id text PRIMARY KEY,business_name text,province text,source text,status text,registered_at timestamptz,source_updated_at timestamptz);
CREATE TABLE teyza.app_registration_feed(singleton boolean PRIMARY KEY,connected boolean,last_synced_at timestamptz);
INSERT INTO teyza.app_registration_feed VALUES(true,false,NULL);
INSERT INTO teyza.accounts(id,email,email_verified,display_name,status) VALUES
 ('00000000-0000-4000-8000-000000000001','admin@example.invalid',true,'Example admin','active'),
 ('00000000-0000-4000-8000-000000000002','nbc@example.invalid',true,'Example NBC','active'),
 ('00000000-0000-4000-8000-000000000003','owner@example.invalid',true,'Example owner','active'),
 ('00000000-0000-4000-8000-000000000004','owner2@example.invalid',true,'Example owner 2','active');
INSERT INTO teyza.staff_credentials(account_id,login_email,enabled) VALUES
 ('00000000-0000-4000-8000-000000000001','admin@example.invalid',true),
 ('00000000-0000-4000-8000-000000000002','nbc@example.invalid',true);
INSERT INTO teyza.staff_assignments VALUES
 ('00000000-0000-4000-8000-000000000001','admin',NULL,'active'),
 ('00000000-0000-4000-8000-000000000002','nbc','KwaZulu-Natal','active');
INSERT INTO teyza.staff_sessions VALUES
 ('00000000-0000-4000-8000-000000000001',decode(repeat('11',32),'hex'),'admin',NULL,now(),now(),1,now()+interval '1 hour'),
 ('00000000-0000-4000-8000-000000000002',decode(repeat('22',32),'hex'),'nbc','KwaZulu-Natal',now(),now(),1,now()+interval '1 hour'),
 ('00000000-0000-4000-8000-000000000001',decode(repeat('33',32),'hex'),'admin',NULL,now(),now()-interval '6 minutes',1,now()+interval '1 hour');
INSERT INTO teyza.identity_links(issuer,subject,account_id) VALUES
 ('synthetic-google','subject-1','00000000-0000-4000-8000-000000000003'),
 ('synthetic-google','subject-2','00000000-0000-4000-8000-000000000004');

CREATE ROLE teyza_staff_app NOLOGIN;

-- CI-only replica of the confirmed VPS NBC voucher column/key contract.
-- No live vouchers or directory data are copied.
CREATE TABLE teyza.fixture_directory_places(place_id text PRIMARY KEY);
CREATE TABLE teyza.nbc_voucher_reservations (
 place_id text PRIMARY KEY REFERENCES teyza.fixture_directory_places(place_id),reference text NOT NULL UNIQUE,
 consultant uuid NOT NULL REFERENCES teyza.accounts(id),reserved_by uuid NOT NULL REFERENCES teyza.accounts(id),
 value_cents integer NOT NULL,months integer NOT NULL,reserved_at timestamptz NOT NULL DEFAULT now()
);
