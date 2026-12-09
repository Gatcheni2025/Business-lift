BEGIN;
CREATE TABLE teyza_registration.listing_chat_threads (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id),
 shopper_uid text NOT NULL CHECK(length(shopper_uid) BETWEEN 1 AND 128),
 shopper_blocked boolean NOT NULL DEFAULT false,
 owner_blocked boolean NOT NULL DEFAULT false,
 touched timestamptz NOT NULL DEFAULT now(),
 UNIQUE(registration_id,owner_id,shopper_uid)
);
CREATE INDEX listing_chat_inbox ON teyza_registration.listing_chat_threads(registration_id,touched DESC);
CREATE INDEX listing_chat_shopper ON teyza_registration.listing_chat_threads(shopper_uid,touched DESC);
CREATE TABLE teyza_registration.listing_chat_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 thread_id uuid NOT NULL REFERENCES teyza_registration.listing_chat_threads(id) ON DELETE CASCADE,
 from_owner boolean NOT NULL,
 request_id text NOT NULL CHECK(length(request_id) BETWEEN 1 AND 100),
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 1000),
 sent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(thread_id,from_owner,request_id)
);
CREATE INDEX listing_chat_recent ON teyza_registration.listing_chat_messages(thread_id,sent_at DESC,id DESC);
CREATE TABLE teyza_registration.listing_chat_reports (
 message_id uuid PRIMARY KEY REFERENCES teyza_registration.listing_chat_messages(id) ON DELETE CASCADE,
 reason text NOT NULL CHECK(reason IN ('harassment','hate','scam','spam','unsafe','other')),
 reported_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON teyza_registration.listing_chat_threads,teyza_registration.listing_chat_messages,teyza_registration.listing_chat_reports FROM PUBLIC,teyza_commerce_api;

CREATE FUNCTION teyza_registration.listing_chat(p_uid text,p_provider text,p_subject text,p_email text,p_action text,d jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
DECLARE reg text; owned uuid; t listing_chat_threads%ROWTYPE; seller boolean; rows jsonb; previous text;
BEGIN
 IF p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 OR jsonb_typeof(d) IS DISTINCT FROM 'object' THEN
  RETURN jsonb_build_object('status',400);
 END IF;
 reg:=commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 IF p_action='chat_open' THEN
  SELECT a.owner_id INTO owned FROM applications a WHERE a.registration_id=d->>'shopId' AND commerce_listing_active(a.registration_id) FOR SHARE;
  IF NOT FOUND OR reg=d->>'shopId' THEN RETURN jsonb_build_object('status',403); END IF;
  INSERT INTO listing_chat_threads(registration_id,owner_id,shopper_uid) VALUES(d->>'shopId',owned,p_uid)
   ON CONFLICT(registration_id,owner_id,shopper_uid) DO NOTHING;
  SELECT * INTO STRICT t FROM listing_chat_threads WHERE registration_id=d->>'shopId' AND owner_id=owned AND shopper_uid=p_uid;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('threadId',t.id));
 END IF;
 IF p_action='chat_list' THEN
  seller:=coalesce((d->>'asOwner')::boolean,false);
  IF seller AND reg IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
  SELECT coalesce(jsonb_agg(item ORDER BY touched DESC,id),'[]') INTO rows FROM (
   SELECT c.id,c.touched,jsonb_build_object('id',c.id,'name',CASE WHEN seller THEN 'Shopper '||left(c.id::text,8) ELSE a.record#>>'{business,name}' END,
    'lastMessage',last.body) item
   FROM listing_chat_threads c JOIN applications a ON a.registration_id=c.registration_id AND a.owner_id=c.owner_id
   JOIN LATERAL (SELECT body FROM listing_chat_messages WHERE thread_id=c.id ORDER BY sent_at DESC,id DESC LIMIT 1) last ON true
   WHERE (CASE WHEN seller THEN c.registration_id=reg ELSE c.shopper_uid=p_uid END) AND commerce_listing_active(c.registration_id)
   ORDER BY c.touched DESC,c.id LIMIT 100
  ) inbox;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('scope',CASE WHEN seller THEN 'owner' ELSE 'shopper' END,'threads',rows));
 END IF;
 SELECT c.* INTO t FROM listing_chat_threads c JOIN applications a ON a.registration_id=c.registration_id AND a.owner_id=c.owner_id
 WHERE c.id=(d->>'threadId')::uuid AND (c.shopper_uid=p_uid OR c.registration_id=reg) AND commerce_listing_active(c.registration_id) FOR UPDATE OF c;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 seller:=coalesce(t.registration_id=reg,false);
 IF p_action='chat_block' THEN
  IF seller THEN UPDATE listing_chat_threads SET owner_blocked=(d->>'blocked')::boolean WHERE id=t.id;
  ELSE UPDATE listing_chat_threads SET shopper_blocked=(d->>'blocked')::boolean WHERE id=t.id; END IF;
  RETURN jsonb_build_object('status',200,'result','{}'::jsonb);
 ELSIF p_action='chat_report' THEN
  INSERT INTO listing_chat_reports(message_id,reason) SELECT id,d->>'reason' FROM listing_chat_messages
   WHERE thread_id=t.id AND id=(d->>'messageId')::uuid AND from_owner<>seller ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('status',200,'result','{}'::jsonb);
 ELSIF p_action='chat_send' THEN
  IF t.owner_blocked OR t.shopper_blocked THEN RETURN jsonb_build_object('status',403); END IF;
  SELECT body INTO previous FROM listing_chat_messages WHERE thread_id=t.id AND from_owner=seller AND request_id=d->>'messageId';
  IF FOUND THEN
   IF previous IS DISTINCT FROM btrim(d->>'message') THEN RETURN jsonb_build_object('status',409); END IF;
  ELSE
   INSERT INTO listing_chat_messages(thread_id,from_owner,request_id,body) VALUES(t.id,seller,d->>'messageId',btrim(d->>'message'));
   UPDATE listing_chat_threads SET touched=clock_timestamp() WHERE id=t.id;
  END IF;
 ELSIF p_action<>'chat_read' THEN RETURN jsonb_build_object('status',400);
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'text',m.body,'senderUid',CASE WHEN m.from_owner=seller THEN p_uid END)
  ORDER BY m.sent_at,m.id),'[]') INTO rows FROM (SELECT * FROM listing_chat_messages WHERE thread_id=t.id ORDER BY sent_at DESC,id DESC LIMIT 100) m;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('messages',rows,'blocked',t.owner_blocked OR t.shopper_blocked,
   'blockedByMe',CASE WHEN seller THEN t.owner_blocked ELSE t.shopper_blocked END));
END $$;
REVOKE ALL ON FUNCTION teyza_registration.listing_chat(text,text,text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.listing_chat(text,text,text,text,text,jsonb) TO teyza_commerce_api;
COMMIT;
