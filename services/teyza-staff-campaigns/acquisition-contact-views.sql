-- A viewed business is not a contacted business, consent, or a sent event.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE teyza.acquisition_contact_views (
 place_id text PRIMARY KEY CHECK(place_id ~ '^ovt_[a-f0-9]{64}$'),
 province text NOT NULL CHECK(province IN ('KwaZulu-Natal','Eastern Cape','Western Cape','Gauteng','Limpopo','Mpumalanga','North West','Northern Cape','Free State')),
 area text NOT NULL CHECK(length(area)<=160),
 first_viewed_by uuid NOT NULL,
 first_viewed_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
REVOKE ALL ON teyza.acquisition_contact_views FROM PUBLIC,teyza_staff_app,teyza_mail_live;
CREATE FUNCTION teyza.acquisition_view_status_v1(p_token bytea,p_entries jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE st jsonb; answer jsonb;
BEGIN
 -- Retain all existing staff scope, channel and suppression checks.
 st:=teyza.acquisition_channel_review_v1(p_token,p_entries);
 SELECT coalesce(jsonb_object_agg(e->>'placeId',(st->(e->>'placeId'))||jsonb_build_object(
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
CREATE FUNCTION teyza.acquisition_mark_viewed_v1(p_token bytea,p_place text,p_province text,p_area text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; entries jsonb;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$' OR p_area IS NULL OR length(p_area)>160
 OR p_province IS NULL OR p_province NOT IN ('KwaZulu-Natal','Eastern Cape','Western Cape','Gauteng','Limpopo','Mpumalanga','North West','Northern Cape','Free State')
 OR (u.actor_role='nbc' AND p_province IS DISTINCT FROM u.province)
 THEN RAISE EXCEPTION 'Contact view unavailable' USING ERRCODE='42501'; END IF;
 entries:=jsonb_build_array(jsonb_build_object('placeId',p_place,'province',p_province));
 INSERT INTO teyza.acquisition_contact_views(place_id,province,area,first_viewed_by)
 VALUES(p_place,p_province,p_area,u.actor) ON CONFLICT(place_id) DO NOTHING;
 IF NOT EXISTS(SELECT 1 FROM teyza.acquisition_contact_views WHERE place_id=p_place AND province=p_province)
 THEN RAISE EXCEPTION 'Contact view province differs' USING ERRCODE='42501'; END IF;
 RETURN teyza.acquisition_view_status_v1(p_token,entries)->p_place;
END $$;
REVOKE ALL ON FUNCTION teyza.acquisition_view_status_v1(bytea,jsonb),teyza.acquisition_mark_viewed_v1(bytea,text,text,text) FROM PUBLIC,teyza_mail_live;
GRANT EXECUTE ON FUNCTION teyza.acquisition_view_status_v1(bytea,jsonb),teyza.acquisition_mark_viewed_v1(bytea,text,text,text) TO teyza_staff_app;
COMMIT;
