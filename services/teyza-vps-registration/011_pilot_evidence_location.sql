-- Candidate private evidence + location/claim storage. No canonical business,
-- public asset, verified location/ownership, account entitlement or payment.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR to_regclass('teyza_registration.pilot_business_details') IS NULL
 THEN RAISE EXCEPTION 'Accepted business pilot required'; END IF;
END $guard$;
CREATE TABLE teyza_registration.pilot_evidence_assets (
 intake_id uuid NOT NULL REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 slot text NOT NULL CHECK(slot IN ('selfie','frontage','legal')),
 asset_id uuid NOT NULL UNIQUE,
 context_hash text NOT NULL CHECK(context_hash ~ '^[a-f0-9]{64}$'),
 kind text NOT NULL,
 iv bytea NOT NULL CHECK(octet_length(iv)=12),
 auth_tag bytea NOT NULL CHECK(octet_length(auth_tag)=16),
 ciphertext bytea NOT NULL CHECK(octet_length(ciphertext) BETWEEN 5 AND 10485760),
 key_version integer NOT NULL CHECK(key_version>=1),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(intake_id,slot),
 CHECK((slot='selfie' AND kind='selfie') OR (slot='frontage' AND kind='shop_front') OR
 (slot='legal' AND kind IN ('company_registration','id','passport')))
);
CREATE TABLE teyza_registration.pilot_location_requests (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 context_hash text NOT NULL CHECK(context_hash ~ '^[a-f0-9]{64}$'),
 evidence_ids uuid[] NOT NULL CHECK(cardinality(evidence_ids)=3),
 location_data jsonb NOT NULL CHECK(jsonb_typeof(location_data)='object'),
 claim_kind text NOT NULL CHECK(claim_kind IN ('existing','new')),
 place_id text CHECK(place_id ~ '^ovt_[a-f0-9]{64}$'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((claim_kind='existing')=(place_id IS NOT NULL))
);
REVOKE ALL ON TABLE teyza_registration.pilot_evidence_assets,teyza_registration.pilot_location_requests FROM PUBLIC;
-- Server-owned context changes with business/contact record revisions. An
-- old upload/claim cannot satisfy a changed business or contact preference.
CREATE FUNCTION teyza_registration.pilot_evidence_context(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; b teyza_registration.pilot_business_details%ROWTYPE; w teyza_registration.pilot_whatsapp_preferences%ROWTYPE;
 gate jsonb; h text; assets jsonb; ids uuid[]; loc jsonb;
BEGIN
 gate:=teyza_registration.pilot_business_status(p_uid,p_provider,p_subject,p_email);
 IF gate->>'status' IS DISTINCT FROM '200' OR gate->>'details' IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 SELECT * INTO b FROM teyza_registration.pilot_business_details WHERE intake_id=who;
 SELECT * INTO w FROM teyza_registration.pilot_whatsapp_preferences WHERE intake_id=who;
 IF b.intake_id IS NULL OR w.intake_id IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 h:=encode(sha256(convert_to(jsonb_build_array(to_jsonb(b),to_jsonb(w))::text,'UTF8')),'hex');
 SELECT coalesce(jsonb_agg(jsonb_build_object('slot',slot,'assetId',asset_id,'kind',kind) ORDER BY slot),'[]'::jsonb),
 coalesce(array_agg(asset_id ORDER BY slot),ARRAY[]::uuid[]) INTO assets,ids
 FROM teyza_registration.pilot_evidence_assets WHERE intake_id=who AND context_hash=h;
 SELECT jsonb_build_object('kind',claim_kind,'placeId',place_id,'reviewRequired',true)
 INTO loc FROM teyza_registration.pilot_location_requests WHERE intake_id=who AND context_hash=h AND evidence_ids=ids;
 RETURN jsonb_build_object('status',200,'intakeId',who,'contextHash',h,'name',b.business_name,'province',b.province,
 'legalType',b.legal_type,'assets',assets,'location',loc);
END $fn$;
CREATE FUNCTION teyza_registration.pilot_evidence_save(p_uid text,p_provider text,p_subject text,p_email text,p_context text,
 p_asset uuid,p_slot text,p_kind text,p_iv bytea,p_tag bytea,p_cipher bytea,p_key_version integer,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE g jsonb; who uuid;
BEGIN
 IF p_consent IS DISTINCT FROM true OR p_slot IS NULL OR p_kind IS NULL OR p_asset IS NULL OR p_context IS NULL
 OR p_iv IS NULL OR p_tag IS NULL OR p_cipher IS NULL OR p_key_version IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 g:=teyza_registration.pilot_evidence_context(p_uid,p_provider,p_subject,p_email);
 IF g->>'status' IS DISTINCT FROM '200' THEN RETURN g; END IF;
 IF p_context IS DISTINCT FROM g->>'contextHash' THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_slot='legal' AND NOT ((g->>'legalType'='company' AND p_kind='company_registration') OR
 (g->>'legalType'='individual' AND p_kind IN ('id','passport'))) THEN RETURN jsonb_build_object('status',400); END IF;
 who:=(g->>'intakeId')::uuid;
 BEGIN
 INSERT INTO teyza_registration.pilot_evidence_assets(intake_id,slot,asset_id,context_hash,kind,iv,auth_tag,ciphertext,key_version)
 VALUES(who,p_slot,p_asset,p_context,p_kind,p_iv,p_tag,p_cipher,p_key_version)
 ON CONFLICT(intake_id,slot) DO UPDATE SET asset_id=EXCLUDED.asset_id,context_hash=EXCLUDED.context_hash,kind=EXCLUDED.kind,
 iv=EXCLUDED.iv,auth_tag=EXCLUDED.auth_tag,ciphertext=EXCLUDED.ciphertext,key_version=EXCLUDED.key_version,recorded_at=clock_timestamp();
 EXCEPTION WHEN check_violation OR not_null_violation OR unique_violation THEN RETURN jsonb_build_object('status',400);
 END;
 -- Any replaced evidence invalidates a prior location request.
 DELETE FROM teyza_registration.pilot_location_requests WHERE intake_id=who;
 RETURN teyza_registration.pilot_evidence_context(p_uid,p_provider,p_subject,p_email);
END $fn$;
CREATE FUNCTION teyza_registration.pilot_location_save(p_uid text,p_provider text,p_subject text,p_email text,
 p_context text,p_evidence_ids uuid[],p_location jsonb,p_kind text,p_place text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE g jsonb; who uuid; ids uuid[];
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 g:=teyza_registration.pilot_evidence_context(p_uid,p_provider,p_subject,p_email);
 IF g->>'status' IS DISTINCT FROM '200' THEN RETURN g; END IF;
 IF p_context IS DISTINCT FROM g->>'contextHash' THEN RETURN jsonb_build_object('status',409); END IF;
 who:=(g->>'intakeId')::uuid;
 SELECT array_agg(asset_id ORDER BY slot) INTO ids FROM teyza_registration.pilot_evidence_assets WHERE intake_id=who AND context_hash=p_context;
 IF cardinality(ids) IS DISTINCT FROM 3 OR p_evidence_ids IS DISTINCT FROM ids THEN RETURN jsonb_build_object('status',409); END IF;
 -- Narrow server adapter contract; fields are not a verified GPS receipt.
 IF p_location IS NULL OR jsonb_typeof(p_location)<>'object' OR octet_length(p_location::text)>3000
 OR p_location->>'province' IS DISTINCT FROM g->>'province'
 OR p_location->>'locationReviewRequired' IS DISTINCT FROM 'true'
 OR p_location->>'onSiteDeclared' IS DISTINCT FROM 'true'
 OR p_location->>'locationPublicationConsent' IS DISTINCT FROM 'true'
 OR p_kind IS NULL OR p_kind NOT IN ('existing','new') OR (p_kind='existing') IS DISTINCT FROM (p_place IS NOT NULL)
 THEN RETURN jsonb_build_object('status',400); END IF;
 BEGIN
 INSERT INTO teyza_registration.pilot_location_requests(intake_id,context_hash,evidence_ids,location_data,claim_kind,place_id)
 VALUES(who,p_context,ids,p_location,p_kind,p_place)
 ON CONFLICT(intake_id) DO UPDATE SET context_hash=EXCLUDED.context_hash,evidence_ids=EXCLUDED.evidence_ids,
 location_data=EXCLUDED.location_data,claim_kind=EXCLUDED.claim_kind,place_id=EXCLUDED.place_id,recorded_at=clock_timestamp();
 EXCEPTION WHEN check_violation OR not_null_violation THEN RETURN jsonb_build_object('status',400);
 END;
 RETURN teyza_registration.pilot_evidence_context(p_uid,p_provider,p_subject,p_email);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.pilot_evidence_context(text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.pilot_evidence_save(text,text,text,text,text,uuid,text,text,bytea,bytea,bytea,integer,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.pilot_location_save(text,text,text,text,text,uuid[],jsonb,text,text) FROM PUBLIC;
-- No public pilot role grants here. Enable only in a later isolated service
-- deployment after synthetic upload, access, retention and scanner acceptance.
