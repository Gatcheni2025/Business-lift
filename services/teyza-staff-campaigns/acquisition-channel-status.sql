-- Search-only channel completion, with the existing authenticated staff scope.
-- No contact records, permissions, mail jobs or vouchers are created or changed.
BEGIN;
CREATE FUNCTION teyza.acquisition_channel_status_v1(p_token bytea,p_entries jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; result jsonb;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND THEN RAISE EXCEPTION 'Acquisition session unavailable' USING ERRCODE='42501'; END IF;
 IF p_entries IS NULL OR jsonb_typeof(p_entries)<>'array' THEN RAISE EXCEPTION 'Invalid directory page'; END IF;
 IF jsonb_array_length(p_entries)>100 THEN RAISE EXCEPTION 'Directory page too large'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_entries) e
 WHERE coalesce(e->>'placeId','') !~ '^[A-Za-z0-9_-]{1,160}$'
 OR coalesce(e->>'province','') NOT IN ('KwaZulu-Natal','Eastern Cape','Western Cape','Gauteng','Limpopo','Mpumalanga','North West','Northern Cape','Free State')
 OR (u.actor_role='nbc' AND e->>'province' IS DISTINCT FROM u.province))
 THEN RAISE EXCEPTION 'Directory scope unavailable' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_object_agg(e->>'placeId',jsonb_build_object(
   'emailSent', p.place_id IS NOT NULL AND (
     EXISTS(SELECT 1 FROM teyza.nbc_operations_events o WHERE o.place_id=p.place_id AND o.action='email_sent')
     OR EXISTS(SELECT 1 FROM teyza.mailbox_correspondence_sent m WHERE m.place_id=p.place_id)
     OR EXISTS(SELECT 1 FROM teyza.mail_v6_jobs j WHERE j.place_id=p.place_id AND j.status='accepted'
       AND j.provider_id ~ '^[0-9]{1,30}$'
       AND NOT EXISTS(SELECT 1 FROM teyza.voucher_campaign_attempt a WHERE a.job_id=j.id))),
   'whatsappSent',p.place_id IS NOT NULL AND EXISTS(SELECT 1 FROM teyza.nbc_operations_events o WHERE o.place_id=p.place_id AND o.action='whatsapp_sent'),
   'optOut',p.place_id IS NOT NULL AND EXISTS(SELECT 1 FROM teyza.nbc_operations_events o WHERE o.place_id=p.place_id AND o.action='opt_out')
  )), '{}'::jsonb) INTO result
 FROM jsonb_array_elements(p_entries) e
 LEFT JOIN teyza.nbc_prospects p ON p.place_id=e->>'placeId'
   AND (u.actor_role='admin' OR p.province=u.province);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION teyza.acquisition_channel_status_v1(bytea,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.acquisition_channel_status_v1(bytea,jsonb) TO teyza_staff_app;
COMMIT;
