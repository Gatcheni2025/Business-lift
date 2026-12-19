-- Native canonical identity namespace. Keep every existing Firebase/social
-- and legacy phone identity exactly as-is. No account, payment or review
-- records are written by this migration.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp;
DO $$
DECLARE sig regprocedure:='teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)'::regprocedure;
 prior text:=pg_get_functiondef(sig); code text; definer name;
 old_issuer constant text:=$old$'firebase:'||r.auth_project||':'||r.provider_id$old$;
 new_issuer constant text:=$new$(CASE WHEN r.auth_project='teyza-vps-native-v1' AND r.provider_id='teyza.phone' THEN 'vps:teyza-vps-native-v1:teyza.phone' ELSE 'firebase:'||r.auth_project||':'||r.provider_id END)$new$;
 owner_anchor constant text:='owner:=gen_random_uuid();';
 native_guard constant text:=$guard$IF r.auth_project='teyza-vps-native-v1' AND (
   r.provider_id IS DISTINCT FROM 'teyza.phone' OR NOT teyza_agent_assist.native_bound_intake(r.intake_id,r.auth_uid))
 THEN RETURN jsonb_build_object('status',409,'error','Native phone identity is not bound'); END IF;
 owner:=gen_random_uuid();$guard$;
BEGIN
 IF array_length(string_to_array(prior,old_issuer),1) IS DISTINCT FROM 3
 OR array_length(string_to_array(prior,owner_anchor),1) IS DISTINCT FROM 2
 OR strpos(prior,'teyza_agent_assist.phone_history_verdict')=0
 OR strpos(prior,'teyza_agent_assist.bound_intake')=0
 OR strpos(prior,'teyza-vps-native-v1')<>0
 OR NOT (SELECT prosecdef FROM pg_proc WHERE oid=sig)
 THEN RAISE EXCEPTION 'Live approval function differs from reviewed native patch anchors'; END IF;
 SELECT pg_get_userbyid(proowner) INTO definer FROM pg_proc WHERE oid=sig;
 IF definer IS NULL OR definer='PUBLIC' THEN RAISE EXCEPTION 'Unexpected approval definer role'; END IF;
 -- Preserve existing privileges. Only the actual review function owner
 -- needs this additional boolean binding selector.
 EXECUTE format('GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_bound_intake(uuid,text) TO %I',definer);
 code:=replace(replace(prior,old_issuer,new_issuer),owner_anchor,native_guard);
 EXECUTE code;
 IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=sig) IS DISTINCT FROM definer
 OR NOT (SELECT prosecdef FROM pg_proc WHERE oid=sig)
 THEN RAISE EXCEPTION 'Approval definer changed'; END IF;
END $$;
COMMIT;
