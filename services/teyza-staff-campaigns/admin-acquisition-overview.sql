-- Aggregate only confirmed introductions and recorded replies. Admin-only read.
BEGIN;
CREATE FUNCTION teyza.acquisition_overview_v1(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; result jsonb;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR u.actor_role<>'admin' THEN RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501'; END IF;
 WITH email AS (
  SELECT place_id FROM teyza.nbc_operations_events WHERE action='email_sent'
  UNION SELECT place_id FROM teyza.mailbox_correspondence_sent
  UNION SELECT j.place_id FROM teyza.mail_v6_jobs j WHERE j.status='accepted' AND j.provider_id ~ '^[0-9]{1,30}$'
    AND NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_attempt a WHERE a.job_id=j.id)
 ), wa AS (SELECT DISTINCT place_id FROM teyza.nbc_operations_events WHERE action='whatsapp_sent'),
 responses AS (
  SELECT DISTINCT place_id FROM teyza.nbc_operations_events WHERE action IN ('email_reply','email_positive','whatsapp_reply','whatsapp_positive')
  UNION SELECT j.place_id FROM teyza.mail_v6_jobs j JOIN teyza.mail_v6_replies r ON r.job_id=j.id
    WHERE j.status='accepted' AND j.provider_id ~ '^[0-9]{1,30}$'
    AND NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_attempt a WHERE a.job_id=j.id)
 ), base AS (
  SELECT p.place_id,p.province, nullif(btrim(p.area),'') AS area,
    (e.place_id IS NOT NULL)::int AS email_sent,(w.place_id IS NOT NULL)::int AS wa_sent,(r.place_id IS NOT NULL)::int AS responded
  FROM teyza.nbc_prospects p LEFT JOIN email e USING(place_id) LEFT JOIN wa w USING(place_id) LEFT JOIN responses r USING(place_id)
 ), provinces AS (
  SELECT province,sum(email_sent+wa_sent)::int AS sent,sum(responded)::int AS replies
  FROM base WHERE province IS NOT NULL AND province<>'' GROUP BY province
 ), areas AS (
  SELECT province,lower(area) AS area_key,min(area) AS area,sum(responded)::int AS replies
  FROM base WHERE province IS NOT NULL AND province<>'' AND area IS NOT NULL GROUP BY province,lower(area)
 ), lead_sent AS (
  SELECT province AS name,sent AS count FROM provinces WHERE sent>0 ORDER BY sent DESC,province LIMIT 1
 ), lead_area AS (
  SELECT area||', '||province AS name,replies AS count FROM areas WHERE replies>0 ORDER BY replies DESC,province,area LIMIT 1
 ), lead_reply AS (
  SELECT province AS name,replies AS count FROM provinces WHERE replies>0 ORDER BY replies DESC,province LIMIT 1
 )
 SELECT jsonb_build_object(
 'emailsSent',coalesce((SELECT sum(email_sent) FROM base),0),
 'whatsappSent',coalesce((SELECT sum(wa_sent) FROM base),0),
 'areasAdded',(SELECT count(*) FROM areas),
 'respondingBusinesses',coalesce((SELECT sum(responded) FROM base),0),
 'provinceLeading',(SELECT to_jsonb(x)||jsonb_build_object('ties',(SELECT count(*) FROM provinces WHERE sent=x.count)) FROM lead_sent x),
 'responseLeading',(SELECT to_jsonb(x)||jsonb_build_object('ties',(SELECT count(*) FROM areas WHERE replies=x.count)) FROM lead_area x),
 'provinceResponding',(SELECT to_jsonb(x)||jsonb_build_object('ties',(SELECT count(*) FROM provinces WHERE replies=x.count)) FROM lead_reply x)
 ) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION teyza.acquisition_overview_v1(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.acquisition_overview_v1(bytea) TO teyza_staff_app;
COMMIT;
