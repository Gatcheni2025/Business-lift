BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE TABLE IF NOT EXISTS teyza_work.agent_applications(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 profile_id uuid UNIQUE NOT NULL REFERENCES teyza_work.profiles(id) ON DELETE CASCADE,
 message text NOT NULL CHECK(length(message) BETWEEN 1 AND 1000),
 cv_sha text NOT NULL, cv_saved timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON teyza_work.agent_applications FROM PUBLIC,teyza_commerce_api,teyza_staff_app;
DO $migration$
DECLARE src text; a text; b text;
BEGIN
 src:=pg_get_functiondef('teyza_registration.work_136(text,text,text,text,text,text,text,jsonb)'::regprocedure);
 a:=' IF p_action=''profile_get'' THEN';
 b:=$body$ IF p_action='agent_apply' THEN
  IF p_mode IS DISTINCT FROM 'social' OR me IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
  IF jsonb_typeof(d->'message') IS DISTINCT FROM 'string' OR d-'message'<>'{}'::jsonb OR length(btrim(d->>'message')) NOT BETWEEN 1 AND 1000 OR d->>'message' !~ '[^[:space:]]' THEN RETURN jsonb_build_object('status',400); END IF;
  PERFORM 1 FROM teyza_work.profiles WHERE id=me FOR UPDATE;
  INSERT INTO teyza_work.agent_applications(profile_id,message,cv_sha,cv_saved)
   SELECT me,btrim(d->>'message'),p.sha,p.saved_at FROM teyza_work.pdfs p WHERE p.profile_id=me
   ON CONFLICT(profile_id) DO NOTHING;
  IF NOT EXISTS(SELECT FROM teyza_work.agent_applications WHERE profile_id=me) THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('submitted',true));
 ELSIF p_action='profile_get' THEN$body$;
 IF strpos(src,b)=0 THEN
  IF strpos(src,a)=0 OR strpos(src,'''pdfReady'',EXISTS')=0 OR strpos(src,'agent_apply')>0 THEN RAISE EXCEPTION 'Work function differs'; END IF;
  EXECUTE replace(replace(src,a,b),'''pdfReady'',EXISTS',$field$'agentApplied',EXISTS(SELECT FROM teyza_work.agent_applications aa WHERE aa.profile_id=profiles.id),'pdfReady',EXISTS$field$);
 END IF;
 src:=pg_get_functiondef('teyza_registration.work_admin_136(bytea,text,jsonb)'::regprocedure);
 a:=' IF p_action=''list'' THEN';
 b:=$body$ IF p_action='agent_inbox' THEN
  IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(x),'[]'::jsonb)) INTO j FROM (
   SELECT aa.id,aa.created_at,aa.message,p.details->>'name' AS name,p.details->>'area' AS area,
    EXISTS(SELECT FROM teyza_work.pdfs cv WHERE cv.profile_id=aa.profile_id AND cv.sha=aa.cv_sha AND cv.saved_at=aa.cv_saved) AS available
   FROM teyza_work.agent_applications aa JOIN teyza_work.profiles p ON p.id=aa.profile_id
   ORDER BY aa.created_at DESC,aa.id LIMIT 20 OFFSET least(1000000,greatest(0,(d->>'offset')::integer))
  ) x;
 ELSIF p_action='agent_cv' THEN
  IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
  n:=(d->>'offset')::integer;
  SELECT jsonb_build_object('total',octet_length(cv.bytes),'chunk',encode(substring(cv.bytes FROM n+1 FOR 9000),'base64')) INTO j
   FROM teyza_work.agent_applications aa JOIN teyza_work.pdfs cv ON cv.profile_id=aa.profile_id AND cv.sha=aa.cv_sha AND cv.saved_at=aa.cv_saved
   WHERE aa.id=(d->>'id')::uuid AND n BETWEEN 0 AND octet_length(cv.bytes)-1;
  IF j IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 ELSIF p_action='list' THEN$body$;
 IF strpos(src,b)=0 THEN
  IF strpos(src,a)=0 OR strpos(src,'agent_inbox')>0 OR strpos(src,'who:=teyza_registration.active_admin(p_token)')=0 THEN RAISE EXCEPTION 'Admin function differs'; END IF;
  EXECUTE replace(src,a,b);
 END IF;
 IF teyza_registration.work_admin_136(decode(repeat('00',32),'hex'),'agent_inbox','{}')->>'status' IS DISTINCT FROM '403' THEN RAISE EXCEPTION 'Admin gate failed'; END IF;
END $migration$;
COMMIT;
