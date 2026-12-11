BEGIN;
-- Separate rewards namespace. No commerce, payment, voucher or owner grants.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_referral_api') THEN CREATE ROLE teyza_referral_api NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_referral_reviewer') THEN CREATE ROLE teyza_referral_reviewer NOLOGIN; END IF;
END $$;
CREATE SCHEMA teyza_referrals;
REVOKE ALL ON SCHEMA teyza_referrals FROM PUBLIC;
GRANT USAGE ON SCHEMA teyza_referrals TO teyza_referral_api,teyza_referral_reviewer;
CREATE TABLE teyza_referrals.accounts(
 uid text PRIMARY KEY CHECK(length(uid) BETWEEN 1 AND 128),
 identity_hash text NOT NULL UNIQUE CHECK(identity_hash~'^[a-f0-9]{64}$'),
 auth_created timestamptz NOT NULL,
 code text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text,'-','') CHECK(code~'^[a-f0-9]{32}$'),
 link_created timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE teyza_referrals.shares(
 uid text NOT NULL REFERENCES teyza_referrals.accounts(uid), event_id text NOT NULL CHECK(event_id~'^[a-f0-9]{32}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(uid,event_id)
);
CREATE TABLE teyza_referrals.attributions(
 invitee_uid text PRIMARY KEY REFERENCES teyza_referrals.accounts(uid),
 inviter_uid text NOT NULL REFERENCES teyza_referrals.accounts(uid),
 joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(inviter_uid<>invitee_uid)
);
CREATE INDEX referrals_inviter ON teyza_referrals.attributions(inviter_uid);
CREATE TABLE teyza_referrals.claims(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 invitee_uid text NOT NULL UNIQUE REFERENCES teyza_referrals.attributions(invitee_uid),
 merchant text NOT NULL CHECK(length(merchant) BETWEEN 2 AND 180),
 address text NOT NULL CHECK(length(address) BETWEEN 3 AND 300),
 purchase_date date NOT NULL,
 evidence_kind text NOT NULL CHECK(evidence_kind IN ('receipt','purchase_photo')),
 evidence_hash text NOT NULL UNIQUE CHECK(evidence_hash~'^[a-f0-9]{64}$'),
 sealed_image bytea CHECK(octet_length(sealed_image) BETWEEN 29 AND 4194332),
 amount_cents integer NOT NULL DEFAULT 5000 CHECK(amount_cents=5000),
 state text NOT NULL DEFAULT 'pending_review' CHECK(state IN ('pending_review','approved','rejected','fulfilled')),
 listing_id text,
 transaction_hash text UNIQUE CHECK(transaction_hash~'^[a-f0-9]{64}$'),
 reward_choice text CHECK(reward_choice IN ('cash','voucher')),
 requested_at timestamptz,
 reward_kind text CHECK(reward_kind IN ('cash','voucher')),
 fulfilment_reference text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE teyza_referrals.review_audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, claim_id uuid NOT NULL REFERENCES teyza_referrals.claims(id),
 actor text NOT NULL, decision text NOT NULL, note text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON ALL TABLES IN SCHEMA teyza_referrals FROM PUBLIC,teyza_referral_api,teyza_referral_reviewer;
CREATE FUNCTION teyza_referrals.dashboard(p_uid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
 SELECT jsonb_build_object('code',a.code,
  'shareActions',(SELECT count(*) FROM shares WHERE uid=a.uid),
  'joined',(SELECT count(*) FROM attributions WHERE inviter_uid=a.uid),
  'pending',(SELECT count(*) FROM attributions j JOIN claims c ON c.invitee_uid=j.invitee_uid WHERE j.inviter_uid=a.uid AND c.state='pending_review'),
  'approved',(SELECT count(*) FROM attributions j JOIN claims c ON c.invitee_uid=j.invitee_uid WHERE j.inviter_uid=a.uid AND c.state='approved'),
  'fulfilled',(SELECT count(*) FROM attributions j JOIN claims c ON c.invitee_uid=j.invitee_uid WHERE j.inviter_uid=a.uid AND c.state='fulfilled'),
  'fulfilledCents',(SELECT coalesce(sum(c.amount_cents),0) FROM attributions j JOIN claims c ON c.invitee_uid=j.invitee_uid WHERE j.inviter_uid=a.uid AND c.state='fulfilled'),
  'referred',EXISTS(SELECT 1 FROM attributions WHERE invitee_uid=a.uid),
  'myProofStatus',(SELECT state FROM claims WHERE invitee_uid=a.uid),
  'availableRewards',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',v.id,'choice',v.reward_choice) ORDER BY v.created_at),'[]'::jsonb) FROM (SELECT c.id,c.reward_choice,c.created_at FROM attributions j JOIN claims c ON c.invitee_uid=j.invitee_uid WHERE j.inviter_uid=a.uid AND c.state='approved' ORDER BY c.created_at LIMIT 100) v))
 FROM accounts a WHERE a.uid=p_uid
$$;
REVOKE ALL ON FUNCTION teyza_referrals.dashboard(text) FROM PUBLIC;
CREATE FUNCTION teyza_referrals.request(p_uid text,p_identity text,p_created timestamptz,p_action text,d jsonb,p_image bytea DEFAULT NULL,p_hash text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
DECLARE a accounts%ROWTYPE; sender accounts%ROWTYPE; j attributions%ROWTYPE; purchased date; prior claims%ROWTYPE;
BEGIN
 IF p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 OR p_identity IS NULL OR p_identity!~'^[a-f0-9]{64}$'
  OR p_created IS NULL OR p_created>clock_timestamp()+interval '1 minute' OR p_created<'2010-01-01'::timestamptz
  OR jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status',400); END IF;
 INSERT INTO accounts(uid,identity_hash,auth_created) VALUES(p_uid,p_identity,p_created) ON CONFLICT(uid) DO NOTHING;
 SELECT * INTO STRICT a FROM accounts WHERE uid=p_uid FOR UPDATE;
 IF a.identity_hash<>p_identity OR a.auth_created<>p_created THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_action='dashboard' THEN NULL;
 ELSIF p_action='share' THEN
  IF coalesce(d->>'eventId','')!~'^[a-f0-9]{32}$' THEN RETURN jsonb_build_object('status',400); END IF;
  IF (SELECT count(*) FROM shares WHERE uid=p_uid AND created_at>clock_timestamp()-interval '24 hours')>=100 THEN RETURN jsonb_build_object('status',429); END IF;
  INSERT INTO shares(uid,event_id) VALUES(p_uid,d->>'eventId') ON CONFLICT DO NOTHING;
 ELSIF p_action='join' THEN
  SELECT * INTO sender FROM accounts WHERE code=d->>'code';
  IF NOT FOUND OR sender.uid=p_uid OR sender.identity_hash=a.identity_hash OR a.auth_created<sender.link_created THEN RETURN jsonb_build_object('status',409); END IF;
  INSERT INTO attributions(invitee_uid,inviter_uid) VALUES(p_uid,sender.uid) ON CONFLICT(invitee_uid) DO NOTHING;
  SELECT * INTO STRICT j FROM attributions WHERE invitee_uid=p_uid;
  IF j.inviter_uid<>sender.uid THEN RETURN jsonb_build_object('status',409); END IF;
 ELSIF p_action='reward_request' THEN
  IF coalesce(d->>'id','')!~'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' OR coalesce(d->>'choice','') NOT IN ('cash','voucher') THEN RETURN jsonb_build_object('status',400); END IF;
  SELECT c.* INTO prior FROM claims c JOIN attributions attribution ON attribution.invitee_uid=c.invitee_uid WHERE c.id=(d->>'id')::uuid AND attribution.inviter_uid=p_uid AND c.state='approved' FOR UPDATE OF c;
  IF NOT FOUND OR prior.reward_choice IS NOT NULL AND prior.reward_choice<>d->>'choice' THEN RETURN jsonb_build_object('status',409); END IF;
  UPDATE claims SET reward_choice=d->>'choice',requested_at=coalesce(requested_at,clock_timestamp()) WHERE id=prior.id;
 ELSIF p_action='claim_ready' THEN
  IF NOT EXISTS(SELECT 1 FROM attributions WHERE invitee_uid=p_uid) OR EXISTS(SELECT 1 FROM claims WHERE invitee_uid=p_uid) THEN RETURN jsonb_build_object('status',409); END IF;
 ELSIF p_action='claim' THEN
  SELECT * INTO j FROM attributions WHERE invitee_uid=p_uid;
  IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
  SELECT * INTO prior FROM claims WHERE invitee_uid=p_uid;
  IF FOUND THEN
   IF prior.evidence_hash=p_hash AND prior.merchant=btrim(d->>'merchant') AND prior.address=btrim(d->>'address') AND prior.purchase_date::text=d->>'purchaseDate' AND prior.evidence_kind=d->>'kind' THEN
    RETURN jsonb_build_object('status',200,'result',teyza_referrals.dashboard(p_uid));
   END IF;
   RETURN jsonb_build_object('status',409);
  END IF;
  IF coalesce(d->>'purchaseDate','')!~'^\d{4}-\d{2}-\d{2}$' OR coalesce(d->>'kind','') NOT IN ('receipt','purchase_photo')
   OR coalesce(length(btrim(d->>'merchant')),0) NOT BETWEEN 2 AND 180 OR coalesce(length(btrim(d->>'address')),0) NOT BETWEEN 3 AND 300
   OR p_hash IS NULL OR p_hash!~'^[a-f0-9]{64}$' OR p_image IS NULL OR octet_length(p_image) NOT BETWEEN 29 AND 4194332 THEN RETURN jsonb_build_object('status',400); END IF;
  purchased:=(d->>'purchaseDate')::date;
  IF purchased<(a.auth_created AT TIME ZONE 'Africa/Johannesburg')::date OR purchased>(clock_timestamp() AT TIME ZONE 'Africa/Johannesburg')::date THEN RETURN jsonb_build_object('status',409); END IF;
  INSERT INTO claims(invitee_uid,merchant,address,purchase_date,evidence_kind,evidence_hash,sealed_image)
   VALUES(p_uid,btrim(d->>'merchant'),btrim(d->>'address'),purchased,d->>'kind',p_hash,p_image);
 ELSE RETURN jsonb_build_object('status',400);
 END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_referrals.dashboard(p_uid));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
 WHEN invalid_datetime_format OR datetime_field_overflow OR check_violation THEN RETURN jsonb_build_object('status',400);
END $$;
REVOKE ALL ON FUNCTION teyza_referrals.request(text,text,timestamptz,text,jsonb,bytea,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_referrals.request(text,text,timestamptz,text,jsonb,bytea,text) TO teyza_referral_api;
-- Staff-only review. Approval records a verified purchase; it does not issue money.
-- Reviewer must independently match the actual listed business and transaction.
CREATE FUNCTION teyza_referrals.review(p_id uuid,p_decision text,p_listing text,p_transaction text,p_kind text,p_reference text,p_note text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
DECLARE c claims%ROWTYPE;
BEGIN
 SELECT * INTO c FROM claims WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR coalesce(length(btrim(p_note)),0) NOT BETWEEN 10 AND 500 THEN RETURN false; END IF;
 IF p_decision='approved' AND c.state='pending_review' AND c.sealed_image IS NOT NULL
  AND p_listing~'^(ovt_[a-f0-9]{64}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$' AND p_transaction~'^[a-f0-9]{64}$' THEN
  UPDATE claims SET state='approved',listing_id=p_listing,transaction_hash=p_transaction,updated_at=clock_timestamp() WHERE id=p_id;
 ELSIF p_decision='rejected' AND c.state='pending_review' THEN
  UPDATE claims SET state='rejected',updated_at=clock_timestamp() WHERE id=p_id;
 ELSIF p_decision='fulfilled' AND c.state='approved' AND c.reward_choice=p_kind AND p_kind IN ('cash','voucher') AND coalesce(length(btrim(p_reference)),0) BETWEEN 6 AND 150 THEN
  UPDATE claims SET state='fulfilled',reward_kind=p_kind,fulfilment_reference=btrim(p_reference),updated_at=clock_timestamp() WHERE id=p_id;
 ELSE RETURN false;
 END IF;
 INSERT INTO review_audit(claim_id,actor,decision,note) VALUES(p_id,session_user,p_decision,btrim(p_note));
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $$;
CREATE FUNCTION teyza_referrals.review_queue() RETURNS TABLE(claim_id uuid,invitee_uid text,inviter_uid text,merchant text,address text,purchase_date date,evidence_kind text,state text,evidence_hash text,reward_choice text,created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
 SELECT c.id,c.invitee_uid,j.inviter_uid,c.merchant,c.address,c.purchase_date,c.evidence_kind,c.state,c.evidence_hash,c.reward_choice,c.created_at
 FROM claims c JOIN attributions j USING(invitee_uid) WHERE c.state IN ('pending_review','approved') ORDER BY c.created_at LIMIT 200
$$;
CREATE FUNCTION teyza_referrals.review_image(p_id uuid) RETURNS TABLE(invitee_uid text,evidence_hash text,sealed_image bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
 SELECT c.invitee_uid,c.evidence_hash,c.sealed_image FROM claims c WHERE c.id=p_id AND c.state IN ('pending_review','approved') AND c.sealed_image IS NOT NULL
$$;
CREATE FUNCTION teyza_referrals.purge_reviewed_images() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
DECLARE n integer; BEGIN UPDATE claims SET sealed_image=NULL WHERE state IN ('fulfilled','rejected') AND updated_at<clock_timestamp()-interval '90 days' AND sealed_image IS NOT NULL; GET DIAGNOSTICS n=ROW_COUNT; RETURN n; END $$;
REVOKE ALL ON FUNCTION teyza_referrals.review(uuid,text,text,text,text,text,text),teyza_referrals.review_queue(),teyza_referrals.review_image(uuid),teyza_referrals.purge_reviewed_images() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_referrals.review(uuid,text,text,text,text,text,text),teyza_referrals.review_queue(),teyza_referrals.review_image(uuid),teyza_referrals.purge_reviewed_images() TO teyza_referral_reviewer;
COMMIT;
