-- Install separately from phone identity; no registration or payment changes.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
-- Staff authority is the existing VPS Admin session, not a Firebase role.
CREATE OR REPLACE FUNCTION teyza_agent_assist.admin_create_agent(p_token bytea,p_id uuid,p_name text,p_email text,p_hash text,p_last4 text,p_province text,p_area text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE staff uuid;
BEGIN
 staff:=teyza_registration.active_admin(p_token);
 IF staff IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 2 AND 160
 OR p_email IS NULL OR length(p_email)>254 OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$'
 OR p_last4 IS NULL OR p_last4 !~ '^[0-9]{4}$'
 OR p_province IS NULL OR p_province NOT IN ('Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape')
 OR p_area IS NULL OR length(btrim(p_area)) NOT BETWEEN 2 AND 120 THEN RETURN jsonb_build_object('status',400); END IF;
 INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by)
 VALUES(p_id,btrim(p_name),lower(btrim(p_email)),p_hash,p_last4,p_province,btrim(p_area),staff::text)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',201,'result',jsonb_build_object('schema',1,'id',p_id,'state','awaiting_password_setup'));
END $$;
CREATE OR REPLACE FUNCTION teyza_agent_assist.admin_agent_list(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,pg_temp AS $$
DECLARE staff uuid; rows jsonb;
BEGIN
 staff:=teyza_registration.active_admin(p_token);
 IF staff IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC),'[]'::jsonb) INTO rows
 FROM (SELECT id,name,email,last4,province,area,state,created_at FROM teyza_agent_assist.agent_profiles ORDER BY created_at DESC LIMIT 500) a;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'agents',rows));
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.admin_create_agent(bytea,uuid,text,text,text,text,text,text),teyza_agent_assist.admin_agent_list(bytea) FROM PUBLIC;

-- Only two session-checked operations exposed to the existing staff service.
GRANT USAGE ON SCHEMA teyza_agent_assist TO teyza_staff_app;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.admin_create_agent(bytea,uuid,text,text,text,text,text,text),teyza_agent_assist.admin_agent_list(bytea) TO teyza_staff_app;
COMMIT;
