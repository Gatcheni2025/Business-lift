-- 036: Authenticated owner profile, read only. No payment, map or merchant grant.
CREATE OR REPLACE FUNCTION teyza_registration.final_owner_projection(p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE f teyza_registration.public_final_submissions%ROWTYPE; state text; active boolean:=false; g jsonb; profile jsonb;
BEGIN
 SELECT * INTO f FROM teyza_registration.public_final_submissions WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN jsonb_build_object('schema',1,'state','not_submitted','revision',0,'businessApproved',false,'membershipActive',false); END IF;
 state:=f.state;
 IF state='pending_review' THEN
  g:=teyza_registration.public_membership_context(p_intake);
  IF g IS NULL OR g->>'hash' IS DISTINCT FROM f.snapshot_hash OR g->>'revision' IS DISTINCT FROM f.review_revision::text
   OR NOT teyza_registration.final_current_membership(p_intake,g) THEN state:='verification_expired'; END IF;
 END IF;
 IF state='approved' THEN
  active:=EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements e
  WHERE e.registration_id=f.registration_id AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp());
  SELECT jsonb_build_object('name',a.record#>>'{business,name}','category',a.record#>>'{business,category}',
   'businessType',a.record#>>'{business,businessType}','address',a.record#>>'{location,address}',
   'area',a.record#>>'{location,area}','city',a.record#>>'{location,city}','province',a.record#>>'{location,province}',
   'freeListingActive',EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=a.registration_id AND e.source='voucher' AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp()),
   'membershipEndsAt',(SELECT max(e.ends_at) FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=a.registration_id AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp()))
  INTO profile FROM teyza_registration.applications a JOIN teyza_registration.owner_intake o ON o.intake_id=p_intake AND o.canonical_owner_id=a.owner_id
  WHERE a.registration_id=f.registration_id AND a.status='approved';
 END IF;
 RETURN jsonb_build_object('schema',1,'state',state,'revision',f.revision,'businessApproved',state='approved','membershipActive',active,
 'registrationId',f.registration_id,'businessProfile',profile,
 'mapPublicationPending',CASE WHEN state='approved' THEN coalesce((SELECT a.record#>>'{location,mapPublicationPending}'='true' FROM teyza_registration.applications a WHERE a.registration_id=f.registration_id),false) ELSE false END,
 'reason',CASE WHEN state IN ('needs_correction','rejected') THEN f.reason ELSE NULL END);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.final_owner_projection(uuid) FROM PUBLIC;
