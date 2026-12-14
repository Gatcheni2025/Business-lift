-- Private, read-only owner view of approved registration card and retained uploads.
-- Identity is bound to the original verified provider/UID and canonical owner.
-- Never grant direct access to evidence tables, publish private images, or extend retention.
BEGIN;
SET LOCAL lock_timeout='8s';
CREATE FUNCTION teyza_registration.public_owner_profile_documents(p_uid text,p_provider text,p_subject text,p_email text,p_slot text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE o teyza_registration.owner_intake%ROWTYPE; a teyza_registration.applications%ROWTYPE;
 f teyza_registration.public_final_submissions%ROWTYPE; e teyza_registration.real_evidence_assets%ROWTYPE;
 documents jsonb; approved_asset text; public_fields jsonb;
BEGIN
 IF p_slot IS NULL OR p_slot NOT IN ('list','selfie','frontage','legal') THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT i.* INTO o FROM teyza_registration.owner_intake i JOIN teyza_registration.public_contact_admissions c USING(intake_id)
 WHERE i.auth_project='business-lift-3c19c' AND i.auth_uid=p_uid AND i.provider_id=p_provider AND i.provider_subject=p_subject
 AND lower(btrim(i.verified_email))=lower(btrim(p_email));
 IF NOT FOUND OR o.canonical_owner_id IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO f FROM teyza_registration.public_final_submissions WHERE intake_id=o.intake_id AND state='approved';
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO a FROM teyza_registration.applications WHERE registration_id=f.registration_id AND owner_id=o.canonical_owner_id AND status='approved';
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_slot='list' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('slot',v.slot,'kind',v.kind,'available',e.asset_id IS NOT NULL) ORDER BY v.slot),'[]'::jsonb)
  INTO documents FROM (VALUES
   ('selfie','selfie',a.record#>>'{evidence,selfie,assetId}'),
   ('frontage','shop_front',a.record#>>'{evidence,shopFront,assetId}'),
   ('legal',coalesce(a.record#>>'{evidence,legal,kind}','legal'),a.record#>>'{evidence,legal,assetId}')) v(slot,kind,asset_id)
  LEFT JOIN teyza_registration.real_evidence_assets e ON e.intake_id=o.intake_id AND e.slot=v.slot AND e.asset_id::text=v.asset_id
  WHERE v.asset_id IS NOT NULL;
  public_fields:=teyza_registration.listing_card_public_fields(a.registration_id);
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'registrationId',a.registration_id,
   'companyName',coalesce(a.record#>>'{business,companyName}',''),'registrationNumber',coalesce(a.record#>>'{business,registrationNumber}',''),
   'legalType',coalesce(a.record#>>'{business,legalType}',''),'email',o.verified_email,
   'phone',CASE WHEN a.record#>>'{phone,providerConfirmed}'='true' THEN a.record#>>'{phone,number}' ELSE '' END,
   'logoUrl',coalesce(public_fields->>'logoUrl',''),'aboutBusiness',coalesce(public_fields->>'aboutBusiness',''),'documents',documents));
 END IF;
 approved_asset:=CASE p_slot WHEN 'selfie' THEN a.record#>>'{evidence,selfie,assetId}' WHEN 'frontage' THEN a.record#>>'{evidence,shopFront,assetId}' ELSE a.record#>>'{evidence,legal,assetId}' END;
 SELECT * INTO e FROM teyza_registration.real_evidence_assets WHERE intake_id=o.intake_id AND slot=p_slot AND asset_id::text=approved_asset;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',a.registration_id,'slot',e.slot,'intakeId',e.intake_id,
 'assetId',e.asset_id,'kind',e.kind,'contextHash',e.context_hash,'keyVersion',e.key_version,
 'iv',encode(e.iv,'hex'),'tag',encode(e.auth_tag,'hex'),'ciphertext',encode(e.ciphertext,'base64'),'bytes',octet_length(e.ciphertext)));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.public_owner_profile_documents(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.public_owner_profile_documents(text,text,text,text,text) TO teyza_public_evidence;
COMMIT;
