-- Separate native billing contact and R99 reservation. No provider call,
-- automatic approval, identity mutation, listing fee or role grant.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp;
CREATE TABLE teyza_agent_assist.native_billing_challenges(
 token_hash text PRIMARY KEY CHECK(token_hash~'^[0-9a-f]{64}$'),
 uid text NOT NULL REFERENCES teyza_agent_assist.owner_bindings(uid),
 email text NOT NULL CHECK(email=lower(btrim(email)) AND length(email) BETWEEN 3 AND 254 AND email~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 revoked_at timestamptz,
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '15 minutes')
);
CREATE INDEX native_billing_challenges_uid_idx ON teyza_agent_assist.native_billing_challenges(uid,created_at);
CREATE TABLE teyza_agent_assist.native_billing_contacts(
 uid text PRIMARY KEY REFERENCES teyza_agent_assist.owner_bindings(uid),
 email text NOT NULL UNIQUE CHECK(email=lower(btrim(email)) AND length(email) BETWEEN 3 AND 254 AND email~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
 proof_hash text NOT NULL UNIQUE REFERENCES teyza_agent_assist.native_billing_challenges(token_hash),
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON teyza_agent_assist.native_billing_challenges,teyza_agent_assist.native_billing_contacts FROM PUBLIC;

-- Never treat an OTP-only onboarding session as a password-backed owner.
CREATE FUNCTION teyza_agent_assist.native_commerce_owner(p_session_hash text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE s jsonb;
BEGIN
 IF p_session_hash IS NULL OR p_session_hash!~'^[0-9a-f]{64}$' THEN RETURN NULL; END IF;
 s:=teyza_agent_assist.native_owner_session_find(p_session_hash);
 IF s->>'kind' IS DISTINCT FROM 'owner' OR coalesce(s->>'credentialVersion','')!~'^[1-9][0-9]*$'
 OR s->>'proofId' IS NOT NULL OR coalesce(s->>'uid','')!~'^teyza-vps-phone-[0-9a-f-]{36}$'
 THEN RETURN NULL; END IF;
 RETURN s->>'uid';
END $$;

CREATE FUNCTION teyza_agent_assist.native_commerce_registration(p_uid text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
 SELECT a.registration_id
 FROM teyza_agent_assist.owner_bindings b
 JOIN teyza_registration.owner_intake o ON o.intake_id=b.intake_id AND o.auth_uid=b.uid
 JOIN teyza_registration.public_final_submissions f ON f.intake_id=o.intake_id
 JOIN teyza_registration.applications a ON a.registration_id=f.registration_id AND a.owner_id=o.canonical_owner_id
 WHERE b.uid=p_uid AND o.auth_project='teyza-vps-native-v1' AND o.provider_id='teyza.phone'
 AND o.provider_subject=p_uid AND o.state='ready_to_register' AND o.verified_email IS NULL
 AND f.mode='agent_free' AND f.state='approved' AND a.status='approved'
 AND f.reviewer_id IS NOT NULL AND f.reviewer_id<>a.owner_id
 AND teyza_agent_assist.native_owner_enabled(p_uid)
 AND teyza_agent_assist.native_bound_intake(o.intake_id,p_uid)
$$;

-- Read-only projection; no email, payment reference or raw identity returned.
CREATE FUNCTION teyza_agent_assist.native_commerce_status(p_session_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE who text; reg text; listing boolean; selling boolean; contact boolean; eligible boolean;
BEGIN
 who:=teyza_agent_assist.native_commerce_owner(p_session_hash);
 IF who IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 reg:=teyza_agent_assist.native_commerce_registration(who);
 listing:=reg IS NOT NULL AND EXISTS(SELECT FROM teyza_registration.public_listing_entitlements e
 WHERE e.registration_id=reg AND e.source='agent_free' AND e.revoked_at IS NULL AND e.ends_at='infinity'::timestamptz
 AND e.starts_at<=clock_timestamp() AND e.voucher_reference IS NULL AND e.card_payment_id IS NULL)
 AND coalesce(teyza_registration.commerce_listing_active(reg),false);
 selling:=listing AND coalesce(teyza_registration.commerce_selling_active(reg),false);
 contact:=EXISTS(SELECT FROM teyza_agent_assist.native_billing_contacts c JOIN teyza_agent_assist.native_billing_challenges h ON h.token_hash=c.proof_hash
 WHERE c.uid=who AND h.uid=who AND h.email=c.email AND h.consumed_at IS NOT NULL AND h.revoked_at IS NULL);
 eligible:=listing AND NOT selling AND EXISTS(SELECT FROM teyza_registration.commerce_growth_clearance
 WHERE registration_id=reg AND service='sell' AND environment='live' AND revoked_at IS NULL);
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'businessApproved',reg IS NOT NULL,
 'freeListingActive',listing,'sellingActive',selling,'sellingAvailable',eligible,
 'billingEmailVerificationRequired',NOT contact,'listingMonthlyCents',0,'sellingMonthlyCents',9900,'currency','ZAR',
 'termsVersion','teyza-selling-r99-monthly-v1','registrationId',reg));
END $$;

-- The caller generates a cryptographically random 256-bit one-time token.
-- Only its SHA-256 digest is recorded; the caller delivers the token to the
-- supplied mailbox. No mail is sent by these functions.
CREATE FUNCTION teyza_agent_assist.native_billing_begin(p_session_hash text,p_email text,p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE who text; reg text; address text;
BEGIN
 who:=teyza_agent_assist.native_commerce_owner(p_session_hash);
 IF who IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 address:=lower(btrim(p_email));
 IF address IS NULL OR length(address) NOT BETWEEN 3 AND 254 OR address!~'^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 OR p_token_hash IS NULL OR p_token_hash!~'^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('status',400); END IF;
 reg:=teyza_agent_assist.native_commerce_registration(who);
 IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-native-billing:'||who,0));
 IF EXISTS(SELECT FROM teyza_agent_assist.native_billing_contacts WHERE uid=who)
 OR EXISTS(SELECT FROM teyza_registration.commerce_selling_subscriptions WHERE registration_id=reg)
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF (SELECT count(*) FROM teyza_agent_assist.native_billing_challenges WHERE uid=who AND created_at>clock_timestamp()-interval '1 hour')>=3
 THEN RETURN jsonb_build_object('status',429); END IF;
 UPDATE teyza_agent_assist.native_billing_challenges SET revoked_at=clock_timestamp()
 WHERE uid=who AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp();
 INSERT INTO teyza_agent_assist.native_billing_challenges(token_hash,uid,email,expires_at)
 VALUES(p_token_hash,who,address,clock_timestamp()+interval '14 minutes');
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $$;

CREATE FUNCTION teyza_agent_assist.native_billing_confirm(p_session_hash text,p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE who text; reg text; address text;
BEGIN
 who:=teyza_agent_assist.native_commerce_owner(p_session_hash);
 IF who IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 IF p_token_hash IS NULL OR p_token_hash!~'^[0-9a-f]{64}$' THEN RETURN jsonb_build_object('status',400); END IF;
 reg:=teyza_agent_assist.native_commerce_registration(who);
 IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-native-billing:'||who,0));
 IF EXISTS(SELECT FROM teyza_agent_assist.native_billing_contacts WHERE uid=who)
 OR EXISTS(SELECT FROM teyza_registration.commerce_selling_subscriptions WHERE registration_id=reg)
 THEN RETURN jsonb_build_object('status',409); END IF;
 UPDATE teyza_agent_assist.native_billing_challenges SET consumed_at=clock_timestamp()
 WHERE token_hash=p_token_hash AND uid=who AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp() RETURNING email INTO address;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_agent_assist.native_billing_contacts(uid,email,proof_hash)
 VALUES(who,address,p_token_hash);
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'billingEmailVerified',true));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
END $$;

REVOKE ALL ON FUNCTION teyza_agent_assist.native_commerce_owner(text),
 teyza_agent_assist.native_commerce_registration(text),teyza_agent_assist.native_commerce_status(text),
 teyza_agent_assist.native_billing_begin(text,text,text),teyza_agent_assist.native_billing_confirm(text,text) FROM PUBLIC;
-- Verify that fixed anonymous fixtures cannot create records or read a business.
DO $$ BEGIN
 IF (teyza_agent_assist.native_commerce_status(repeat('0',64))->>'status') IS DISTINCT FROM '401'
 OR (teyza_agent_assist.native_billing_begin(repeat('0',64),'fixture@example.invalid',repeat('1',64))->>'status') IS DISTINCT FROM '401'
 OR (teyza_agent_assist.native_billing_confirm(repeat('0',64),repeat('1',64))->>'status') IS DISTINCT FROM '401'
 THEN RAISE EXCEPTION 'Native billing anonymous denial failed'; END IF;
 IF EXISTS(SELECT FROM teyza_agent_assist.native_billing_contacts) OR EXISTS(SELECT FROM teyza_agent_assist.native_billing_challenges)
 THEN RAISE EXCEPTION 'Unexpected native billing records'; END IF;
END $$;
COMMIT;
