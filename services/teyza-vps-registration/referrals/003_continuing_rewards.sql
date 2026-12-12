BEGIN;
-- Additive reward upgrade. Existing links, evidence, claims and keys are preserved.
ALTER TABLE teyza_referrals.challenge_claims DROP CONSTRAINT challenge_claims_reward_choice_check;
ALTER TABLE teyza_referrals.challenge_claims ADD CONSTRAINT challenge_claims_reward_choice_check
 CHECK(reward_choice IN ('voucher','data','airtime','cash','wicode'));
ALTER TABLE teyza_referrals.challenge_claims ADD COLUMN reward_cents integer NOT NULL DEFAULT 5000 CHECK(reward_cents=5000);

CREATE TABLE teyza_referrals.continuing_claims(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_uid text NOT NULL REFERENCES teyza_referrals.accounts(uid),
 event_id text NOT NULL CHECK(event_id~'^[a-f0-9]{32}$'),
 amount_cents bigint NOT NULL CHECK(amount_cents>0 AND amount_cents%100=0),
 choice text NOT NULL CHECK(choice IN ('data','airtime','cash','wicode')),
 state text NOT NULL DEFAULT 'pending_review' CHECK(state IN ('pending_review','approved','rejected','fulfilled')),
 fulfilment_reference text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(owner_uid,event_id)
);
CREATE UNIQUE INDEX continuing_one_open_request ON teyza_referrals.continuing_claims(owner_uid)
 WHERE state IN ('pending_review','approved');
