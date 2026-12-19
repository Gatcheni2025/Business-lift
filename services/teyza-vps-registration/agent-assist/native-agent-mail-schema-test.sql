\set ON_ERROR_STOP on
\ir native-agent-mail.sql
BEGIN;
DO $$
DECLARE ai uuid:=gen_random_uuid(); h text:=repeat('c',64); r jsonb;
BEGIN
 INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by)
 VALUES(ai,'Mail fixture agent','mail-fixture@example.invalid',repeat('a',64),'0001','KwaZulu-Natal','Durban','fixture');
 r:=teyza_agent_assist.admin_issue_native_agent_invite(decode(repeat('ab',32),'hex'),ai,h);
 IF r->>'status' IS DISTINCT FROM '201' THEN RAISE EXCEPTION 'Fixture invite unavailable'; END IF;
 IF teyza_agent_assist.native_agent_invite_claim_delivery(h,'other@example.invalid') THEN RAISE EXCEPTION 'Wrong recipient accepted'; END IF;
 IF NOT teyza_agent_assist.native_agent_invite_claim_delivery(h,'mail-fixture@example.invalid') THEN RAISE EXCEPTION 'Delivery reservation failed'; END IF;
 IF teyza_agent_assist.native_agent_invite_claim_delivery(h,'mail-fixture@example.invalid') THEN RAISE EXCEPTION 'Duplicate send accepted'; END IF;
 IF NOT teyza_agent_assist.native_agent_invite_finish_delivery(h,'unconfirmed') THEN RAISE EXCEPTION 'Unconfirmed delivery not recorded'; END IF;
 IF teyza_agent_assist.native_agent_invite_finish_delivery(h,'accepted') THEN RAISE EXCEPTION 'Delivery state overwritten'; END IF;
 IF has_function_privilege('teyza_staff_app','teyza_agent_assist.native_agent_invite_claim_delivery(text,text)','EXECUTE')
 OR has_table_privilege('teyza_staff_app','teyza_agent_assist.native_agent_invite_deliveries','SELECT') THEN RAISE EXCEPTION 'Mail privilege exposed'; END IF;
END $$;
ROLLBACK;
SELECT 'Native agent invite mail delivery reservation and recipient isolation passed' AS result;
