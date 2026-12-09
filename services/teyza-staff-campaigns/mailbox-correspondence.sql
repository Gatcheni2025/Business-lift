-- Manual mailbox correspondence log. No sending, campaign enrollment, or marketing consent.
BEGIN;
CREATE TABLE teyza.mailbox_correspondence_sent (
 place_id text PRIMARY KEY REFERENCES teyza.nbc_prospects(place_id),
 recipient text NOT NULL UNIQUE CHECK(recipient=lower(btrim(recipient)) AND length(recipient)<=254),
 sender text NOT NULL DEFAULT 'support@teyza.co.za' CHECK(sender='support@teyza.co.za'),
 subject text NOT NULL CHECK(length(btrim(subject)) BETWEEN 1 AND 300 AND subject !~ '[[:cntrl:]]'),
 actor uuid NOT NULL REFERENCES teyza.accounts(id),
 recorded_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 evidence_kind text NOT NULL DEFAULT 'staff_checked_sent_items' CHECK(evidence_kind='staff_checked_sent_items')
);
REVOKE ALL ON teyza.mailbox_correspondence_sent FROM PUBLIC,teyza_staff_app,teyza_mail_live;

CREATE FUNCTION teyza.mailbox_correspondence_state(p_token bytea,p_place text,p_recipient text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE prior jsonb; logged record;
BEGIN
 prior:=teyza.voucher_campaign_state(p_token,p_place,p_recipient);
 IF prior->>'state' NOT IN ('ready','permission_required') THEN RETURN prior-'canRecordPermission'; END IF;
 SELECT c.place_id,c.recipient,c.recorded_at INTO logged FROM teyza.mailbox_correspondence_sent c
 WHERE c.place_id=p_place OR c.recipient=p_recipient
 ORDER BY (c.place_id=p_place AND c.recipient=p_recipient) DESC LIMIT 1;
 IF FOUND THEN
  RETURN jsonb_build_object('state',CASE WHEN logged.place_id=p_place AND logged.recipient=p_recipient THEN 'recorded' ELSE 'locked' END);
 END IF;
 RETURN jsonb_build_object('state','ready');
END $$;

CREATE FUNCTION teyza.mailbox_correspondence_record(p_token bytea,p_place text,p_recipient text,p_entry jsonb,p_subject text,p_attested boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; p teyza.nbc_prospects%ROWTYPE; st text;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR p_attested IS DISTINCT FROM true OR coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$'
 OR p_entry->>'placeId' IS DISTINCT FROM p_place
 OR p_recipient IS NULL OR p_recipient<>lower(btrim(p_recipient)) OR length(p_recipient)>254
 OR p_recipient !~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+[.][a-z]{2,63}$'
 OR p_subject IS NULL OR length(btrim(p_subject)) NOT BETWEEN 1 AND 300 OR p_subject ~ '[[:cntrl:]]'
 OR p_entry->>'name' IS NULL OR length(p_entry->>'name') NOT BETWEEN 1 AND 300
 OR p_entry->>'area' IS NULL OR length(p_entry->>'area') NOT BETWEEN 1 AND 200
 OR p_entry->>'province' IS NULL OR p_entry->>'province' NOT IN ('KwaZulu-Natal','Eastern Cape','Western Cape','Gauteng','Limpopo','Mpumalanga','North West','Northern Cape','Free State')
 OR (u.actor_role='nbc' AND p_entry->>'province' IS DISTINCT FROM u.province)
 THEN RETURN jsonb_build_object('status',403,'error','Check the actual Sent Items message and authorized business.'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_place,517));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_recipient,518));
 st:=teyza.mailbox_correspondence_state(p_token,p_place,p_recipient)->>'state';
 IF st IS DISTINCT FROM 'ready' THEN RETURN jsonb_build_object('status',409,'error','Email already recorded, blocked, or awaiting reconciliation.'); END IF;
 SELECT * INTO p FROM teyza.nbc_prospects WHERE place_id=p_place FOR UPDATE;
 IF NOT FOUND THEN
  INSERT INTO teyza.nbc_prospects(place_id,name,area,province,consultant,location_basis)
  VALUES(p_place,p_entry->>'name',p_entry->>'area',p_entry->>'province',u.actor,'snapshot_approximate');
 ELSIF p.province IS DISTINCT FROM p_entry->>'province'
 OR (u.actor_role='nbc' AND (p.consultant<>u.actor OR p.province IS DISTINCT FROM u.province))
 THEN RETURN jsonb_build_object('status',403,'error','Business is unavailable in this workspace.'); END IF;
 INSERT INTO teyza.mailbox_correspondence_sent(place_id,recipient,subject,actor)
 VALUES(p_place,p_recipient,btrim(p_subject),u.actor);
 RETURN jsonb_build_object('status',200,'state','recorded');
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('status',409,'error','Email already recorded.');
END $$;
REVOKE ALL ON FUNCTION teyza.mailbox_correspondence_state(bytea,text,text),teyza.mailbox_correspondence_record(bytea,text,text,jsonb,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.mailbox_correspondence_state(bytea,text,text),teyza.mailbox_correspondence_record(bytea,text,text,jsonb,text,boolean) TO teyza_staff_app;
COMMIT;
