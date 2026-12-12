\set ON_ERROR_STOP on
BEGIN;
SET ROLE teyza_referral_api;
DO $$
DECLARE r jsonb; p jsonb; t timestamptz:=clock_timestamp()-interval '1 day'; i int; mycode text;
BEGIN
 r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_dashboard','{}');
 IF r#>>'{result,challenge,status}' IS DISTINCT FROM 'locked' THEN RAISE EXCEPTION 'initial reward'; END IF;
 mycode:=r#>>'{result,code}';
 PERFORM teyza_referrals.request('share10-earner',repeat('a',64),t,'share',jsonb_build_object('eventId',repeat('f',32)));
 r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_confirm',jsonb_build_object('eventId',repeat('a',32),'confirmed',false));
 IF r->>'status' IS DISTINCT FROM '400' THEN RAISE EXCEPTION 'unconfirmed share'; END IF;
 FOR i IN 1..9 LOOP
  r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_confirm',jsonb_build_object('eventId',lpad(i::text,32,'0'),'confirmed',true));
 END LOOP;
 IF r#>>'{result,challenge,confirmedShares}' IS DISTINCT FROM '9' OR r#>>'{result,challenge,status}' IS DISTINCT FROM 'locked' THEN RAISE EXCEPTION 'nine shares'; END IF;
 r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_confirm',jsonb_build_object('eventId',lpad('9',32,'0'),'confirmed',true));
 IF r#>>'{result,challenge,confirmedShares}' IS DISTINCT FROM '9' THEN RAISE EXCEPTION 'duplicate event'; END IF;
 r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_claim_ready','{}');
 IF r->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'claim before ten'; END IF;
 r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_join',jsonb_build_object('code',mycode));
 IF r->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'self referral'; END IF;
 r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_confirm',jsonb_build_object('eventId',lpad('10',32,'0'),'confirmed',true));
 IF r#>>'{result,challenge,confirmedShares}' IS DISTINCT FROM '10' OR r#>>'{result,challenge,status}' IS DISTINCT FROM 'earned' OR r#>>'{result,challenge,joined}' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'tenth share earns without a joined friend'; END IF;
 r:=teyza_referrals.challenge_request('share10-friend',repeat('b',64),clock_timestamp(),'challenge_join',jsonb_build_object('code',mycode));
 IF r#>>'{result,challenge,linked}' IS DISTINCT FROM 'true' OR r#>>'{result,challenge,status}' IS DISTINCT FROM 'locked' THEN RAISE EXCEPTION 'friend linked without award'; END IF;
 r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_dashboard','{}');
 IF r#>>'{result,challenge,joined}' IS DISTINCT FROM '1' OR r#>>'{result,joined}' IS DISTINCT FROM '0' THEN RAISE EXCEPTION 'separate join counts'; END IF;
 r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_reward_request','{"choice":"voucher"}');
 IF r->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'no redemption before proof'; END IF;
 p:=jsonb_build_object('merchant','Fixture shop','address','Fixture locality','purchaseDate',(clock_timestamp() AT TIME ZONE 'Africa/Johannesburg')::date::text,'kind','purchase_photo');
 r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_claim',p,decode(repeat('ab',32),'hex'),repeat('e',64));
 IF r#>>'{result,challenge,status}' IS DISTINCT FROM 'pending_review' THEN RAISE EXCEPTION 'own proof submitted'; END IF;
 IF has_table_privilege(current_user,'teyza_referrals.challenge_claims','SELECT') OR has_function_privilege(current_user,'teyza_referrals.challenge_review(uuid,text,text,text,text,text,text)','EXECUTE') OR has_function_privilege(current_user,'teyza_referrals.challenge_review_image(uuid)','EXECUTE') THEN RAISE EXCEPTION 'API role escalation'; END IF;
END $$;
RESET ROLE;
SET ROLE teyza_referral_reviewer;
DO $$
DECLARE c uuid;
BEGIN
 SELECT claim_id INTO STRICT c FROM teyza_referrals.challenge_review_queue() WHERE owner_uid='share10-earner' AND confirmed_shares=10;
 IF teyza_referrals.challenge_review(c,'fulfilled',NULL,NULL,'data','fixture-data-1','Premature fulfilment attempt') THEN RAISE EXCEPTION 'premature fulfilment'; END IF;
 IF NOT teyza_referrals.challenge_review(c,'approved','ovt_'||repeat('a',64),repeat('1',64),NULL,NULL,'Independent listing and purchase verified') THEN RAISE EXCEPTION 'approve'; END IF;
 IF teyza_referrals.challenge_review(c,'fulfilled',NULL,NULL,'data','fixture-data-1','No choice yet') THEN RAISE EXCEPTION 'choice required'; END IF;
 IF has_function_privilege(current_user,'teyza_referrals.challenge_request(text,text,timestamptz,text,jsonb,bytea,text)','EXECUTE') THEN RAISE EXCEPTION 'reviewer impersonation'; END IF;
END $$;
RESET ROLE;
DO $$
DECLARE t timestamptz; r jsonb;
BEGIN
 SELECT auth_created INTO STRICT t FROM teyza_referrals.accounts WHERE uid='share10-earner';
 r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_reward_request','{"choice":"data"}');
 IF r#>>'{result,challenge,rewardChoice}' IS DISTINCT FROM 'data' THEN RAISE EXCEPTION 'data selection'; END IF;
 r:=teyza_referrals.challenge_request('share10-earner',repeat('a',64),t,'challenge_reward_request','{"choice":"airtime"}');
 IF r->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'no changing requested choice'; END IF;
END $$;
SET ROLE teyza_referral_reviewer;
DO $$
DECLARE c uuid;
BEGIN
 SELECT claim_id INTO STRICT c FROM teyza_referrals.challenge_review_queue() WHERE owner_uid='share10-earner';
 IF teyza_referrals.challenge_review(c,'fulfilled',NULL,NULL,'voucher','fixture-voucher-1','Wrong reward type attempt') THEN RAISE EXCEPTION 'wrong reward'; END IF;
 IF NOT teyza_referrals.challenge_review(c,'fulfilled',NULL,NULL,'data','fixture-data-1','Verified external data fulfilment') THEN RAISE EXCEPTION 'fulfilment'; END IF;
 IF teyza_referrals.challenge_review(c,'fulfilled',NULL,NULL,'data','fixture-data-2','Duplicate fulfilment attempt') THEN RAISE EXCEPTION 'duplicate'; END IF;
END $$;
RESET ROLE;
DO $$
BEGIN
 IF teyza_referrals.challenge_dashboard('share10-earner')#>>'{challenge,status}' IS DISTINCT FROM 'fulfilled' OR teyza_referrals.challenge_dashboard('share10-friend')#>>'{challenge,status}' IS DISTINCT FROM 'locked' THEN RAISE EXCEPTION 'owner-only award'; END IF;
 IF (SELECT count(*) FROM teyza_referrals.challenge_audit)<>2 THEN RAISE EXCEPTION 'review audit'; END IF;
END $$;
ROLLBACK;
