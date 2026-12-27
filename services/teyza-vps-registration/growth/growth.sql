BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE teyza_agent_assist.growth_release_control (singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), enabled boolean NOT NULL DEFAULT false);
INSERT INTO teyza_agent_assist.growth_release_control(singleton) VALUES(true);
CREATE TABLE teyza_agent_assist.growth_pilot_agents (agent_uid text PRIMARY KEY);
REVOKE ALL ON teyza_agent_assist.growth_release_control,teyza_agent_assist.growth_pilot_agents FROM PUBLIC,teyza_agent_native;
CREATE TABLE teyza_agent_assist.growth_assessments (
 id uuid PRIMARY KEY, agent_uid text NOT NULL, answers jsonb NOT NULL, recommendation jsonb NOT NULL,
 consent jsonb NOT NULL, contact jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '180 days',
 due_date date, followups jsonb NOT NULL DEFAULT '[]', share_log jsonb NOT NULL DEFAULT '[]', case_id uuid
);
CREATE INDEX growth_assessments_agent_due ON teyza_agent_assist.growth_assessments(agent_uid,due_date);
REVOKE ALL ON teyza_agent_assist.growth_assessments FROM PUBLIC,teyza_agent_native;
CREATE FUNCTION teyza_agent_assist.growth_request(p_hash text,p_action text,p_body jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
DECLARE who jsonb; uid text; a teyza_agent_assist.growth_assessments%ROWTYPE; id_value uuid;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('status',401); END IF;
 who:=teyza_agent_assist.native_agent_session_find(p_hash); uid:=who->>'uid';
 IF who->>'kind' IS DISTINCT FROM 'agent' OR uid IS NULL OR NOT coalesce(teyza_agent_assist.native_agent_eligible(uid),false) THEN RETURN jsonb_build_object('status',401); END IF;
 IF NOT coalesce((SELECT enabled FROM teyza_agent_assist.growth_release_control WHERE singleton),false) AND NOT EXISTS(SELECT 1 FROM teyza_agent_assist.growth_pilot_agents WHERE agent_uid=uid) THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_action='list' THEN
  RETURN jsonb_build_object('status',200,'rows',coalesce((SELECT jsonb_agg(x ORDER BY x->>'created_at' DESC) FROM
   (SELECT jsonb_build_object('id',id,'name',answers->>'name','title',recommendation->'solution'->>'title','due_date',due_date,'created_at',created_at,'case_id',case_id,'followup_allowed',consent->>'followup'='true') x
    FROM teyza_agent_assist.growth_assessments WHERE agent_uid=uid AND expires_at>clock_timestamp() ORDER BY created_at DESC LIMIT 200) t),'[]'::jsonb));
 END IF;
 IF p_action='create' THEN
  IF p_body->'consent'->>'assessment' IS DISTINCT FROM 'true' OR p_body->'consent'->>'reviewed' IS DISTINCT FROM 'true' OR p_body->'consent'->>'version' IS DISTINCT FROM 'growth-consent-v1' THEN RETURN jsonb_build_object('status',400); END IF;
  PERFORM pg_advisory_xact_lock(hashtext(uid));
  IF (SELECT count(*) FROM teyza_agent_assist.growth_assessments WHERE agent_uid=uid AND created_at>clock_timestamp()-interval '24 hours')>=40 THEN RETURN jsonb_build_object('status',429); END IF;
  id_value:=(p_body->>'id')::uuid;
  INSERT INTO teyza_agent_assist.growth_assessments(id,agent_uid,answers,recommendation,consent,contact,due_date)
  VALUES(id_value,uid,p_body->'answers',p_body->'recommendation',p_body->'consent',p_body->'contact',
    CASE WHEN p_body->'consent'->>'followup'='true' THEN (p_body->>'due_date')::date END)
  ON CONFLICT DO NOTHING;
  SELECT * INTO a FROM teyza_agent_assist.growth_assessments WHERE id=id_value AND agent_uid=uid AND expires_at>clock_timestamp();
  IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'record',to_jsonb(a)-'agent_uid');
 END IF;
 id_value:=(p_body->>'id')::uuid;
 SELECT * INTO a FROM teyza_agent_assist.growth_assessments WHERE id=id_value AND agent_uid=uid AND expires_at>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 IF p_action='get' THEN
  RETURN jsonb_build_object('status',200,'record',to_jsonb(a)-'agent_uid',
    'registration',CASE WHEN a.case_id IS NOT NULL THEN (SELECT x FROM jsonb_array_elements(coalesce(teyza_agent_assist.native_case_list(uid),'[]'::jsonb)) x WHERE x->>'id'=a.case_id::text LIMIT 1) ELSE NULL END);
 ELSIF p_action='follow' THEN
  IF a.consent->>'followup' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status',403); END IF;
  IF jsonb_array_length(a.followups)>=60 THEN RETURN jsonb_build_object('status',409); END IF;
  UPDATE teyza_agent_assist.growth_assessments SET followups=followups||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'outcome',p_body->>'outcome','progress',p_body->>'progress','next_action',p_body->>'next_action')),due_date=(p_body->>'due_date')::date WHERE id=id_value RETURNING * INTO a;
 ELSIF p_action='share' THEN
  IF p_body->>'channel' NOT IN ('email','whatsapp') OR a.consent->>(p_body->>'channel') IS DISTINCT FROM 'true' OR coalesce(a.contact->>(p_body->>'channel'),'')='' THEN RETURN jsonb_build_object('status',403); END IF;
  IF jsonb_array_length(a.share_log)>=60 THEN RETURN jsonb_build_object('status',409); END IF;
  UPDATE teyza_agent_assist.growth_assessments SET share_log=share_log||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'channel',p_body->>'channel','state','prepared_not_confirmed_sent')) WHERE id=id_value RETURNING * INTO a;
 ELSIF p_action='link' THEN
  IF a.consent->>'signup' IS DISTINCT FROM 'true' OR a.answers->>'teyzaStatus' IS DISTINCT FROM 'new' OR a.case_id IS NOT NULL THEN RETURN jsonb_build_object('status',409); END IF;
  IF NOT EXISTS(SELECT 1 FROM teyza_agent_assist.cases c WHERE c.id=(p_body->>'case_id')::uuid AND c.agent_uid=uid AND lower(trim(c.details->>'name'))=lower(trim(a.answers->>'name'))) THEN RETURN jsonb_build_object('status',404); END IF;
  UPDATE teyza_agent_assist.growth_assessments SET case_id=(p_body->>'case_id')::uuid WHERE id=id_value RETURNING * INTO a;
 ELSIF p_action='withdraw' THEN
  UPDATE teyza_agent_assist.growth_assessments SET contact='{}', consent=consent||jsonb_build_object('email',false,'whatsapp',false,'followup',false,'signup',false,'withdrawn_at',clock_timestamp()),due_date=NULL WHERE id=id_value RETURNING * INTO a;
 ELSIF p_action='delete' THEN
  DELETE FROM teyza_agent_assist.growth_assessments WHERE id=id_value; RETURN jsonb_build_object('status',200,'deleted',true);
 ELSE RETURN jsonb_build_object('status',404); END IF;
 RETURN jsonb_build_object('status',200,'record',to_jsonb(a)-'agent_uid');
END $$;
CREATE FUNCTION teyza_agent_assist.growth_purge()
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,teyza_agent_assist,pg_temp AS $$
 DELETE FROM teyza_agent_assist.growth_assessments WHERE expires_at<=clock_timestamp()
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.growth_request(text,text,jsonb),teyza_agent_assist.growth_purge() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.growth_request(text,text,jsonb),teyza_agent_assist.growth_purge() TO teyza_agent_native;
DO $$ BEGIN
 IF teyza_agent_assist.growth_request(repeat('0',64),'list','{}') ->> 'status' <> '401' OR (SELECT enabled FROM teyza_agent_assist.growth_release_control WHERE singleton) OR has_table_privilege('teyza_agent_native','teyza_agent_assist.growth_release_control','INSERT,UPDATE,DELETE') OR has_table_privilege('teyza_agent_native','teyza_agent_assist.growth_pilot_agents','INSERT,UPDATE,DELETE') OR has_table_privilege('teyza_agent_native','teyza_agent_assist.growth_assessments','SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Growth access isolation failed'; END IF;
END $$;
COMMIT;
