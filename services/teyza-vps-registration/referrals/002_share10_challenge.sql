BEGIN;
-- Separate campaign. Existing R50 claims, attributions and share-launch counts are preserved.
CREATE TABLE teyza_referrals.challenge_shares(
 uid text NOT NULL REFERENCES teyza_referrals.accounts(uid),
 event_id text NOT NULL CHECK(event_id~'^[a-f0-9]{32}$'),
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(uid,event_id)
);
CREATE TABLE teyza_referrals.challenge_joins(
 invitee_uid text PRIMARY KEY REFERENCES teyza_referrals.accounts(uid),
 inviter_uid text NOT NULL REFERENCES teyza_referrals.accounts(uid),
 joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(invitee_uid<>inviter_uid)
);
CREATE INDEX challenge_joins_inviter ON teyza_referrals.challenge_joins(inviter_uid);
CREATE TABLE teyza_referrals.challenge_claims(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_uid text NOT NULL UNIQUE REFERENCES teyza_referrals.accounts(uid),
 merchant text NOT NULL CHECK(length(merchant) BETWEEN 2 AND 180),
 address text NOT NULL CHECK(length(address) BETWEEN 3 AND 300),
 purchase_date date NOT NULL,
 evidence_kind text NOT NULL CHECK(evidence_kind IN ('receipt','purchase_photo')),
 evidence_hash text NOT NULL UNIQUE CHECK(evidence_hash~'^[a-f0-9]{64}$'),
 sealed_image bytea CHECK(octet_length(sealed_image) BETWEEN 29 AND 4194332),
 state text NOT NULL DEFAULT 'pending_review' CHECK(state IN ('pending_review','approved','rejected','fulfilled')),
 listing_id text, transaction_hash text UNIQUE CHECK(transaction_hash~'^[a-f0-9]{64}$'),
 reward_choice text CHECK(reward_choice IN ('voucher','data','airtime')),
 fulfilment_reference text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE teyza_referrals.challenge_audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 claim_id uuid NOT NULL REFERENCES teyza_referrals.challenge_claims(id),
 actor text NOT NULL, decision text NOT NULL, note text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON teyza_referrals.challenge_shares,teyza_referrals.challenge_joins,teyza_referrals.challenge_claims,teyza_referrals.challenge_audit FROM PUBLIC,teyza_referral_api,teyza_referral_reviewer;
CREATE FUNCTION teyza_referrals.challenge_dashboard(p_uid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
 SELECT teyza_referrals.dashboard(p_uid)||jsonb_build_object('challenge',jsonb_build_object(
  'confirmedShares',s.n,'joined',(SELECT count(*) FROM challenge_joins WHERE inviter_uid=a.uid),
  'linked',EXISTS(SELECT 1 FROM challenge_joins WHERE invitee_uid=a.uid),
  'status',coalesce(c.state,CASE WHEN s.n>=10 THEN 'earned' ELSE 'locked' END),
  'earnedDate',CASE WHEN s.n>=10 THEN (s.tenth AT TIME ZONE 'Africa/Johannesburg')::date::text END,
  'rewardChoice',c.reward_choice))
 FROM accounts a
 CROSS JOIN LATERAL (SELECT count(*) n,(array_agg(confirmed_at ORDER BY confirmed_at,event_id))[10] tenth FROM challenge_shares WHERE uid=a.uid) s
 LEFT JOIN challenge_claims c ON c.owner_uid=a.uid WHERE a.uid=p_uid
$$;
REVOKE ALL ON FUNCTION teyza_referrals.challenge_dashboard(text) FROM PUBLIC;
CREATE FUNCTION teyza_referrals.challenge_request(p_uid text,p_identity text,p_created timestamptz,p_action text,d jsonb,p_image bytea DEFAULT NULL,p_hash text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
DECLARE init jsonb; n bigint; earned date; purchased date; prior challenge_claims%ROWTYPE; sender accounts%ROWTYPE; linked_uid text;
BEGIN
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status',400); END IF;
 -- Identity verification and per-account lock are inherited from the existing ledger.
 init:=teyza_referrals.request(p_uid,p_identity,p_created,'dashboard','{}');
 IF init->>'status' IS DISTINCT FROM '200' THEN RETURN init; END IF;
 SELECT count(*),((array_agg(confirmed_at ORDER BY confirmed_at,event_id))[10] AT TIME ZONE 'Africa/Johannesburg')::date INTO n,earned FROM challenge_shares WHERE uid=p_uid;
 SELECT * INTO prior FROM challenge_claims WHERE owner_uid=p_uid;
 IF p_action='challenge_dashboard' THEN NULL;
 ELSIF p_action='challenge_confirm' THEN
  IF coalesce(d->>'eventId','')!~'^[a-f0-9]{32}$' OR d->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN RETURN jsonb_build_object('status',400); END IF;
  -- Self-attestation of a send to a DIFFERENT friend. No contact details collected.
  -- Retrying the same event has no effect. Cap abuse while allowing more sharing after earning.
  IF EXISTS(SELECT 1 FROM challenge_shares WHERE uid=p_uid AND event_id=d->>'eventId') THEN NULL;
  ELSIF (SELECT count(*) FROM challenge_shares WHERE uid=p_uid AND confirmed_at>clock_timestamp()-interval '24 hours')>=100 OR n>=10000 THEN RETURN jsonb_build_object('status',429);
  ELSE INSERT INTO challenge_shares(uid,event_id) VALUES(p_uid,d->>'eventId'); END IF;
 ELSIF p_action='challenge_join' THEN
  SELECT * INTO sender FROM accounts WHERE code=d->>'code';
  IF NOT FOUND OR sender.uid=p_uid OR sender.identity_hash=p_identity OR p_created<sender.link_created THEN RETURN jsonb_build_object('status',409); END IF;
  -- Keep new campaign attribution separate from the previous R50 ledger.
  INSERT INTO challenge_joins(invitee_uid,inviter_uid) VALUES(p_uid,sender.uid) ON CONFLICT(invitee_uid) DO NOTHING;
  SELECT inviter_uid INTO linked_uid FROM challenge_joins WHERE invitee_uid=p_uid;
  IF linked_uid IS DISTINCT FROM sender.uid THEN RETURN jsonb_build_object('status',409); END IF;
 ELSIF p_action='challenge_claim_ready' THEN
  IF n<10 OR prior.id IS NOT NULL THEN RETURN jsonb_build_object('status',409); END IF;
 ELSIF p_action='challenge_claim' THEN
  IF n<10 THEN RETURN jsonb_build_object('status',409); END IF;
  IF prior.id IS NOT NULL THEN
   IF prior.evidence_hash=p_hash AND prior.merchant=btrim(d->>'merchant') AND prior.address=btrim(d->>'address') AND prior.purchase_date::text=d->>'purchaseDate' AND prior.evidence_kind=d->>'kind' THEN
    RETURN jsonb_build_object('status',200,'result',teyza_referrals.challenge_dashboard(p_uid));
   END IF;
   RETURN jsonb_build_object('status',409);
  END IF;
  IF coalesce(d->>'purchaseDate','')!~'^\d{4}-\d{2}-\d{2}$' OR coalesce(d->>'kind','') NOT IN ('receipt','purchase_photo')
   OR coalesce(length(btrim(d->>'merchant')),0) NOT BETWEEN 2 AND 180 OR coalesce(length(btrim(d->>'address')),0) NOT BETWEEN 3 AND 300
   OR p_hash IS NULL OR p_hash!~'^[a-f0-9]{64}$' OR p_image IS NULL OR octet_length(p_image) NOT BETWEEN 29 AND 4194332 THEN RETURN jsonb_build_object('status',400); END IF;
  purchased:=(d->>'purchaseDate')::date;
  IF purchased<earned OR purchased>(clock_timestamp() AT TIME ZONE 'Africa/Johannesburg')::date OR EXISTS(SELECT 1 FROM claims WHERE evidence_hash=p_hash) THEN RETURN jsonb_build_object('status',409); END IF;
  INSERT INTO challenge_claims(owner_uid,merchant,address,purchase_date,evidence_kind,evidence_hash,sealed_image)
   VALUES(p_uid,btrim(d->>'merchant'),btrim(d->>'address'),purchased,d->>'kind',p_hash,p_image);
 ELSIF p_action='challenge_reward_request' THEN
  IF coalesce(d->>'choice','') NOT IN ('voucher','data','airtime') THEN RETURN jsonb_build_object('status',400); END IF;
  IF prior.id IS NULL OR prior.state<>'approved' OR prior.reward_choice IS NOT NULL AND prior.reward_choice<>d->>'choice' THEN RETURN jsonb_build_object('status',409); END IF;
  UPDATE challenge_claims SET reward_choice=d->>'choice',updated_at=clock_timestamp() WHERE id=prior.id AND state='approved';
 ELSE RETURN jsonb_build_object('status',400);
 END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_referrals.challenge_dashboard(p_uid));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
 WHEN invalid_datetime_format OR datetime_field_overflow OR check_violation THEN RETURN jsonb_build_object('status',400);
END $$;
REVOKE ALL ON FUNCTION teyza_referrals.challenge_request(text,text,timestamptz,text,jsonb,bytea,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_referrals.challenge_request(text,text,timestamptz,text,jsonb,bytea,text) TO teyza_referral_api;
CREATE FUNCTION teyza_referrals.challenge_review(p_id uuid,p_decision text,p_listing text,p_transaction text,p_kind text,p_reference text,p_note text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
DECLARE c challenge_claims%ROWTYPE;
BEGIN
 SELECT * INTO c FROM challenge_claims WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR coalesce(length(btrim(p_note)),0) NOT BETWEEN 10 AND 500 THEN RETURN false; END IF;
 IF p_decision='approved' AND c.state='pending_review' AND c.sealed_image IS NOT NULL
  AND (SELECT count(*) FROM challenge_shares WHERE uid=c.owner_uid)>=10
  AND p_listing~'^(ovt_[a-f0-9]{64}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$' AND p_transaction~'^[a-f0-9]{64}$'
  AND NOT EXISTS(SELECT 1 FROM claims WHERE transaction_hash=p_transaction) THEN
  UPDATE challenge_claims SET state='approved',listing_id=p_listing,transaction_hash=p_transaction,updated_at=clock_timestamp() WHERE id=p_id;
 ELSIF p_decision='rejected' AND c.state='pending_review' THEN
  UPDATE challenge_claims SET state='rejected',updated_at=clock_timestamp() WHERE id=p_id;
 ELSIF p_decision='fulfilled' AND c.state='approved' AND c.reward_choice=p_kind AND p_kind IN ('voucher','data','airtime') AND coalesce(length(btrim(p_reference)),0) BETWEEN 6 AND 150 THEN
  UPDATE challenge_claims SET state='fulfilled',fulfilment_reference=btrim(p_reference),updated_at=clock_timestamp() WHERE id=p_id;
 ELSE RETURN false;
 END IF;
 INSERT INTO challenge_audit(claim_id,actor,decision,note) VALUES(p_id,session_user,p_decision,btrim(p_note));
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $$;
CREATE FUNCTION teyza_referrals.challenge_review_queue() RETURNS TABLE(claim_id uuid,owner_uid text,merchant text,address text,purchase_date date,evidence_kind text,state text,evidence_hash text,reward_choice text,confirmed_shares bigint,created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
 SELECT c.id,c.owner_uid,c.merchant,c.address,c.purchase_date,c.evidence_kind,c.state,c.evidence_hash,c.reward_choice,
 (SELECT count(*) FROM challenge_shares WHERE uid=c.owner_uid),c.created_at
 FROM challenge_claims c WHERE c.state IN ('pending_review','approved') ORDER BY c.created_at LIMIT 200
$$;
CREATE FUNCTION teyza_referrals.challenge_review_image(p_id uuid) RETURNS TABLE(owner_uid text,evidence_hash text,sealed_image bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
 SELECT c.owner_uid,c.evidence_hash,c.sealed_image FROM challenge_claims c WHERE c.id=p_id AND c.state IN ('pending_review','approved') AND c.sealed_image IS NOT NULL
$$;
CREATE FUNCTION teyza_referrals.challenge_purge_reviewed_images() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
DECLARE n integer; BEGIN UPDATE challenge_claims SET sealed_image=NULL WHERE state IN ('fulfilled','rejected') AND updated_at<clock_timestamp()-interval '90 days' AND sealed_image IS NOT NULL; GET DIAGNOSTICS n=ROW_COUNT; RETURN n; END $$;
REVOKE ALL ON FUNCTION teyza_referrals.challenge_review(uuid,text,text,text,text,text,text),teyza_referrals.challenge_review_queue(),teyza_referrals.challenge_review_image(uuid),teyza_referrals.challenge_purge_reviewed_images() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_referrals.challenge_review(uuid,text,text,text,text,text,text),teyza_referrals.challenge_review_queue(),teyza_referrals.challenge_review_image(uuid),teyza_referrals.challenge_purge_reviewed_images() TO teyza_referral_reviewer;
COMMIT;
