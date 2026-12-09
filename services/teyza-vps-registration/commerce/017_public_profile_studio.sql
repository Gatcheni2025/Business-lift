-- Audited, explicitly owner-authorized public storefront and contact publication.
-- No private identity/registration images are read. Never change listing/payment eligibility.
BEGIN;
SET LOCAL lock_timeout='8s';
SET LOCAL statement_timeout='30s';
CREATE TABLE teyza_registration.admin_public_contact_audit(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id) ON DELETE RESTRICT,
 owner_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 publish_call boolean NOT NULL,
 publish_whatsapp boolean NOT NULL,
 note text NOT NULL CHECK(length(btrim(note)) BETWEEN 12 AND 500),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON teyza_registration.admin_public_contact_audit FROM PUBLIC,teyza_real_review,teyza_staff_app,teyza_commerce_api,teyza_commerce_payment,teyza_commerce_moderator,teyza_public_evidence,teyza_approved_listing_reader;
CREATE FUNCTION teyza_registration.admin_public_contacts(p_token bytea,p_reg text,p_call boolean,p_chat boolean,p_note text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; a teyza_registration.applications%ROWTYPE; call_ok boolean; chat_ok boolean;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_reg IS NULL OR p_call IS NULL OR p_chat IS NULL OR p_confirm IS DISTINCT FROM true OR p_note IS NULL OR length(btrim(p_note)) NOT BETWEEN 12 AND 500 OR p_note~'[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=p_reg FOR UPDATE;
 IF NOT FOUND OR NOT teyza_registration.admin_ad_business_eligible(p_reg) THEN RETURN jsonb_build_object('status',409); END IF;
 call_ok:=coalesce(a.record#>>'{phone,providerConfirmed}'='true' AND a.record#>>'{phone,number}'~'^\+27[0-9]{9}$',false);
 chat_ok:=coalesce(a.record#>>'{whatsapp,serviceConsent}'='true' AND a.record#>>'{whatsapp,number}'~'^\+27[0-9]{9}$'
 AND ((a.record#>>'{whatsapp,choice}'='same' AND a.record#>>'{whatsapp,number}'=a.record#>>'{phone,number}' AND call_ok)
 OR (a.record#>>'{whatsapp,choice}'='different' AND a.record#>>'{whatsapp,secondNumberSmsVerified}'='true' AND a.record#>>'{whatsapp,verifiedAt}' IS NOT NULL)),false);
 IF (p_call AND NOT call_ok) OR (p_chat AND NOT chat_ok) THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.owner_operation_preferences(registration_id,revision,preferences,publish_call,publish_whatsapp)
 VALUES(p_reg,1,'{"cashAccepted":false,"onlinePaymentRequested":false,"pickupEnabled":false,"deliveryEnabled":false,"deliveryFeeCents":0,"deliveryRadiusKm":0,"orderEmails":true,"orderAlerts":true,"chatAlerts":true,"popupAlerts":true}'::jsonb,p_call,p_chat)
 ON CONFLICT(registration_id) DO UPDATE SET publish_call=excluded.publish_call,publish_whatsapp=excluded.publish_whatsapp,revision=teyza_registration.owner_operation_preferences.revision+1,updated_at=clock_timestamp();
 INSERT INTO teyza_registration.admin_public_contact_audit(registration_id,owner_id,reviewer_id,publish_call,publish_whatsapp,note) VALUES(p_reg,a.owner_id,who,p_call,p_chat,btrim(p_note));
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state','published','callPublished',p_call,'chatPublished',p_chat));
END $fn$;
CREATE FUNCTION teyza_registration.admin_public_storefront(p_token bytea,p_reg text,p_id uuid,p_jpeg bytea,p_note text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; reviewer_email text;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT login_email INTO reviewer_email FROM teyza.staff_credentials WHERE account_id=who AND enabled;
 IF reviewer_email IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN teyza_registration.public_business_photo_manage(p_reg,'publish',p_jpeg,p_id,reviewer_email,p_note,p_confirm);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.admin_public_contacts(bytea,text,boolean,boolean,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.admin_public_storefront(bytea,text,uuid,bytea,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.admin_public_contacts(bytea,text,boolean,boolean,text,boolean) TO teyza_real_review;
GRANT EXECUTE ON FUNCTION teyza_registration.admin_public_storefront(bytea,text,uuid,bytea,text,boolean) TO teyza_real_review;
CREATE OR REPLACE FUNCTION teyza_registration.admin_ad_studio(p_token bytea,p_offset integer,p_search text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; business_rows jsonb; staff_rows jsonb; paid_rows jsonb; staff_count integer; paid_count integer;
BEGIN
 who:=teyza_registration.active_admin(p_token);IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_offset IS NULL OR p_offset<0 OR p_offset>100000 OR p_search IS NULL OR length(p_search)>100 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO business_rows FROM (
 SELECT jsonb_build_object('id',a.registration_id,'name',a.record#>>'{business,name}','area',coalesce(nullif(a.record#>>'{location,area}',''),a.record#>>'{location,city}'),'address',a.record#>>'{location,address}','city',a.record#>>'{location,city}','publicProfile',teyza_registration.listing_card_public_fields(a.registration_id)-ARRAY['publicPhone','publicWhatsApp']||jsonb_build_object('callPublished',teyza_registration.listing_card_public_fields(a.registration_id)->>'publicPhone' IS NOT NULL,'chatPublished',teyza_registration.listing_card_public_fields(a.registration_id)->>'publicWhatsApp' IS NOT NULL),'mapPending',coalesce(a.record#>>'{location,mapPublicationPending}'='true',false) OR jsonb_typeof(a.record#>'{location,latitude}') IS DISTINCT FROM 'number' OR jsonb_typeof(a.record#>'{location,longitude}') IS DISTINCT FROM 'number') row
 FROM teyza_registration.applications a WHERE teyza_registration.admin_ad_business_eligible(a.registration_id)
 AND (p_search='' OR strpos(lower(coalesce(a.record#>>'{business,name}','')),lower(p_search))>0)
 ORDER BY lower(a.record#>>'{business,name}'),a.registration_id LIMIT 100) b;
 SELECT count(*)::int INTO staff_count FROM teyza_registration.admin_ad_campaigns;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO staff_rows FROM (
 SELECT jsonb_build_object('id',c.id,'business',a.record#>>'{business,name}','title',c.title,'message',c.message,'offerPrice',c.offer_price,'area',c.area,'templateKey',c.template_key,'imageBase64',encode(c.jpeg,'base64'),
 'days',7*c.blocks,'state',CASE WHEN c.state='published' AND c.ends_at<=statement_timestamp() THEN 'expired' ELSE c.state END,
 'canPublish',c.state='pending_review' AND teyza_registration.admin_ad_business_eligible(c.registration_id),
 'canWithdraw',c.state IN ('pending_review','published'),'authorizationNote',c.authorization_note,'startsAt',c.starts_at,'endsAt',c.ends_at) row
 FROM teyza_registration.admin_ad_campaigns c JOIN teyza_registration.applications a USING(registration_id)
 ORDER BY CASE WHEN c.state='pending_review' THEN 0 ELSE 1 END,c.created_at DESC,c.id LIMIT 4 OFFSET p_offset) x;
 SELECT count(*)::int INTO paid_count FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 WHERE c.publication_state='published' AND p.environment='live' AND p.state='paid' AND p.service='advertise' AND p.registration_id=c.registration_id;
 SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO paid_rows FROM (
 SELECT jsonb_build_object('id',c.payment_id,'business',a.record#>>'{business,name}','title',coalesce(v.title,c.title),'message',coalesce(v.message,c.message),
 'offerPrice',i.offer_price,'area',coalesce(i.area,a.record#>>'{location,area}'),'templateKey',coalesce(i.template_key,'classic_teyza'),'imageBase64',encode(i.jpeg,'base64'),'creativeRequired',(v.id IS NOT NULL OR p.draft ? 'creativeId'),
 'days',7*p.blocks,'amountCents',p.amount_cents,'state',CASE WHEN c.ends_at<=statement_timestamp() THEN 'expired' WHEN NOT teyza_registration.commerce_listing_active(c.registration_id) OR NOT teyza_registration.advertising_address_ready(c.registration_id) THEN 'held' ELSE 'published' END,
 'startsAt',c.starts_at,'endsAt',c.ends_at) row
 FROM teyza_registration.commerce_advertising_campaigns c JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_registration.applications a ON a.registration_id=c.registration_id
 LEFT JOIN LATERAL (SELECT v.* FROM teyza_registration.paid_ad_creative_revisions v WHERE v.payment_id=c.payment_id AND v.registration_id=c.registration_id AND v.state='published' ORDER BY v.draft_revision DESC LIMIT 1) v ON true
 LEFT JOIN teyza_registration.ad_creative_assets i ON i.registration_id=c.registration_id AND i.creative_id::text=coalesce(v.creative_id::text,p.draft->>'creativeId')
 WHERE c.publication_state='published' AND p.environment='live' AND p.state='paid' AND p.service='advertise' AND p.registration_id=c.registration_id
 ORDER BY c.starts_at DESC,c.payment_id LIMIT 4 OFFSET p_offset) x;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'businesses',business_rows,'staffAds',staff_rows,'paidAds',paid_rows,'staffCount',staff_count,'paidCount',paid_count,'offset',p_offset));
END $fn$;
COMMIT;
