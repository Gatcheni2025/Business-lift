\set ON_ERROR_STOP on
\ir native-case-session.sql
\ir native-owner-proof-clock.sql
DO $$ BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='teyza_agent_native') THEN CREATE ROLE teyza_agent_native NOLOGIN; END IF;
END $$;
\ir native-password-ticket.sql
BEGIN;
DO $$
DECLARE ai uuid:=gen_random_uuid(); ci uuid:=gen_random_uuid(); ag text; own text; proof uuid; cl uuid; who uuid;
  r jsonb; q uuid; h text:=repeat('b',64); source text:=repeat('e',64); mobile text:='+27710000002'; sid text:='VE'||repeat('b',32);
BEGIN
 ag:='teyza-native-agent-'||ai::text; own:='teyza-vps-phone-'||ci::text;
 INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by,auth_uid,state)
 VALUES(ai,'Native E2E Agent','native-e2e@example.invalid',repeat('a',64),'0001','KwaZulu-Natal','Durban','fixture',ag,'approved');
 INSERT INTO teyza_agent_assist.native_agent_credentials(uid,algorithm,salt,hash,email_verified_at)
 VALUES(ag,'scrypt-32768-8-3-v1',repeat('a',32),repeat('a',64),clock_timestamp());
 IF NOT teyza_agent_assist.native_case_create(ci,ag,h,'0002',repeat('c',64),'{"name":"Fixture shop","ownerPermission":true}') THEN RAISE EXCEPTION 'Case reservation failed'; END IF;
 IF teyza_agent_assist.native_case_create(gen_random_uuid(),ag,h,'0002',repeat('d',64),'{"name":"Duplicate","ownerPermission":true}') THEN RAISE EXCEPTION 'Phone cooldown bypassed'; END IF;
 IF teyza_agent_assist.native_case_claim(repeat('c',64)) IS NOT NULL THEN RAISE EXCEPTION 'Claim before SMS'; END IF;
 IF NOT teyza_agent_assist.native_case_sent(ci,sid) THEN RAISE EXCEPTION 'Record SMS failed'; END IF;
 r:=teyza_agent_assist.native_case_list(ag);
 IF jsonb_array_length(r)<>1 OR r#>>'{0,state}' IS DISTINCT FROM 'invited' OR (r->0) ? 'token_hash' THEN RAISE EXCEPTION 'Unsafe case list'; END IF;
 r:=teyza_agent_assist.native_case_claim(repeat('c',64));
 IF r->>'id' IS DISTINCT FROM ci::text THEN RAISE EXCEPTION 'Case claim failed'; END IF;
 cl:=(r->>'claimId')::uuid;
 IF teyza_agent_assist.native_case_claim(repeat('c',64)) IS NOT NULL THEN RAISE EXCEPTION 'Concurrent claim accepted'; END IF;
 IF NOT teyza_agent_assist.native_case_release(ci,cl) THEN RAISE EXCEPTION 'Wrong OTP release failed'; END IF;
 r:=teyza_agent_assist.native_case_claim(repeat('c',64));cl:=(r->>'claimId')::uuid;
 r:=teyza_agent_assist.native_admit_verified_phone(ci,cl,own,mobile,h,sid);
 IF r->>'status' IS DISTINCT FROM '200' THEN RAISE EXCEPTION 'Native owner admission failed: %',r; END IF;
 proof:=(r->>'proofId')::uuid;who:=(r->>'intakeId')::uuid;
 IF NOT EXISTS(SELECT FROM teyza_agent_assist.owner_otp_proofs WHERE id=proof AND expires_at-created_at=interval '5 minutes') THEN RAISE EXCEPTION 'Initial OTP proof timestamp interval differs'; END IF;
 IF NOT teyza_agent_assist.native_owner_pending(own) OR teyza_agent_assist.native_owner_phone(own)#>>'{}' IS DISTINCT FROM mobile
 OR teyza_agent_assist.native_owner_binding(own)->>'phoneHash' IS DISTINCT FROM h
 OR NOT teyza_agent_assist.native_owner_proof(own,proof,'initial_password') THEN RAISE EXCEPTION 'Native owner binding invalid'; END IF;
 IF NOT teyza_agent_assist.native_owner_session_issue(own,proof,NULL,repeat('1',64)) THEN RAISE EXCEPTION 'OTP session issuance failure'; END IF;
 IF teyza_agent_assist.native_owner_session_issue(own,proof,NULL,repeat('2',64)) THEN RAISE EXCEPTION 'OTP session replay or issuance failure'; END IF;
 IF teyza_agent_assist.native_owner_session_find(repeat('1',64))->>'uid' IS DISTINCT FROM own THEN RAISE EXCEPTION 'Owner session not found'; END IF;
 IF NOT teyza_agent_assist.native_password_ticket_issue(repeat('7',64),own,proof)
 OR teyza_agent_assist.native_password_ticket_issue(repeat('8',64),own,proof)
 OR NOT teyza_agent_assist.native_password_ticket_matches(repeat('7',64),h)
 OR teyza_agent_assist.native_password_ticket_matches(repeat('7',64),repeat('a',64)) THEN RAISE EXCEPTION 'Ticket binding failure'; END IF;
 UPDATE teyza_agent_assist.native_password_tickets SET expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=repeat('7',64);
 IF teyza_agent_assist.native_password_ticket_redeem(repeat('7',64),'scrypt-32768-8-3-v1',repeat('d',32),repeat('f',64)) THEN RAISE EXCEPTION 'Expired ticket redeemed'; END IF;
 UPDATE teyza_agent_assist.native_password_tickets SET expires_at=clock_timestamp()+interval '1 minute' WHERE token_hash=repeat('7',64);
 IF NOT teyza_agent_assist.native_password_ticket_reserve(repeat('7',64),source)
 OR NOT teyza_agent_assist.native_password_ticket_redeem(repeat('7',64),'scrypt-32768-8-3-v1',repeat('d',32),repeat('f',64))
 OR teyza_agent_assist.native_password_ticket_redeem(repeat('7',64),'scrypt-32768-8-3-v1',repeat('d',32),repeat('a',64)) THEN RAISE EXCEPTION 'Ticket initial password or replay failure'; END IF;
 IF has_table_privilege('teyza_agent_native','teyza_agent_assist.native_password_tickets','SELECT') THEN RAISE EXCEPTION 'Private setup table exposed'; END IF;
 IF teyza_agent_assist.native_owner_password_initial(own,proof,h,'scrypt-32768-8-3-v1',repeat('d',32),repeat('a',64)) THEN RAISE EXCEPTION 'Initial password failure or overwrite'; END IF;
 IF teyza_agent_assist.native_owner_password_lookup(h)->>'uid' IS DISTINCT FROM own
 OR NOT teyza_agent_assist.native_owner_session_issue(own,NULL,1,repeat('3',64))
 OR teyza_agent_assist.native_owner_session_issue(own,NULL,2,repeat('4',64)) THEN RAISE EXCEPTION 'Credential version not enforced'; END IF;
 FOR i IN 1..4 LOOP
  IF NOT teyza_agent_assist.native_owner_login_attempt(h,source) THEN RAISE EXCEPTION 'Unexpected login attempt denial'; END IF;
 END LOOP;
 IF teyza_agent_assist.native_owner_login_attempt(h,source) THEN RAISE EXCEPTION 'Unbounded login attempts'; END IF;
 r:=teyza_agent_assist.native_owner_login_otp_reserve(h,source,repeat('5',64));q:=(r->>'id')::uuid;
 IF r->>'uid' IS DISTINCT FROM own OR NOT teyza_agent_assist.native_owner_login_otp_sent(q,'VE'||repeat('a',32)) THEN RAISE EXCEPTION 'Owner login OTP reserve failed'; END IF;
 r:=teyza_agent_assist.native_owner_login_otp_claim(repeat('5',64));cl:=(r->>'claimId')::uuid;
 r:=teyza_agent_assist.native_owner_login_otp_consume(q,cl,own);proof:=(r->>'proofId')::uuid;
 IF NOT EXISTS(SELECT FROM teyza_agent_assist.owner_otp_proofs WHERE id=proof AND expires_at-created_at=interval '5 minutes') THEN RAISE EXCEPTION 'Login OTP proof timestamp interval differs'; END IF;
 IF NOT teyza_agent_assist.native_owner_session_issue(own,proof,NULL,repeat('6',64))
 OR teyza_agent_assist.native_owner_login_otp_consume(q,cl,own) IS NOT NULL THEN RAISE EXCEPTION 'OTP login session or replay failure'; END IF;
 IF NOT teyza_agent_assist.native_owner_session_revoke(repeat('3',64)) THEN RAISE EXCEPTION 'Owner revoke failed'; END IF;
 IF teyza_agent_assist.native_owner_session_find(repeat('3',64)) IS NOT NULL THEN RAISE EXCEPTION 'Revoked owner session active'; END IF;
 UPDATE teyza_agent_assist.owner_bindings SET state='disabled' WHERE uid=own;
 IF teyza_agent_assist.native_owner_session_find(repeat('6',64)) IS NOT NULL OR teyza_agent_assist.native_owner_password_lookup(h) IS NOT NULL THEN RAISE EXCEPTION 'Disabled owner session active'; END IF;
 IF has_function_privilege('teyza_staff_app','teyza_agent_assist.native_owner_password_lookup(text)','EXECUTE') THEN RAISE EXCEPTION 'Staff password lookup allowed'; END IF;
END $$;
ROLLBACK;
SELECT 'Native case, owner OTP, session and credential repository fixtures passed' AS result;
