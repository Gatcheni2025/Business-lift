-- Teyza Work: independent free recruitment. No commerce or identity records mutated.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE SCHEMA teyza_work;
REVOKE ALL ON SCHEMA teyza_work FROM PUBLIC;
CREATE TABLE teyza_work.profiles(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor text UNIQUE NOT NULL CHECK(actor~'^[0-9a-f]{64}$'),
 details jsonb NOT NULL, visible boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE teyza_work.pdfs(
 profile_id uuid PRIMARY KEY REFERENCES teyza_work.profiles(id) ON DELETE CASCADE,
 bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 10 AND 524288),
 sha text NOT NULL CHECK(sha~'^[0-9a-f]{64}$'), saved_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE teyza_work.pdf_drafts(
 profile_id uuid PRIMARY KEY REFERENCES teyza_work.profiles(id) ON DELETE CASCADE,
 ticket uuid NOT NULL DEFAULT gen_random_uuid(), bytes bytea NOT NULL DEFAULT ''::bytea,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
 CHECK(octet_length(bytes)<=524288)
);
CREATE TABLE teyza_work.projects(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id),
 details jsonb NOT NULL, state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','closed')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE teyza_work.vacancies(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id),
 details jsonb NOT NULL, state text NOT NULL CHECK(state IN ('pending','published','closed','rejected')) DEFAULT 'pending',
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON teyza_work.vacancies(registration_id,state);
CREATE TABLE teyza_work.applications(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), vacancy_id uuid NOT NULL REFERENCES teyza_work.vacancies(id),
 profile_id uuid NOT NULL REFERENCES teyza_work.profiles(id) ON DELETE CASCADE,
 pdf_sha text,
 state text NOT NULL CHECK(state IN ('applied','shortlisted','interview','hired','declined','withdrawn')) DEFAULT 'applied',
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(vacancy_id,profile_id)
);
CREATE TABLE teyza_work.invitations(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id),
 profile_id uuid NOT NULL REFERENCES teyza_work.profiles(id) ON DELETE CASCADE,
 pdf_sha text,
 message text NOT NULL CHECK(length(message) BETWEEN 10 AND 500), state text NOT NULL CHECK(state IN ('pending','accepted','declined')) DEFAULT 'pending',
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(registration_id,profile_id)
);
CREATE TABLE teyza_work.reports(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), vacancy_id uuid NOT NULL REFERENCES teyza_work.vacancies(id),
 actor text NOT NULL, reason text NOT NULL CHECK(reason IN ('fee','fraud','unsafe','other')), created_at timestamptz NOT NULL DEFAULT now(),
 resolved boolean NOT NULL DEFAULT false, UNIQUE(vacancy_id,actor)
);
CREATE TABLE teyza_work.moderation(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), vacancy_id uuid NOT NULL REFERENCES teyza_work.vacancies(id),
 reviewer uuid NOT NULL, decision text NOT NULL, note text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON ALL TABLES IN SCHEMA teyza_work FROM PUBLIC,teyza_commerce_api,teyza_staff_app;
