BEGIN;
DO $test$
DECLARE pid uuid; result jsonb; aid uuid;
BEGIN
 INSERT INTO teyza_work.profiles(actor,details) VALUES(encode(sha256(convert_to(jsonb_build_array('social','qa139','google.com','test')::text,'UTF8')),'hex'),'{"name":"Test","area":"Durban"}') RETURNING id INTO pid;
 INSERT INTO teyza_work.pdfs(profile_id,bytes,sha) VALUES(pid,convert_to('test fixture only','UTF8'),repeat('a',64));
 FOR i IN 1..2 LOOP
  result:=teyza_registration.work_136('social','qa139','google.com','test','test@example.invalid',NULL,'agent_apply','{"message":"I will visit local stores."}');
  IF result#>>'{result,submitted}' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Submission failed';END IF;
 END LOOP;
 result:=teyza_registration.work_admin_136(decode(repeat('11',32),'hex'),'agent_inbox','{"offset":0}');
 aid:=(result#>>'{result,items,0,id}')::uuid;
 IF aid IS NULL OR jsonb_array_length(result#>'{result,items}')<>1 THEN RAISE EXCEPTION 'Inbox mismatch';END IF;
 result:=teyza_registration.work_admin_136(decode(repeat('11',32),'hex'),'agent_cv',jsonb_build_object('id',aid,'offset',0));
 IF result->>'status' IS DISTINCT FROM '200' THEN RAISE EXCEPTION 'Missing CV'; END IF;
 DELETE FROM teyza_work.pdfs WHERE profile_id=pid;
 result:=teyza_registration.work_admin_136(decode(repeat('11',32),'hex'),'agent_cv',jsonb_build_object('id',aid,'offset',0));
 IF result->>'status' IS DISTINCT FROM '409' THEN RAISE EXCEPTION 'Access not revoked';END IF;
END $test$;
ROLLBACK;
