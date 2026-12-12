\set ON_ERROR_STOP on
BEGIN;
SET ROLE teyza_referral_api;
DO $$
DECLARE r jsonb; t timestamptz:=clock_timestamp()-interval '1 day'; before_created timestamptz; after_created timestamptz; i int; code text;
BEGIN
 r:=teyza_referrals.challenge_request('continuing-owner',repeat('a',64),t,'challenge_dashboard','{}');
 code:=r#>>'{result,code}';
 IF r#>>'{result,challenge,rewardCents}' IS DISTINCT FROM '5000' OR r#>>'{result,continuing,unlocked}' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'initial R50 and locked R1'; END IF;
 FOR i IN 1..9 LOOP
  r:=teyza_referrals.challenge_request('continuing-owner',repeat('a',64),t,'challenge_confirm',jsonb_build_object('eventId',lpad(i::text,32,'0'),'confirmed',true));
 END LOOP;
 before_created:=clock_timestamp();
 r:=teyza_referrals.challenge_request('continuing-before',repeat('b',64),before_created,'challenge_join',jsonb_build_object('code',code));
 IF r->>'status' IS DISTINCT FROM '200' THEN RAISE EXCEPTION 'pre-unlock join'; END IF;
 r:=teyza_referrals.challenge_request('continuing-owner',repeat('a',64),t,'challenge_dashboard','{}');
 IF r#>>'{result,challenge,joined}' IS DISTINCT FROM '1' OR r#>>'{result,continuing,earnedCents}' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'no R1 before R50'; END IF;
 r:=teyza_referrals.challenge_request('continuing-owner',repeat('a',64),t,'challenge_continuing_request','{"choice":"cash","eventId":"11111111111111111111111111111111"}');
 IF r->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'locked withdrawal'; END IF;
 r:=teyza_referrals.challenge_request('continuing-owner',repeat('a',64),t,'challenge_confirm',jsonb_build_object('eventId',lpad('10',32,'0'),'confirmed',true));
 IF r#>>'{result,challenge,status}' IS DISTINCT FROM 'earned' OR r#>>'{result,continuing,unlocked}' IS DISTINCT FROM 'true' OR r#>>'{result,continuing,earnedCents}' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'unlock without retroactive credit'; END IF;
 r:=teyza_referrals.challenge_request('continuing-before',repeat('b',64),before_created,'challenge_join',jsonb_build_object('code',code));
 IF r->>'status' IS DISTINCT FROM '200' THEN RAISE EXCEPTION 'pre-unlock retry'; END IF;
 r:=teyza_referrals.challenge_request('continuing-owner',repeat('a',64),t,'challenge_reward_request','{"choice":"cash"}');
 IF r->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'R50 still requires proof'; END IF;
 after_created:=clock_timestamp();
 r:=teyza_referrals.challenge_request('continuing-after',repeat('c',64),after_created,'challenge_join',jsonb_build_object('code',code));
 IF r->>'status' IS DISTINCT FROM '200' THEN RAISE EXCEPTION 'post-unlock join'; END IF;
 r:=teyza_referrals.challenge_request('continuing-after',repeat('c',64),after_created,'challenge_join',jsonb_build_object('code',code));
 IF r->>'status' IS DISTINCT FROM '200' THEN RAISE EXCEPTION 'duplicate join retry'; END IF;
 r:=teyza_referrals.challenge_request('continuing-owner',repeat('a',64),t,'challenge_dashboard','{}');
 IF r#>>'{result,challenge,status}' IS DISTINCT FROM 'earned' OR r#>>'{result,continuing,availableCents}' IS DISTINCT FROM '100' THEN RAISE EXCEPTION 'R1 before R50 withdrawal'; END IF;
 r:=teyza_referrals.challenge_request('continuing-owner',repeat('a',64),t,'challenge_continuing_request','{"choice":"wicode","eventId":"22222222222222222222222222222222"}');
 IF r#>>'{result,continuing,pendingCents}' IS DISTINCT FROM '100' OR r#>>'{result,continuing,availableCents}' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'claim allocated'; END IF;
 r:=teyza_referrals.challenge_request('continuing-later',repeat('d',64),clock_timestamp(),'challenge_join',jsonb_build_object('code',code));
 r:=teyza_referrals.challenge_request('continuing-owner',repeat('a',64),t,'challenge_continuing_request','{"choice":"wicode","eventId":"22222222222222222222222222222222"}');
 IF r#>>'{result,continuing,pendingCents}' IS DISTINCT FROM '100' OR r#>>'{result,continuing,availableCents}' IS DISTINCT FROM '100' THEN RAISE EXCEPTION 'retry cannot spend new credits'; END IF;
 IF has_table_privilege(current_user,'teyza_referrals.continuing_credits','SELECT') OR has_function_privilege(current_user,'teyza_referrals.continuing_review(uuid,text,text,text)','EXECUTE') OR has_function_privilege(current_user,'teyza_referrals.continuing_request(text,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'API privilege escalation'; END IF;
END $$;
RESET ROLE;
SET ROLE teyza_referral_reviewer;
DO $$
DECLARE id uuid;
BEGIN
 SELECT claim_id INTO STRICT id FROM teyza_referrals.continuing_review_queue() WHERE owner_uid='continuing-owner' AND amount_cents=100 AND choice='wicode';
 IF teyza_referrals.continuing_review(id,'fulfilled','fixture-wicode-one','Premature fulfilment') THEN RAISE EXCEPTION 'premature fulfilment'; END IF;
 IF NOT teyza_referrals.continuing_review(id,'approved',NULL,'New account and invitation reviewed') THEN RAISE EXCEPTION 'approval'; END IF;
 IF NOT teyza_referrals.continuing_review(id,'fulfilled','fixture-wicode-one','Verified external voucher issue') THEN RAISE EXCEPTION 'fulfilment'; END IF;
 IF teyza_referrals.continuing_review(id,'fulfilled','fixture-wicode-two','Attempt duplicate fulfilment') THEN RAISE EXCEPTION 'duplicate payout'; END IF;
END $$;
RESET ROLE;
DO $$
DECLARE r jsonb; t timestamptz;
BEGIN
 SELECT auth_created INTO t FROM teyza_referrals.accounts WHERE uid='continuing-owner';
 r:=teyza_referrals.challenge_request('continuing-owner',repeat('a',64),t,'challenge_dashboard','{}');
 IF r#>>'{result,continuing,earnedCents}' IS DISTINCT FROM '200' OR r#>>'{result,continuing,fulfilledCents}' IS DISTINCT FROM '100' OR r#>>'{result,continuing,availableCents}' IS DISTINCT FROM '100' THEN RAISE EXCEPTION 'settled accounting'; END IF;
END $$;
ROLLBACK;