CREATE FUNCTION teyza_registration.work_136(p_mode text,p_uid text,p_provider text,p_subject text,p_email text,p_hash text,p_action text,d jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_work,pg_temp AS $fn$
DECLARE actor_key text; reg text; me uuid; j jsonb; n integer; target uuid; job teyza_work.vacancies%ROWTYPE; q text; pdf_bytes bytea; pdf_hash text; off integer;
BEGIN
 IF p_mode='native' THEN
  p_uid:=teyza_agent_assist.native_commerce_owner(p_hash);
  IF p_uid IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
  reg:=teyza_agent_assist.native_commerce_registration(p_uid);
  actor_key:=encode(sha256(convert_to(jsonb_build_array('native',p_uid)::text,'UTF8')),'hex');
 ELSIF p_mode='social' AND p_uid IS NOT NULL AND p_subject IS NOT NULL AND p_provider IN ('google.com','apple.com','facebook.com') AND p_email IS NOT NULL THEN
  reg:=teyza_registration.commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
  actor_key:=encode(sha256(convert_to(jsonb_build_array('social',p_uid,p_provider,p_subject)::text,'UTF8')),'hex');
 ELSE RETURN jsonb_build_object('status',401); END IF;
 IF jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status',400); END IF;
 IF reg IS NOT NULL AND NOT EXISTS(SELECT FROM teyza_registration.applications a WHERE a.registration_id=reg AND a.status='approved') THEN reg:=NULL; END IF;
 SELECT id INTO me FROM teyza_work.profiles WHERE profiles.actor=actor_key;
 IF p_action='profile_get' THEN
  SELECT jsonb_build_object('id',id,'details',details,'visible',visible,'pdfReady',EXISTS(SELECT FROM teyza_work.pdfs f WHERE f.profile_id=profiles.id)) INTO j FROM teyza_work.profiles WHERE id=me;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('profile',j,'employer',reg IS NOT NULL));
 ELSIF p_action='profile_save' THEN
  IF (SELECT count(*) FROM jsonb_object_keys(d))<>10 OR NOT d ?& ARRAY['name','headline','area','skills','experience','education','kind','visible','rate','rateUnit']
   OR jsonb_typeof(d->'visible') IS DISTINCT FROM 'boolean' OR d->>'kind' NOT IN ('fulltime','parttime','freelance','temporary','any')
   OR EXISTS(SELECT FROM jsonb_each(d) e WHERE e.key NOT IN ('visible','rate') AND jsonb_typeof(e.value)<>'string')
   OR jsonb_typeof(d->'rate') IS DISTINCT FROM 'number' OR (d->>'rate')::integer NOT BETWEEN 0 AND 1000000 OR d->>'rateUnit' NOT IN ('hour','day','month','project')
   OR length(d->>'name') NOT BETWEEN 2 AND 80 OR length(d->>'headline') NOT BETWEEN 3 AND 100 OR length(d->>'area') NOT BETWEEN 2 AND 100
   OR length(d->>'skills') NOT BETWEEN 2 AND 500 OR length(d->>'experience')>2000 OR length(d->>'education')>1000
  THEN RETURN jsonb_build_object('status',400); END IF;
  INSERT INTO teyza_work.profiles(actor,details,visible) VALUES(actor_key,d-'visible',(d->>'visible')::boolean)
   ON CONFLICT(actor) DO UPDATE SET details=excluded.details,visible=excluded.visible,updated_at=now();
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('saved',true));
 ELSIF p_action='profile_delete' THEN
  DELETE FROM teyza_work.profiles WHERE id=me;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('deleted',true));
 ELSIF p_action='pdf_begin' THEN
  IF me IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
  DELETE FROM teyza_work.pdf_drafts WHERE expires_at<=now();
  INSERT INTO teyza_work.pdf_drafts(profile_id) VALUES(me) ON CONFLICT(profile_id) DO UPDATE SET ticket=gen_random_uuid(),bytes=''::bytea,expires_at=now()+interval '15 minutes' RETURNING ticket INTO target;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('ticket',target));
 ELSIF p_action='pdf_chunk' THEN
  IF me IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
  pdf_bytes:=decode(d->>'base64','base64');off:=(d->>'offset')::integer;
  IF octet_length(pdf_bytes) NOT BETWEEN 1 AND 9000 OR off<0 OR off+octet_length(pdf_bytes)>524288 THEN RETURN jsonb_build_object('status',400); END IF;
  UPDATE teyza_work.pdf_drafts SET bytes=bytes||pdf_bytes WHERE profile_id=me AND ticket=(d->>'ticket')::uuid AND expires_at>now() AND octet_length(bytes)=off;
  GET DIAGNOSTICS n=ROW_COUNT;IF n<>1 THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('offset',off+octet_length(pdf_bytes)));
 ELSIF p_action='pdf_scan_internal' THEN
  SELECT bytes INTO pdf_bytes FROM teyza_work.pdf_drafts WHERE profile_id=me AND ticket=(d->>'ticket')::uuid AND expires_at>now();
  IF pdf_bytes IS NULL OR octet_length(pdf_bytes)<10 THEN RETURN jsonb_build_object('status',404); END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('base64',encode(pdf_bytes,'base64')));
 ELSIF p_action='pdf_publish_internal' THEN
  SELECT bytes INTO pdf_bytes FROM teyza_work.pdf_drafts WHERE profile_id=me AND ticket=(d->>'ticket')::uuid AND expires_at>now() FOR UPDATE;
  IF pdf_bytes IS NULL OR encode(sha256(pdf_bytes),'hex') IS DISTINCT FROM d->>'sha' THEN RETURN jsonb_build_object('status',409); END IF;
  INSERT INTO teyza_work.pdfs(profile_id,bytes,sha) VALUES(me,pdf_bytes,d->>'sha') ON CONFLICT(profile_id) DO UPDATE SET bytes=excluded.bytes,sha=excluded.sha,saved_at=now();
  DELETE FROM teyza_work.pdf_drafts WHERE profile_id=me;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('saved',true));
 ELSIF p_action='pdf_delete' THEN
  DELETE FROM teyza_work.pdf_drafts WHERE profile_id=me;
  DELETE FROM teyza_work.pdfs WHERE profile_id=me;
  UPDATE teyza_work.applications SET pdf_sha=NULL WHERE profile_id=me;
  UPDATE teyza_work.invitations SET pdf_sha=NULL WHERE profile_id=me;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('deleted',true));
 ELSIF p_action='pdf_read' THEN
  off:=(d->>'offset')::integer;
  IF off<0 OR off>524288 THEN RETURN jsonb_build_object('status',400); END IF;
  IF d->>'source'='own' THEN SELECT bytes,sha INTO pdf_bytes,pdf_hash FROM teyza_work.pdfs WHERE profile_id=me;
  ELSIF reg IS NOT NULL AND d->>'source'='application' THEN
   SELECT f.bytes,f.sha INTO pdf_bytes,pdf_hash FROM teyza_work.applications ap JOIN teyza_work.vacancies v ON v.id=ap.vacancy_id JOIN teyza_work.pdfs f ON f.profile_id=ap.profile_id AND f.sha=ap.pdf_sha WHERE ap.id=(d->>'id')::uuid AND v.registration_id=reg AND ap.state<>'withdrawn';
  ELSIF reg IS NOT NULL AND d->>'source'='invitation' THEN
   SELECT f.bytes,f.sha INTO pdf_bytes,pdf_hash FROM teyza_work.invitations i JOIN teyza_work.pdfs f ON f.profile_id=i.profile_id AND f.sha=i.pdf_sha WHERE i.id=(d->>'id')::uuid AND i.registration_id=reg AND i.state='accepted';
  END IF;
  IF pdf_bytes IS NULL OR (off>0 AND pdf_hash IS DISTINCT FROM d->>'sha') OR off>=octet_length(pdf_bytes) THEN RETURN jsonb_build_object('status',404); END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('base64',encode(substring(pdf_bytes from off+1 for 9000),'base64'),'sha',pdf_hash,'total',octet_length(pdf_bytes)));
 ELSIF p_action='jobs' THEN
  q:=left(coalesce(d->>'query',''),100);
  SELECT coalesce(jsonb_agg(row),'[]') INTO j FROM (
   SELECT jsonb_build_object('id',v.id,'details',v.details,'business',a.record#>>'{business,name}') row
   FROM teyza_work.vacancies v JOIN teyza_registration.applications a USING(registration_id)
   WHERE v.state='published' AND a.status='approved' AND (q='' OR strpos(lower(v.details::text),lower(q))>0)
   ORDER BY v.created_at DESC LIMIT 50) x;
 ELSIF p_action='my_applications' THEN
  SELECT coalesce(jsonb_agg(row),'[]') INTO j FROM (
   SELECT jsonb_build_object('id',ap.id,'state',ap.state,'title',v.details->>'title','business',a.record#>>'{business,name}') row
   FROM teyza_work.applications ap JOIN teyza_work.vacancies v ON v.id=ap.vacancy_id JOIN teyza_registration.applications a USING(registration_id)
   WHERE ap.profile_id=me ORDER BY ap.created_at DESC LIMIT 50) x;
 ELSIF p_action='apply' THEN
  IF me IS NULL OR d->>'consent' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status',400); END IF;
  SELECT * INTO job FROM teyza_work.vacancies WHERE id=(d->>'id')::uuid AND state='published' FOR UPDATE;
  IF NOT FOUND OR job.registration_id IS NOT DISTINCT FROM reg OR NOT EXISTS(SELECT FROM teyza_registration.applications a WHERE a.registration_id=job.registration_id AND a.status='approved') THEN RETURN jsonb_build_object('status',403); END IF;
  INSERT INTO teyza_work.applications(vacancy_id,profile_id,pdf_sha) VALUES(job.id,me,(SELECT sha FROM teyza_work.pdfs WHERE profile_id=me)) ON CONFLICT(vacancy_id,profile_id) DO NOTHING;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('saved',true));
 ELSIF p_action='withdraw' THEN
  UPDATE teyza_work.applications SET state='withdrawn' WHERE id=(d->>'id')::uuid AND profile_id=me AND state IN ('applied','shortlisted','interview');
  GET DIAGNOSTICS n=ROW_COUNT;IF n<>1 THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('saved',true));
 ELSIF p_action='report' THEN
  INSERT INTO teyza_work.reports(vacancy_id,actor,reason) SELECT id,actor_key,d->>'reason' FROM teyza_work.vacancies WHERE id=(d->>'id')::uuid AND state='published' ON CONFLICT(vacancy_id,actor) DO NOTHING;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('saved',true));
 ELSIF p_action='invitations' THEN
  SELECT coalesce(jsonb_agg(row),'[]') INTO j FROM (
  SELECT jsonb_build_object('id',i.id,'message',i.message,'state',i.state,'business',a.record#>>'{business,name}') row
   FROM teyza_work.invitations i JOIN teyza_registration.applications a USING(registration_id)
   WHERE i.profile_id=me AND a.status='approved' ORDER BY i.created_at DESC LIMIT 50) x;
 ELSIF p_action='invite_reply' THEN
  UPDATE teyza_work.invitations SET state=d->>'state',pdf_sha=CASE WHEN d->>'state'='accepted' THEN (SELECT sha FROM teyza_work.pdfs WHERE profile_id=me) END WHERE id=(d->>'id')::uuid AND profile_id=me AND state='pending' AND d->>'state' IN ('accepted','declined') AND (d->>'state'='declined' OR d->>'consent'='true');
  GET DIAGNOSTICS n=ROW_COUNT;IF n<>1 THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('saved',true));
 ELSE
  IF reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
  IF p_action='project_save' THEN
   IF length(d->>'query') NOT BETWEEN 2 AND 100 OR length(d->>'brief') NOT BETWEEN 10 AND 1000 OR length(d->>'area') NOT BETWEEN 2 AND 100 OR d->>'kind' NOT IN ('fulltime','parttime','freelance','temporary','any') OR d->>'rateUnit' NOT IN ('hour','day','month','project') OR (d->>'budget')::integer NOT BETWEEN 0 AND 1000000 THEN RETURN jsonb_build_object('status',400); END IF;
   IF (SELECT count(*) FROM teyza_work.projects WHERE registration_id=reg AND state='open')>=50 THEN RETURN jsonb_build_object('status',429); END IF;
   INSERT INTO teyza_work.projects(registration_id,details) VALUES(reg,d) RETURNING id INTO target;
   RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',target));
  ELSIF p_action='projects' THEN
   SELECT coalesce(jsonb_agg(row),'[]') INTO j FROM (SELECT jsonb_build_object('id',id,'state',state,'details',details) row FROM teyza_work.projects WHERE registration_id=reg ORDER BY created_at DESC LIMIT 50) x;
  ELSIF p_action='project_close' THEN
   UPDATE teyza_work.projects SET state='closed' WHERE id=(d->>'id')::uuid AND registration_id=reg AND state='open';
   GET DIAGNOSTICS n=ROW_COUNT;IF n<>1 THEN RETURN jsonb_build_object('status',409); END IF;
   RETURN jsonb_build_object('status',200,'result',jsonb_build_object('saved',true));
  ELSIF p_action='vacancy_create' THEN
   IF (SELECT count(*) FROM jsonb_object_keys(d))<>5 OR NOT d ?& ARRAY['title','kind','area','description','salary'] OR EXISTS(SELECT FROM jsonb_each(d) e WHERE jsonb_typeof(e.value)<>'string')
    OR length(d->>'title') NOT BETWEEN 3 AND 100 OR d->>'kind' NOT IN ('fulltime','parttime','freelance','temporary','internship')
    OR length(d->>'area') NOT BETWEEN 2 AND 100 OR length(d->>'description') NOT BETWEEN 20 AND 2000 OR length(d->>'salary')>100 THEN RETURN jsonb_build_object('status',400); END IF;
   IF (SELECT count(*) FROM teyza_work.vacancies WHERE registration_id=reg AND state IN ('pending','published'))>=50 THEN RETURN jsonb_build_object('status',429); END IF;
   INSERT INTO teyza_work.vacancies(registration_id,details) VALUES(reg,d);
   RETURN jsonb_build_object('status',200,'result',jsonb_build_object('saved',true));
  ELSIF p_action='my_vacancies' THEN
   SELECT coalesce(jsonb_agg(row),'[]') INTO j FROM (SELECT jsonb_build_object('id',v.id,'state',v.state,'details',v.details,'applications',(SELECT count(*) FROM teyza_work.applications ap WHERE ap.vacancy_id=v.id AND ap.state<>'withdrawn')) row FROM teyza_work.vacancies v WHERE v.registration_id=reg ORDER BY v.created_at DESC LIMIT 50) x;
  ELSIF p_action='vacancy_close' THEN
   UPDATE teyza_work.vacancies SET state='closed' WHERE id=(d->>'id')::uuid AND registration_id=reg AND state IN ('pending','published');
   GET DIAGNOSTICS n=ROW_COUNT;IF n<>1 THEN RETURN jsonb_build_object('status',409); END IF;
   RETURN jsonb_build_object('status',200,'result',jsonb_build_object('saved',true));
  ELSIF p_action='applicants' THEN
   SELECT coalesce(jsonb_agg(row),'[]') INTO j FROM (
    SELECT jsonb_build_object('id',ap.id,'state',ap.state,'cv',p.details,'pdfReady',EXISTS(SELECT FROM teyza_work.pdfs f WHERE f.profile_id=p.id AND f.sha=ap.pdf_sha)) row FROM teyza_work.applications ap JOIN teyza_work.profiles p ON p.id=ap.profile_id JOIN teyza_work.vacancies v ON v.id=ap.vacancy_id
    WHERE v.registration_id=reg AND v.id=(d->>'id')::uuid AND ap.state<>'withdrawn' ORDER BY ap.created_at DESC LIMIT 50) x;
  ELSIF p_action='application_update' THEN
   UPDATE teyza_work.applications ap SET state=d->>'state' FROM teyza_work.vacancies v WHERE v.id=ap.vacancy_id AND v.registration_id=reg AND ap.id=(d->>'id')::uuid
    AND ((ap.state='applied' AND d->>'state' IN ('shortlisted','declined')) OR (ap.state='shortlisted' AND d->>'state' IN ('interview','declined')) OR (ap.state='interview' AND d->>'state' IN ('hired','declined')));
   GET DIAGNOSTICS n=ROW_COUNT;IF n<>1 THEN RETURN jsonb_build_object('status',409); END IF;
   RETURN jsonb_build_object('status',200,'result',jsonb_build_object('saved',true));
  ELSIF p_action='my_invitations' THEN
   SELECT coalesce(jsonb_agg(row),'[]') INTO j FROM (
    SELECT jsonb_build_object('id',i.id,'state',i.state,'headline',p.details->>'headline','message',i.message,'cv',CASE WHEN i.state='accepted' THEN p.details ELSE NULL END,'pdfReady',i.state='accepted' AND EXISTS(SELECT FROM teyza_work.pdfs f WHERE f.profile_id=p.id AND f.sha=i.pdf_sha)) row
    FROM teyza_work.invitations i JOIN teyza_work.profiles p ON p.id=i.profile_id WHERE i.registration_id=reg ORDER BY i.created_at DESC LIMIT 50) x;
  ELSIF p_action IN ('talent','match') THEN
   q:=left(coalesce(d->>'query',''),100);
   SELECT coalesce(jsonb_agg(row),'[]') INTO j FROM (
    SELECT jsonb_build_object('id',p.id,'headline',p.details->>'headline','area',p.details->>'area','skills',p.details->>'skills','kind',p.details->>'kind','rate',p.details->'rate','rateUnit',p.details->>'rateUnit') row
    FROM teyza_work.profiles p WHERE p.visible AND p.id IS DISTINCT FROM me AND (q='' OR strpos(lower(concat_ws(' ',p.details->>'skills',p.details->>'headline',p.details->>'area',p.details->>'kind')),lower(q))>0)
    AND (p_action='talent' OR ((coalesce(d->>'area','')='' OR strpos(lower(p.details->>'area'),lower(d->>'area'))>0) AND (d->>'kind'='any' OR p.details->>'kind' IN ('any',d->>'kind')) AND ((d->>'budget')::integer=0 OR ((p.details->>'rate')::integer=0 OR (p.details->>'rateUnit'=d->>'rateUnit' AND (p.details->>'rate')::integer BETWEEN 1 AND (d->>'budget')::integer)))))
    ORDER BY p.updated_at DESC LIMIT 50) x;
  ELSIF p_action='invite' THEN
   IF length(d->>'message') NOT BETWEEN 10 AND 500 THEN RETURN jsonb_build_object('status',400); END IF;
   INSERT INTO teyza_work.invitations(registration_id,profile_id,message) SELECT reg,id,d->>'message' FROM teyza_work.profiles WHERE id=(d->>'id')::uuid AND visible AND id IS DISTINCT FROM me ON CONFLICT(registration_id,profile_id) DO NOTHING;
   RETURN jsonb_build_object('status',200,'result',jsonb_build_object('saved',true));
  ELSE RETURN jsonb_build_object('status',400); END IF;
 END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('items',coalesce(j,'[]'::jsonb)));