CREATE TABLE teyza_referrals.continuing_credits(
 invitee_uid text PRIMARY KEY REFERENCES teyza_referrals.challenge_joins(invitee_uid),
 owner_uid text NOT NULL REFERENCES teyza_referrals.accounts(uid),
 amount_cents integer NOT NULL DEFAULT 100 CHECK(amount_cents=100),
 claim_id uuid REFERENCES teyza_referrals.continuing_claims(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(invitee_uid<>owner_uid)
);
CREATE INDEX continuing_owner_credit ON teyza_referrals.continuing_credits(owner_uid,claim_id);
CREATE TABLE teyza_referrals.continuing_audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 claim_id uuid NOT NULL REFERENCES teyza_referrals.continuing_claims(id),
 actor text NOT NULL, decision text NOT NULL, note text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON teyza_referrals.continuing_claims,teyza_referrals.continuing_credits,teyza_referrals.continuing_audit
 FROM PUBLIC,teyza_referral_api,teyza_referral_reviewer;
CREATE FUNCTION teyza_referrals.credit_completed_referral() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
BEGIN
 -- The tenth confirmed share unlocks continuing rewards, independently of withdrawal.
 IF (SELECT count(*) FROM challenge_shares WHERE uid=NEW.inviter_uid AND confirmed_at<=NEW.joined_at)<10 THEN RETURN NEW; END IF;
 INSERT INTO continuing_credits(invitee_uid,owner_uid) VALUES(NEW.invitee_uid,NEW.inviter_uid)
 ON CONFLICT(invitee_uid) DO NOTHING;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION teyza_referrals.credit_completed_referral() FROM PUBLIC,teyza_referral_api,teyza_referral_reviewer;
CREATE TRIGGER credit_completed_referral AFTER INSERT ON teyza_referrals.challenge_joins
 FOR EACH ROW EXECUTE FUNCTION teyza_referrals.credit_completed_referral();

CREATE FUNCTION teyza_referrals.continuing_dashboard(p_uid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
 SELECT jsonb_build_object('unlocked',(SELECT count(*) FROM challenge_shares WHERE uid=p_uid)>=10,'completed',count(*),'earnedCents',coalesce(sum(c.amount_cents),0),
 'availableCents',coalesce(sum(c.amount_cents) FILTER(WHERE c.claim_id IS NULL),0),
 'pendingCents',coalesce(sum(c.amount_cents) FILTER(WHERE r.state IN ('pending_review','approved')),0),
 'fulfilledCents',coalesce(sum(c.amount_cents) FILTER(WHERE r.state='fulfilled'),0),
 'request',(SELECT jsonb_build_object('amountCents',r.amount_cents,'choice',r.choice,'status',r.state)
  FROM continuing_claims r WHERE r.owner_uid=p_uid AND r.state IN ('pending_review','approved') LIMIT 1))
 FROM continuing_credits c LEFT JOIN continuing_claims r ON r.id=c.claim_id WHERE c.owner_uid=p_uid
$$;
REVOKE ALL ON FUNCTION teyza_referrals.continuing_dashboard(text) FROM PUBLIC;

CREATE FUNCTION teyza_referrals.continuing_request(p_uid text,d jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
DECLARE existing continuing_claims%ROWTYPE; amount bigint; cid uuid; allocated bigint;
BEGIN
 IF coalesce(d->>'choice','') NOT IN ('data','airtime','cash','wicode')
    OR coalesce(d->>'eventId','')!~'^[a-f0-9]{32}$' THEN RETURN jsonb_build_object('status',400); END IF;
 -- Serialize requests with the existing account-level lock. Review takes the same lock.
 PERFORM 1 FROM accounts WHERE uid=p_uid FOR UPDATE;
 IF (SELECT count(*) FROM challenge_shares WHERE uid=p_uid)<10 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO existing FROM continuing_claims WHERE owner_uid=p_uid AND event_id=d->>'eventId';
 IF FOUND THEN
  IF existing.choice<>d->>'choice' THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',teyza_referrals.challenge_dashboard(p_uid));
 END IF;
 IF EXISTS(SELECT 1 FROM continuing_claims WHERE owner_uid=p_uid AND state IN ('pending_review','approved')) THEN
  RETURN jsonb_build_object('status',409);
 END IF;
 -- Freeze the specific available credits at request time, not a client amount.
 SELECT coalesce(sum(amount_cents),0) INTO amount FROM continuing_credits WHERE owner_uid=p_uid AND claim_id IS NULL;
 IF amount=0 THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO continuing_claims(owner_uid,event_id,amount_cents,choice)
 VALUES(p_uid,d->>'eventId',amount,d->>'choice') RETURNING id INTO cid;
 WITH moved AS (UPDATE continuing_credits SET claim_id=cid WHERE invitee_uid IN (
  SELECT invitee_uid FROM continuing_credits WHERE owner_uid=p_uid AND claim_id IS NULL
  ORDER BY created_at,invitee_uid LIMIT (amount/100)) AND owner_uid=p_uid AND claim_id IS NULL RETURNING amount_cents)
 SELECT coalesce(sum(amount_cents),0) INTO allocated FROM moved;
 IF allocated<>amount THEN RAISE EXCEPTION 'Continuing reward allocation changed'; END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_referrals.challenge_dashboard(p_uid));
END $$;
REVOKE ALL ON FUNCTION teyza_referrals.continuing_request(text,jsonb) FROM PUBLIC,teyza_referral_api,teyza_referral_reviewer;
CREATE FUNCTION teyza_referrals.continuing_review(p_id uuid,p_decision text,p_reference text,p_note text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
DECLARE c continuing_claims%ROWTYPE; owner text;
BEGIN
 SELECT owner_uid INTO owner FROM continuing_claims WHERE id=p_id;
 IF NOT FOUND OR coalesce(length(btrim(p_note)),0) NOT BETWEEN 10 AND 500 THEN RETURN false; END IF;
 PERFORM 1 FROM accounts WHERE uid=owner FOR UPDATE;
 SELECT * INTO c FROM continuing_claims WHERE id=p_id FOR UPDATE;
 IF p_decision='approved' AND c.state='pending_review' AND (SELECT coalesce(sum(amount_cents),0) FROM continuing_credits WHERE claim_id=p_id)=c.amount_cents THEN
  UPDATE continuing_claims SET state='approved',updated_at=clock_timestamp() WHERE id=p_id;
 ELSIF p_decision='rejected' AND c.state='pending_review' THEN
  UPDATE continuing_credits SET claim_id=NULL WHERE claim_id=p_id;
  UPDATE continuing_claims SET state='rejected',updated_at=clock_timestamp() WHERE id=p_id;
 ELSIF p_decision='fulfilled' AND c.state='approved' AND coalesce(length(btrim(p_reference)),0) BETWEEN 6 AND 150
  AND NOT EXISTS(SELECT 1 FROM claims WHERE fulfilment_reference=btrim(p_reference))
  AND NOT EXISTS(SELECT 1 FROM challenge_claims WHERE fulfilment_reference=btrim(p_reference)) THEN
  UPDATE continuing_claims SET state='fulfilled',fulfilment_reference=btrim(p_reference),updated_at=clock_timestamp() WHERE id=p_id;
 ELSE RETURN false;
 END IF;
 INSERT INTO continuing_audit(claim_id,actor,decision,note) VALUES(p_id,session_user,p_decision,btrim(p_note));
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $$;
CREATE FUNCTION teyza_referrals.continuing_review_queue() RETURNS TABLE(claim_id uuid,owner_uid text,amount_cents bigint,choice text,state text,created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
 SELECT r.id,r.owner_uid,r.amount_cents,r.choice,r.state,r.created_at FROM continuing_claims r
 WHERE r.state IN ('pending_review','approved') ORDER BY r.created_at LIMIT 200
$$;
REVOKE ALL ON FUNCTION teyza_referrals.continuing_review(uuid,text,text,text),teyza_referrals.continuing_review_queue() FROM PUBLIC,teyza_referral_api;
GRANT EXECUTE ON FUNCTION teyza_referrals.continuing_review(uuid,text,text,text),teyza_referrals.continuing_review_queue() TO teyza_referral_reviewer;
CREATE OR REPLACE FUNCTION teyza_referrals.challenge_dashboard(p_uid text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,teyza_referrals,pg_temp AS $$
 SELECT teyza_referrals.dashboard(p_uid)||jsonb_build_object('challenge',jsonb_build_object(
  'confirmedShares',s.n,'joined',(SELECT count(*) FROM challenge_joins WHERE inviter_uid=a.uid),
  'linked',EXISTS(SELECT 1 FROM challenge_joins WHERE invitee_uid=a.uid),
  'status',coalesce(c.state,CASE WHEN s.n>=10 THEN 'earned' ELSE 'locked' END),
  'earnedDate',CASE WHEN s.n>=10 THEN (s.tenth AT TIME ZONE 'Africa/Johannesburg')::date::text END,
  'rewardChoice',c.reward_choice,'rewardCents',5000)) || jsonb_build_object('continuing',teyza_referrals.continuing_dashboard(p_uid))
 FROM accounts a
 CROSS JOIN LATERAL (SELECT count(*) n,(array_agg(confirmed_at ORDER BY confirmed_at,event_id))[10] tenth FROM challenge_shares WHERE uid=a.uid) s
 LEFT JOIN challenge_claims c ON c.owner_uid=a.uid WHERE a.uid=p_uid
$$;
CREATE OR REPLACE FUNCTION teyza_referrals.challenge_request(p_uid text,p_identity text,p_created timestamptz,p_action text,d jsonb,p_image bytea DEFAULT NULL,p_hash text DEFAULT NULL)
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
  IF NOT EXISTS(SELECT 1 FROM challenge_joins WHERE invitee_uid=p_uid) AND p_created<clock_timestamp()-interval '7 days' THEN RETURN jsonb_build_object('status',409); END IF;
  -- A new eligible account must link the invitation within seven days of creation.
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
 ELSIF p_action='challenge_continuing_request' THEN
  RETURN teyza_referrals.continuing_request(p_uid,d);
 ELSIF p_action='challenge_reward_request' THEN
  IF coalesce(d->>'choice','') NOT IN ('voucher','data','airtime','cash','wicode') THEN RETURN jsonb_build_object('status',400); END IF;
  IF prior.id IS NULL OR prior.state<>'approved' OR prior.reward_choice IS NOT NULL AND prior.reward_choice<>d->>'choice' THEN RETURN jsonb_build_object('status',409); END IF;
  UPDATE challenge_claims SET reward_choice=d->>'choice',updated_at=clock_timestamp() WHERE id=prior.id AND state='approved';
 ELSE RETURN jsonb_build_object('status',400);
 END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_referrals.challenge_dashboard(p_uid));
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409);
 WHEN invalid_datetime_format OR datetime_field_overflow OR check_violation THEN RETURN jsonb_build_object('status',400);
END $$;
CREATE OR REPLACE FUNCTION teyza_referrals.challenge_review(p_id uuid,p_decision text,p_listing text,p_transaction text,p_kind text,p_reference text,p_note text)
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
 ELSIF p_decision='fulfilled' AND c.state='approved' AND c.reward_choice=p_kind AND p_kind IN ('voucher','data','airtime','cash','wicode') AND coalesce(length(btrim(p_reference)),0) BETWEEN 6 AND 150 THEN
  UPDATE challenge_claims SET state='fulfilled',fulfilment_reference=btrim(p_reference),updated_at=clock_timestamp() WHERE id=p_id;
 ELSE RETURN false;
 END IF;
 INSERT INTO challenge_audit(claim_id,actor,decision,note) VALUES(p_id,session_user,p_decision,btrim(p_note));
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END $$;

COMMIT;
