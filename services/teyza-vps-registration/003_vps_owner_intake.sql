-- Separate, private, provisional identity intake. No import from Google
-- Cloud, no canonical account creation, no existing account modifications,
-- no business registration approval or membership/entitlement changes.
DO $guard$
BEGIN
 IF current_database() <> 'teyza_staff' OR
    to_regclass('teyza_registration.applications') IS NULL OR
    to_regclass('teyza.accounts') IS NULL OR
    to_regclass('teyza.identity_links') IS NULL THEN
  RAISE EXCEPTION 'Expected permanent registration storage required';
 END IF;
END $guard$;

CREATE TABLE teyza_registration.owner_intake (
 intake_id uuid PRIMARY KEY,
 auth_project text NOT NULL CHECK (auth_project='business-lift-3c19c'),
 auth_uid text NOT NULL CHECK (auth_uid ~ '^[A-Za-z0-9_.:-]{1,128}$'),
 provider_id text NOT NULL CHECK (provider_id IN ('google.com','apple.com','facebook.com')),
 provider_subject text NOT NULL CHECK (provider_subject ~ '^[A-Za-z0-9_.:-]{1,128}$'),
 verified_email text NOT NULL CHECK (length(verified_email) BETWEEN 3 AND 254),
 declared_intent text NOT NULL CHECK (declared_intent IN ('new_business','existing_business','unsure')),
 state text NOT NULL DEFAULT 'pending_identity_review' CHECK (state='pending_identity_review'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(auth_project,auth_uid),
 UNIQUE(auth_project,provider_id,provider_subject)
);
REVOKE ALL ON TABLE teyza_registration.owner_intake FROM PUBLIC;
-- No grants, staff access, review-write function or public route are added.
-- A separate reviewed transaction must resolve the provisional identity
-- before any canonical owner mapping or application can be created.
