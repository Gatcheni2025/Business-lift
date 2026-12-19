-- Atomic OTP proof timestamps. Preserve the five-minute maximum exactly;
-- do not widen the existing constraint, change grants or reissue proofs.
-- Applicable both before and after the native lifecycle migration.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_agent_assist,pg_temp;
DO $$
DECLARE sig regprocedure; prior text; old text; new text;
BEGIN
 sig:='teyza_agent_assist.native_admit_verified_phone(uuid,uuid,text,text,text,text)'::regprocedure;
 prior:=pg_get_functiondef(sig);
 old:=$old$INSERT INTO teyza_agent_assist.owner_otp_proofs(id,uid,purpose,expires_at)
 VALUES(proof,p_uid,'initial_password',now_at+interval '5 minutes');$old$;
 new:=$new$INSERT INTO teyza_agent_assist.owner_otp_proofs(id,uid,purpose,created_at,expires_at)
 VALUES(proof,p_uid,'initial_password',now_at,now_at+interval '5 minutes');$new$;
 IF array_length(string_to_array(prior,old),1) IS DISTINCT FROM 2 OR NOT (SELECT prosecdef FROM pg_proc WHERE oid=sig)
 THEN RAISE EXCEPTION 'Unexpected initial-phone proof function'; END IF;
 EXECUTE replace(prior,old,new);
 sig:='teyza_agent_assist.native_owner_login_otp_consume(uuid,uuid,text)'::regprocedure;
 prior:=pg_get_functiondef(sig);
 old:=$old$INSERT INTO teyza_agent_assist.owner_otp_proofs(id,uid,purpose,expires_at) VALUES(q,p_uid,'login',clock_timestamp()+interval '5 minutes');$old$;
 new:=$new$WITH proof_time AS MATERIALIZED (SELECT clock_timestamp() AS t)
 INSERT INTO teyza_agent_assist.owner_otp_proofs(id,uid,purpose,created_at,expires_at)
 SELECT q,p_uid,'login',t,t+interval '5 minutes' FROM proof_time;$new$;
 IF array_length(string_to_array(prior,old),1) IS DISTINCT FROM 2 OR NOT (SELECT prosecdef FROM pg_proc WHERE oid=sig)
 THEN RAISE EXCEPTION 'Unexpected owner login proof function'; END IF;
 EXECUTE replace(prior,old,new);
END $$;
COMMIT;
