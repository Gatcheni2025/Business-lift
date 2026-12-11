\set ON_ERROR_STOP on
-- Run only against an isolated disposable database after 001_referral_ledger.sql.
BEGIN;
SET ROLE teyza_referral_api;
DO $$
DECLARE r jsonb; c text; other text; now_at timestamptz:=clock_timestamp(); new_at timestamptz; p jsonb;
BEGIN
 r:=teyza_referrals.request('inviter',repeat('a',64),now_at-interval '1 day','dashboard','{}');
 IF (r->>'status')::int<>200 THEN RAISE EXCEPTION 'dashboard'; END IF;
 c:=r#>>'{result,code}';
 PERFORM teyza_referrals.request('inviter',repeat('a',64),now_at-interval '1 day','share',jsonb_build_object('eventId',repeat('a',32)));
 r:=teyza_referrals.request('inviter',repeat('a',64),now_at-interval '1 day','share',jsonb_build_object('eventId',repeat('a',32)));
 IF r#>>'{result,shareActions}'<>'1' THEN RAISE EXCEPTION 'idempotent share'; END IF;
 r:=teyza_referrals.request('inviter',repeat('a',64),now_at-interval '1 day','join',jsonb_build_object('code',c));
 IF r->>'status'<>'409' THEN RAISE EXCEPTION 'self referral'; END IF;
 r:=teyza_referrals.request('other',repeat('b',64),now_at-interval '2 days','dashboard','{}');
 other:=r#>>'{result,code}';
 new_at:=clock_timestamp();
 r:=teyza_referrals.request('existing',repeat('c',64),now_at-interval '3 days','join',jsonb_build_object('code',c));
 IF r->>'status'<>'409' THEN RAISE EXCEPTION 'existing account'; END IF;
 r:=teyza_referrals.request('friend',repeat('d',64),new_at,'join',jsonb_build_object('code',c));
 IF r->>'status'<>'200' OR r#>>'{result,referred}'<>'true' THEN RAISE EXCEPTION 'join'; END IF;
 r:=teyza_referrals.request('friend',repeat('d',64),new_at,'join',jsonb_build_object('code',other));
 IF r->>'status'<>'409' THEN RAISE EXCEPTION 'overwrite attribution'; END IF;
 r:=teyza_referrals.request('friend',repeat('d',64),new_at,'claim_ready','{}');
 IF r->>'status'<>'200' THEN RAISE EXCEPTION 'claim eligibility'; END IF;
 p:=jsonb_build_object('merchant','Fixture shop','address','Fixture locality','purchaseDate',(new_at AT TIME ZONE 'Africa/Johannesburg')::date::text,'kind','receipt');
 r:=teyza_referrals.request('friend',repeat('d',64),new_at,'claim',p,decode(repeat('ab',32),'hex'),repeat('e',64));
 IF r#>>'{result,myProofStatus}'<>'pending_review' THEN RAISE EXCEPTION 'pending proof'; END IF;
 IF r#>>'{result,pending}'<>'0' OR r#>>'{result,fulfilledCents}'<>'0' THEN RAISE EXCEPTION 'buyer cannot receive referral reward'; END IF;
 r:=teyza_referrals.request('inviter',repeat('a',64),now_at-interval '1 day','dashboard','{}');
 IF r#>>'{result,joined}'<>'1' OR r#>>'{result,pending}'<>'1' THEN RAISE EXCEPTION 'inviter counts'; END IF;
 r:=teyza_referrals.request('friend2',repeat('f',64),new_at,'join',jsonb_build_object('code',c));
 IF r->>'status'<>'200' THEN RAISE EXCEPTION 'second friend'; END IF;
 r:=teyza_referrals.request('friend2',repeat('f',64),new_at,'claim',p,decode(repeat('ab',32),'hex'),repeat('e',64));
 IF r->>'status'<>'409' THEN RAISE EXCEPTION 'duplicate evidence'; END IF;
 IF has_table_privilege(current_user,'teyza_referrals.claims','SELECT') OR has_function_privilege(current_user,'teyza_referrals.review(uuid,text,text,text,text,text,text)','EXECUTE') OR has_function_privilege(current_user,'teyza_referrals.review_image(uuid)','EXECUTE') THEN RAISE EXCEPTION 'public role escalation'; END IF;
