-- A staff-reviewed missing-contact marker is neither a send nor an opt-out.
BEGIN;
CREATE TABLE teyza.acquisition_contact_review (
 place_id text PRIMARY KEY CHECK(place_id ~ '^ovt_[a-f0-9]{64}$'),
 province text NOT NULL CHECK(province IN ('KwaZulu-Natal','Eastern Cape','Western Cape','Gauteng','Limpopo','Mpumalanga','North West','Northern Cape','Free State')),
 no_contact boolean NOT NULL,
 reviewed_by uuid NOT NULL,
 reviewed_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
REVOKE ALL ON teyza.acquisition_contact_review FROM PUBLIC,teyza_staff_app;
CREATE FUNCTION teyza.acquisition_channel_review_v1(p_token bytea,p_entries jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE status jsonb; answer jsonb;
BEGIN
 status:=teyza.acquisition_channel_status_v1(p_token,p_entries);
 SELECT coalesce(jsonb_object_agg(e->>'placeId',(status->(e->>'placeId'))||jsonb_build_object(
 'noContact',coalesce(n.no_contact,false) AND NOT coalesce((status->(e->>'placeId')->>'emailSent')::boolean,false)
 AND NOT coalesce((status->(e->>'placeId')->>'whatsappSent')::boolean,false)
 AND NOT coalesce((status->(e->>'placeId')->>'optOut')::boolean,false)
 )),'{}'::jsonb) INTO answer
 FROM jsonb_array_elements(p_entries) e
 LEFT JOIN teyza.acquisition_contact_review n ON n.place_id=e->>'placeId' AND n.province=e->>'province';
 RETURN answer;
END $$;
CREATE FUNCTION teyza.acquisition_review_contact_v1(p_token bytea,p_place text,p_province text,p_missing boolean)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,teyza AS $$
DECLARE u record; st jsonb; entries jsonb;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR p_missing IS NULL OR coalesce(p_place,'') !~ '^ovt_[a-f0-9]{64}$'
 THEN RAISE EXCEPTION 'Contact review unavailable' USING ERRCODE='42501'; END IF;
 entries:=jsonb_build_array(jsonb_build_object('placeId',p_place,'province',p_province));
 PERFORM pg_advisory_xact_lock(hashtextextended(p_place,517));
 st:=teyza.acquisition_channel_status_v1(p_token,entries)->p_place;
 IF EXISTS(SELECT 1 FROM teyza.nbc_prospects p WHERE p.place_id=p_place AND
 (p.province IS DISTINCT FROM p_province OR (u.actor_role='nbc' AND p.consultant IS DISTINCT FROM u.actor)))
 OR coalesce((st->>'optOut')::boolean,false) OR coalesce((st->>'emailSent')::boolean,false)
 OR coalesce((st->>'whatsappSent')::boolean,false)
 THEN RAISE EXCEPTION 'Existing outreach or ownership prevents contact review' USING ERRCODE='42501'; END IF;
 INSERT INTO teyza.acquisition_contact_review(place_id,province,no_contact,reviewed_by)
 VALUES(p_place,p_province,p_missing,u.actor)
 ON CONFLICT(place_id) DO UPDATE SET no_contact=excluded.no_contact,reviewed_by=excluded.reviewed_by,reviewed_at=statement_timestamp()
 WHERE acquisition_contact_review.province=excluded.province;
 IF NOT FOUND THEN RAISE EXCEPTION 'Contact review province differs' USING ERRCODE='42501'; END IF;
 RETURN teyza.acquisition_channel_review_v1(p_token,entries)->p_place;
END $$;
REVOKE ALL ON FUNCTION teyza.acquisition_channel_review_v1(bytea,jsonb),teyza.acquisition_review_contact_v1(bytea,text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.acquisition_channel_review_v1(bytea,jsonb),teyza.acquisition_review_contact_v1(bytea,text,text,boolean) TO teyza_staff_app;
COMMIT;
