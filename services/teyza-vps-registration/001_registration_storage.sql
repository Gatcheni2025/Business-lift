-- Additive migration, deliberately inaccessible to application roles until
-- separately reviewed least-privilege grants. Run with psql -1 ON_ERROR_STOP=1.
-- No existing staff, directory, legacy feed, payment or email table is modified.
DO $guard$
BEGIN
 IF current_database() <> 'teyza_staff' THEN
  RAISE EXCEPTION 'Registration storage belongs in teyza_staff';
 END IF;
 IF to_regclass('teyza.accounts') IS NULL OR
    to_regclass('teyza.identity_links') IS NULL OR
    to_regclass('teyza.staff_sessions') IS NULL OR
    to_regclass('teyza.staff_credentials') IS NULL OR
    to_regclass('teyza.staff_assignments') IS NULL OR
    to_regclass('teyza.app_business_registrations') IS NULL OR
    to_regclass('teyza.app_registration_feed') IS NULL THEN
  RAISE EXCEPTION 'Expected permanent staff schema not found';
 END IF;
END $guard$;

CREATE SCHEMA teyza_registration;
REVOKE ALL ON SCHEMA teyza_registration FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA teyza_registration REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA teyza_registration REVOKE ALL ON TABLES FROM PUBLIC;

CREATE TABLE teyza_registration.applications (
 registration_id text PRIMARY KEY CHECK (registration_id ~ '^[A-Za-z0-9_.:-]{1,160}$'),
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK (revision >= 1),
 evidence_revision integer NOT NULL CHECK (evidence_revision >= 1),
 status text NOT NULL CHECK (status IN ('draft','pending_review','needs_correction','rejected','approved')),
 source text NOT NULL DEFAULT 'unknown' CHECK (source IN ('self_registered','nbc_referral','unknown')),
 consultant_id uuid REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 submitted_at timestamptz,
 record jsonb NOT NULL,
 CHECK (jsonb_typeof(record)='object'),
 CHECK ((record->>'id') IS NOT DISTINCT FROM registration_id),
 CHECK ((record->>'ownerId') IS NOT DISTINCT FROM owner_id::text),
 CHECK ((record->>'revision') IS NOT DISTINCT FROM revision::text),
 CHECK ((record->>'evidenceRevision') IS NOT DISTINCT FROM evidence_revision::text),
 CHECK ((record->>'status') IS NOT DISTINCT FROM status),
 CHECK (source <> 'nbc_referral' OR consultant_id IS NOT NULL),
 CHECK (status='draft' OR submitted_at IS NOT NULL),
 CHECK (status <> 'approved' OR (
   jsonb_typeof(record->'approval')='object' AND
   (record#>>'{approval,evidenceRevision}') IS NOT DISTINCT FROM evidence_revision::text
 ))
);
CREATE INDEX registration_review_queue ON teyza_registration.applications (status, submitted_at DESC, registration_id)
 WHERE submitted_at IS NOT NULL;
CREATE INDEX registration_owner_lookup ON teyza_registration.applications (owner_id, updated_at DESC);

-- Private object metadata only. No ID images, selfie bytes, OTP or card
-- credentials stored in this database table. The storage adapter owns the
-- encrypted object and checks owner, business, revision, kind and scan.
CREATE TABLE teyza_registration.private_evidence (
 asset_id text PRIMARY KEY CHECK (asset_id ~ '^[A-Za-z0-9_.:-]{1,160}$'),
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 evidence_revision integer NOT NULL CHECK (evidence_revision>=1),
 kind text NOT NULL CHECK (kind IN ('selfie','shop_front','company_registration','id','passport')),
 object_ref text NOT NULL UNIQUE,
 mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png')),
 bytes integer NOT NULL CHECK (bytes BETWEEN 1 AND 10485760),
 scan_state text NOT NULL CHECK (scan_state IN ('pending','accepted','rejected')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE teyza_registration.review_audit (
 audit_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 revision integer NOT NULL,
 decision text NOT NULL CHECK (decision IN ('approve','needs_correction','reject')),
 review_checks jsonb NOT NULL CHECK (jsonb_typeof(review_checks)='object'),
 reason text,
 happened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(registration_id,revision)
);
CREATE TABLE teyza_registration.approved_claims (
 registration_id text PRIMARY KEY REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 directory_place_id text UNIQUE CHECK (directory_place_id IS NULL OR directory_place_id ~ '^ovt_[a-f0-9]{64}$'),
 identity_key text NOT NULL UNIQUE CHECK (identity_key ~ '^[a-f0-9]{64}$'),
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE teyza_registration.consumed_vouchers (
 reservation_id text PRIMARY KEY,
 registration_id text NOT NULL UNIQUE REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 consumed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Events are held until the independently accepted billing and messaging
-- workers are connected. There is deliberately no dispatch mechanism.
CREATE TABLE teyza_registration.outbox (
 event_key text PRIMARY KEY,
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 kind text NOT NULL CHECK (kind IN ('activate_listing_after_approval','welcome_email','welcome_whatsapp')),
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
 state text NOT NULL DEFAULT 'held' CHECK (state='held'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Exact session predicate from the deployed app_registration_dashboard,
-- including credential revocation, role, province, email and both expiries.
-- Must be invoked in the same transaction as review, with row locks retained.
CREATE FUNCTION teyza_registration.active_admin(p_token bytea)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp
AS $fn$
DECLARE who uuid;
BEGIN
 SELECT s.account_id INTO who FROM teyza.staff_sessions s
 JOIN teyza.staff_credentials c ON c.account_id=s.account_id
 JOIN teyza.accounts a ON a.id=c.account_id
 JOIN teyza.staff_assignments f ON f.account_id=s.account_id
 WHERE s.token_hash=p_token AND s.role=f.role
 AND s.province IS NOT DISTINCT FROM f.province
 AND f.role='admin' AND f.status='active' AND c.enabled
 AND a.status='active' AND a.email_verified
 AND lower(btrim(a.email))=c.login_email
 AND s.absolute_expires_at>statement_timestamp()
 AND s.last_activity_at>statement_timestamp()-interval '5 minutes'
 FOR UPDATE OF s,c,a,f;
 RETURN who;
END $fn$;

-- Separate, truthful queue for new VPS applications. The old app dashboard
-- remains disconnected until historical reconciliation and live sync.
-- No owner email, telephone, selfie, ID, voucher or payment proof is returned.
CREATE FUNCTION teyza_registration.admin_queue(p_token bytea,p_filter text,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp
AS $fn$
DECLARE who uuid; result jsonb; counts jsonb; total bigint;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403,'error','Active Administrator session required.'); END IF;
 IF p_filter IS NULL OR p_filter NOT IN ('all','pending_review','needs_correction','approved','rejected')
    OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 THEN
  RETURN jsonb_build_object('status',400,'error','Invalid review filter or page.');
 END IF;
 WITH filtered AS (
  SELECT registration_id,revision,status,source,submitted_at,
   record#>>'{business,name}' AS business_name,
   record#>>'{business,province}' AS province,
   record#>>'{business,businessType}' AS business_type,
   record#>>'{location,area}' AS area,
   record#>>'{plan,mode}' AS billing_path
  FROM teyza_registration.applications
  WHERE submitted_at IS NOT NULL AND status<>'draft' AND (p_filter='all' OR status=p_filter)
 ), page AS (
  SELECT * FROM filtered ORDER BY submitted_at DESC,registration_id LIMIT 50 OFFSET p_offset
 )
 SELECT (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.submitted_at DESC,x.registration_id),'[]'::jsonb) FROM page x),
        (SELECT count(*) FROM filtered),
        (SELECT jsonb_build_object('total',count(*),
          'pending',count(*) FILTER(WHERE status='pending_review'),
          'approved',count(*) FILTER(WHERE status='approved'),
          'needsCorrection',count(*) FILTER(WHERE status='needs_correction'),
          'rejected',count(*) FILTER(WHERE status='rejected'))
         FROM teyza_registration.applications WHERE submitted_at IS NOT NULL AND status<>'draft')
 INTO result,total,counts;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object(
  'scope','vps_submitted_applications_only','items',result,'total',total,'counts',counts,'offset',p_offset));
END $fn$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA teyza_registration FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA teyza_registration FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA teyza_registration FROM PUBLIC;