EXCEPTION WHEN invalid_text_representation OR check_violation OR not_null_violation THEN RETURN jsonb_build_object('status',400);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.work_136(text,text,text,text,text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.work_136(text,text,text,text,text,text,text,jsonb) TO teyza_commerce_api;
CREATE FUNCTION teyza_registration.work_admin_136(p_token bytea,p_action text,d jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza_work,pg_temp AS $fn$
DECLARE who uuid; j jsonb; n integer;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_action='list' THEN
 SELECT jsonb_build_object('profiles',(SELECT count(*) FROM teyza_work.profiles),'vacancies',(SELECT count(*) FROM teyza_work.vacancies),'projects',(SELECT count(*) FROM teyza_work.projects),'pdfs',(SELECT count(*) FROM teyza_work.pdfs),'applications',(SELECT count(*) FROM teyza_work.applications),
 'items',(SELECT coalesce(jsonb_agg(row),'[]') FROM (SELECT jsonb_build_object('id',v.id,'details',v.details,'state',v.state,'business',a.record#>>'{business,name}','reports',(SELECT count(*) FROM teyza_work.reports r WHERE r.vacancy_id=v.id AND NOT resolved)) row FROM teyza_work.vacancies v JOIN teyza_registration.applications a USING(registration_id) WHERE v.state='pending' OR EXISTS(SELECT FROM teyza_work.reports r WHERE r.vacancy_id=v.id AND NOT resolved) ORDER BY v.created_at LIMIT 100) x)) INTO j;
 ELSIF p_action='decide' AND d->>'decision' IN ('published','rejected','closed') AND length(d->>'note') BETWEEN 12 AND 500 THEN
  UPDATE teyza_work.vacancies v SET state=d->>'decision' WHERE v.id=(d->>'id')::uuid AND (v.state='pending' OR v.state='published' AND d->>'decision'='closed') AND (d->>'decision'<>'published' OR EXISTS(SELECT FROM teyza_registration.applications a WHERE a.registration_id=v.registration_id AND a.status='approved'));
  GET DIAGNOSTICS n=ROW_COUNT;IF n<>1 THEN RETURN jsonb_build_object('status',409); END IF;
  INSERT INTO teyza_work.moderation(vacancy_id,reviewer,decision,note) VALUES((d->>'id')::uuid,who,d->>'decision',d->>'note');
  UPDATE teyza_work.reports SET resolved=true WHERE vacancy_id=(d->>'id')::uuid;
  j:=jsonb_build_object('saved',true);
 ELSE RETURN jsonb_build_object('status',400); END IF;
 RETURN jsonb_build_object('status',200,'result',j);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.work_admin_136(bytea,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.work_admin_136(bytea,text,jsonb) TO teyza_staff_app;
DO $$ BEGIN
 IF teyza_registration.work_136('native',NULL,NULL,NULL,NULL,repeat('0',64),'profile_get','{}')->>'status'<>'401' OR teyza_registration.work_admin_136(decode(repeat('00',32),'hex'),'list','{}')->>'status'<>'403' THEN RAISE EXCEPTION 'Work auth boundary differs'; END IF;
END $$;
COMMIT;
