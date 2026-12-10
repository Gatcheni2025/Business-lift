-- Read-only business registration dashboard. Never infer a registration
-- from directory listings, contact activity, drafts or Firebase sign-in.
BEGIN;
CREATE VIEW teyza_registration.dashboard_business_rows_v1 AS
 SELECT 'application:'||a.registration_id AS row_key,
   coalesce(nullif(btrim(a.record#>>'{business,name}'),''),'Business name not supplied') AS business_name,
   nullif(btrim(a.record#>>'{location,area}'),'') AS area,
   coalesce(nullif(btrim(a.record#>>'{location,province}'),''),nullif(btrim(a.record#>>'{business,province}'),'')) AS province,
   a.source,
   CASE a.status WHEN 'pending_review' THEN 'pending' ELSE a.status END AS status,
   a.submitted_at AS registered_at
 FROM teyza_registration.applications a
 WHERE a.submitted_at IS NOT NULL AND a.status<>'draft'
 UNION ALL
 SELECT 'submission:'||f.intake_id::text,
   coalesce(nullif(btrim(att.business_name),''),'Business name not supplied'),
   nullif(btrim(l.location_data->>'area'),''),
   coalesce(nullif(btrim(l.location_data->>'province'),''),nullif(btrim(att.province),'')),
   CASE
    WHEN m.mode='voucher' AND m.welcome_voucher IS FALSE AND m.voucher_consultant IS NOT NULL THEN 'nbc_referral'
    WHEN m.mode='card' OR (m.mode='voucher' AND m.welcome_voucher IS TRUE) THEN 'self_registered'
    ELSE 'unknown' END,
   CASE f.state WHEN 'pending_review' THEN 'pending' WHEN 'withdrawn' THEN 'cancelled' ELSE f.state END,
   f.submitted_at
 FROM teyza_registration.public_final_submissions f
 LEFT JOIN teyza_registration.real_business_attestations att ON att.intake_id=f.intake_id
 LEFT JOIN teyza_registration.real_location_requests l ON l.intake_id=f.intake_id
 LEFT JOIN teyza_registration.public_membership_intents m ON m.intake_id=f.intake_id
  AND m.snapshot_hash=f.snapshot_hash AND m.review_revision=f.review_revision AND m.mode=f.mode
 WHERE f.registration_id IS NULL AND f.submitted_at IS NOT NULL;
REVOKE ALL ON teyza_registration.dashboard_business_rows_v1 FROM PUBLIC,teyza_staff_app;
CREATE FUNCTION teyza_registration.dashboard_business_feed_v1(p_token bytea,p_filter text,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,teyza AS $$
DECLARE u record; result jsonb;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR u.actor_role<>'admin' THEN
  RETURN jsonb_build_object('status',403,'error','Active Administrator session required.');
 END IF;
 IF p_filter IS NULL OR p_filter NOT IN ('all','self_registered','nbc_referral','unknown','pending','approved','rejected','needs_correction','cancelled')
 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 THEN
  RETURN jsonb_build_object('status',400,'error','Invalid registration filter or page.');
 END IF;
 WITH rows AS MATERIALIZED (
  SELECT * FROM teyza_registration.dashboard_business_rows_v1
 ), filtered AS (
  SELECT * FROM rows WHERE p_filter='all' OR p_filter=source OR p_filter=status
 ), page AS (
  SELECT * FROM filtered ORDER BY registered_at DESC,row_key LIMIT 50 OFFSET p_offset
 )
 SELECT jsonb_build_object('status',200,'result',jsonb_build_object(
  'feed','connected','lastSyncedAt',statement_timestamp(),'coverage','vps_business_submissions',
  'counts',jsonb_build_object(
   'total',(SELECT count(*) FROM rows),
   'selfRegistered',(SELECT count(*) FROM rows WHERE source='self_registered'),
   'nbcReferred',(SELECT count(*) FROM rows WHERE source='nbc_referral'),
   'unknown',(SELECT count(*) FROM rows WHERE source NOT IN ('self_registered','nbc_referral')),
   'pending',(SELECT count(*) FROM rows WHERE status='pending')
  ),
  'total',(SELECT count(*) FROM filtered),'offset',p_offset,
  'items',(SELECT coalesce(jsonb_agg(to_jsonb(p)-'row_key' ORDER BY p.registered_at DESC,p.row_key),'[]'::jsonb) FROM page p)
 )) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION teyza_registration.dashboard_business_feed_v1(bytea,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.dashboard_business_feed_v1(bytea,text,integer) TO teyza_staff_app;
COMMIT;
