\set ON_ERROR_STOP on
BEGIN;
-- Old client sends, even ten of them, have no effect on the verified total.
INSERT INTO teyza_referrals.accounts(uid,identity_hash,auth_created)
 VALUES('signins-owner',repeat('a',64),clock_timestamp()-interval '1 day');
INSERT INTO teyza_referrals.challenge_shares(uid,event_id)
 SELECT 'signins-owner',lpad(i::text,32,'0') FROM generate_series(1,10) i;
DO $$
DECLARE t timestamptz; code text; other text; r jsonb; created timestamptz; i int;
BEGIN
 SELECT a.auth_created,a.code INTO t,code FROM teyza_referrals.accounts a WHERE uid='signins-owner';
 SET LOCAL ROLE teyza_referral_api;
 r:=teyza_referrals.challenge_request('signins-owner',repeat('a',64),t,'challenge_dashboard','{}');
 IF r#>>'{result,challenge,confirmedShares}' IS DISTINCT FROM '0' OR r#>>'{result,challenge,progressBasis}' IS DISTINCT FROM 'verified_signins' THEN RAISE EXCEPTION 'legacy sends counted'; END IF;
 r:=teyza_referrals.challenge_request('signins-owner',repeat('a',64),t,'challenge_confirm',jsonb_build_object('eventId',repeat('c',32),'confirmed',true));
 IF r->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'manual confirmation permitted'; END IF;
 r:=teyza_referrals.challenge_request('signins-owner',repeat('a',64),t,'challenge_join',jsonb_build_object('code',code));
 IF r->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'self referral'; END IF;
 r:=teyza_referrals.challenge_request('existing',repeat('d',64),t,'challenge_join',jsonb_build_object('code',code));
 IF r->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'old account'; END IF;
 r:=teyza_referrals.challenge_request('second-owner',repeat('f',64),t,'challenge_dashboard','{}');
 other:=r#>>'{result,code}';
 FOR i IN 1..11 LOOP
   created:=clock_timestamp();
   FOR j IN 1..2 LOOP
     r:=teyza_referrals.challenge_request('friend-'||i,lpad(i::text,64,'0'),created,'challenge_join',jsonb_build_object('code',code));
     IF r#>>'{result,challenge,linked}' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'join or retry failed % %',i,r; END IF;
   END LOOP;
   r:=teyza_referrals.challenge_request('friend-'||i,lpad(i::text,64,'0'),created,'challenge_join',jsonb_build_object('code',other));
   IF r->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'second inviter'; END IF;
   r:=teyza_referrals.challenge_request('signins-owner',repeat('a',64),t,'challenge_dashboard','{}');
   IF (r#>>'{result,challenge,joined}')::int IS DISTINCT FROM i OR
      (r#>>'{result,challenge,confirmedShares}')::int IS DISTINCT FROM i OR
      (r#>>'{result,continuing,availableCents}')::int IS DISTINCT FROM greatest(0,i-10)*100 OR
      r#>>'{result,challenge,status}' IS DISTINCT FROM (CASE WHEN i<10 THEN 'locked' ELSE 'earned' END)
      THEN RAISE EXCEPTION 'verified progression % %',i,r; END IF;
   r:=teyza_referrals.challenge_request('signins-owner',repeat('a',64),t,'challenge_claim_ready','{}');
   IF (r->>'status')::int IS DISTINCT FROM (CASE WHEN i<10 THEN 409 ELSE 200 END) THEN RAISE EXCEPTION 'proof gate %',i; END IF;
 END LOOP;
 r:=teyza_referrals.challenge_request('signins-owner',repeat('a',64),t,'challenge_reward_request','{"choice":"cash"}');
 IF r->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'redeemed without proof'; END IF;
 r:=teyza_referrals.challenge_request('signins-owner',repeat('a',64),t,'challenge_claim',
   jsonb_build_object('merchant','Test shop','address','Test street','kind','receipt','purchaseDate',(clock_timestamp() AT TIME ZONE 'Africa/Johannesburg')::date),
   decode(repeat('01',32),'hex'),repeat('e',64));
 IF r#>>'{result,challenge,status}' IS DISTINCT FROM 'pending_review' THEN RAISE EXCEPTION 'claim not recorded'; END IF;
 r:=teyza_referrals.challenge_request('signins-owner',repeat('a',64),t,'challenge_continuing_request',jsonb_build_object('choice','cash','eventId',repeat('f',32)));
 IF r#>>'{result,continuing,pendingCents}' IS DISTINCT FROM '100' THEN RAISE EXCEPTION 'R1 allocation'; END IF;
 IF has_table_privilege(current_user,'teyza_referrals.challenge_joins','INSERT') THEN RAISE EXCEPTION 'raw access'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