END $$;
RESET ROLE;
SET ROLE teyza_referral_reviewer;
DO $$
DECLARE id uuid; ok boolean;
BEGIN
 SELECT claim_id INTO STRICT id FROM teyza_referrals.review_queue();
 IF teyza_referrals.review(id,'fulfilled',NULL,NULL,'cash','fixture-payment-1','Premature payout attempt') THEN RAISE EXCEPTION 'fulfil before approval'; END IF;
 ok:=teyza_referrals.review(id,'approved','ovt_'||repeat('a',64),repeat('1',64),NULL,NULL,'Fixture independent listing and receipt matched');
 IF NOT ok THEN RAISE EXCEPTION 'approval'; END IF;
 IF teyza_referrals.review(id,'fulfilled',NULL,NULL,'voucher','fixture-voucher-1','Missing inviter choice must be rejected') THEN RAISE EXCEPTION 'fulfil without inviter choice'; END IF;
END $$;
RESET ROLE;
DO $$
DECLARE id uuid; buyer_at timestamptz; inviter_at timestamptz; r jsonb;
BEGIN
 SELECT c.id INTO STRICT id FROM teyza_referrals.claims c WHERE c.invitee_uid='friend';
 SELECT auth_created INTO STRICT buyer_at FROM teyza_referrals.accounts WHERE uid='friend';
 SELECT auth_created INTO STRICT inviter_at FROM teyza_referrals.accounts WHERE uid='inviter';
 r:=teyza_referrals.request('friend',repeat('d',64),buyer_at,'reward_request',jsonb_build_object('id',id,'choice','cash'));
 IF r->>'status'<>'409' THEN RAISE EXCEPTION 'buyer cannot claim reward'; END IF;
 r:=teyza_referrals.request('inviter',repeat('a',64),inviter_at,'reward_request',jsonb_build_object('id',id,'choice','voucher'));
 IF r->>'status'<>'200' OR r#>>'{result,availableRewards,0,choice}'<>'voucher' THEN RAISE EXCEPTION 'inviter choice'; END IF;
END $$;
SET ROLE teyza_referral_reviewer;
DO $$
DECLARE id uuid; ok boolean;
BEGIN
 SELECT claim_id INTO STRICT id FROM teyza_referrals.review_queue();
 IF teyza_referrals.review(id,'fulfilled',NULL,NULL,'cash','fixture-cash-1','Incorrect reward type attempt') THEN RAISE EXCEPTION 'wrong reward type'; END IF;
 ok:=teyza_referrals.review(id,'fulfilled',NULL,NULL,'voucher','fixture-voucher-1','Fixture voucher issued outside this test');
 IF NOT ok OR teyza_referrals.review(id,'fulfilled',NULL,NULL,'cash','fixture-payment-2','Duplicate fulfilment attempt') THEN RAISE EXCEPTION 'fulfil exactly once'; END IF;
 IF has_function_privilege(current_user,'teyza_referrals.request(text,text,timestamptz,text,jsonb,bytea,text)','EXECUTE') THEN RAISE EXCEPTION 'reviewer can impersonate shopper'; END IF;
END $$;
RESET ROLE;
DO $$
DECLARE owner jsonb; buyer jsonb;
BEGIN
 owner:=teyza_referrals.dashboard('inviter');buyer:=teyza_referrals.dashboard('friend');
 IF owner->>'fulfilledCents'<>'5000' OR owner->>'fulfilled'<>'1' OR buyer->>'fulfilledCents'<>'0' OR buyer->>'myProofStatus'<>'fulfilled' THEN RAISE EXCEPTION 'reward beneficiary'; END IF;
 IF (SELECT count(*) FROM teyza_referrals.review_audit)<>2 THEN RAISE EXCEPTION 'audit'; END IF;
END $$;
ROLLBACK;
