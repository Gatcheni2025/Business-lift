BEGIN;
CREATE OR REPLACE FUNCTION teyza.acquisition_view_status_v1(p_token bytea,p_entries jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE st jsonb; answer jsonb;
BEGIN
 -- Retain all existing staff scope, channel and suppression checks.
 st:=teyza.acquisition_channel_review_v1(p_token,p_entries);
 SELECT coalesce(jsonb_object_agg(e->>'placeId',(st->(e->>'placeId'))||jsonb_build_object(
 'registrationStatus',teyza_registration.acquisition_registration_state(e->>'placeId'),
 'viewed',EXISTS(SELECT 1 FROM teyza.acquisition_contact_views v WHERE v.place_id=e->>'placeId' AND v.province=e->>'province')
 OR EXISTS(SELECT 1 FROM teyza.acquisition_contact_review v WHERE v.place_id=e->>'placeId' AND v.province=e->>'province')
 OR EXISTS(SELECT 1 FROM teyza.nbc_prospects p WHERE p.place_id=e->>'placeId' AND p.province=e->>'province'
   AND EXISTS(SELECT 1 FROM teyza.nbc_operations_events o WHERE o.place_id=p.place_id))
 OR coalesce((st->(e->>'placeId')->>'emailSent')::boolean,false)
 OR coalesce((st->(e->>'placeId')->>'whatsappSent')::boolean,false)
 OR coalesce((st->(e->>'placeId')->>'optOut')::boolean,false)
 )), '{}'::jsonb) INTO answer FROM jsonb_array_elements(p_entries) e;
 RETURN answer;
END $$;
COMMIT;
