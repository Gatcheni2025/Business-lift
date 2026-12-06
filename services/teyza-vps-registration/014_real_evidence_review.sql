-- Candidate private evidence + location/claim storage. No canonical business,
-- public asset, verified location/ownership, account entitlement or payment.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR to_regclass('teyza_registration.pilot_business_details') IS NULL
 THEN RAISE EXCEPTION 'Accepted business pilot required'; END IF;
END $guard$;
-- Private, real evidence collection is separately authorized. No synthetic
-- acceptance, image, location or voucher can become real evidence.
CREATE TABLE teyza_registration.real_capture_permits (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 permit_id uuid NOT NULL UNIQUE,
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at>granted_at AND expires_at<=granted_at+interval '7 days')
);
CREATE TABLE teyza_registration.real_review_requests (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.real_capture_permits(intake_id) ON DELETE CASCADE,
 snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}
 intake_id uuid NOT NULL REFERENCES teyza_registration.real_capture_permits(intake_id) ON DELETE CASCADE,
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
CREATE TABLE teyza_registration.real_location_requests (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.real_capture_permits(intake_id) ON DELETE CASCADE,
 context_hash text NOT NULL CHECK(context_hash ~ '^[a-f0-9]{64}$'),
 evidence_ids uuid[] NOT NULL CHECK(cardinality(evidence_ids)=3),
 location_data jsonb NOT NULL CHECK(jsonb_typeof(location_data)='object'),
 claim_kind text NOT NULL CHECK(claim_kind IN ('existing','new')),
 place_id text CHECK(place_id ~ '^ovt_[a-f0-9]{64}$'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((claim_kind='existing')=(place_id IS NOT NULL))
);
REVOKE ALL ON TABLE teyza_registration.real_evidence_assets,teyza_registration.real_location_requests FROM PUBLIC;
-- Server-owned context changes with business/contact record revisions. An
-- old upload/claim cannot satisfy a changed business or contact preference.
CREATE FUNCTION teyza_registration.real_evidence_context(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; b teyza_registration.pilot_business_details%ROWTYPE; w teyza_registration.pilot_whatsapp_preferences%ROWTYPE;
 gate jsonb; h text; assets jsonb; ids uuid[]; loc jsonb; permit uuid;
BEGIN
 gate:=teyza_registration.pilot_business_status(p_uid,p_provider,p_subject,p_email);
 IF gate->>'status' IS DISTINCT FROM '200' OR gate->>'details' IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 SELECT permit_id INTO permit FROM teyza_registration.real_capture_permits WHERE intake_id=who AND expires_at>clock_timestamp();
 IF permit IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO b FROM teyza_registration.pilot_business_details WHERE intake_id=who;
 SELECT * INTO w FROM teyza_registration.pilot_whatsapp_preferences WHERE intake_id=who;
 IF b.intake_id IS NULL OR w.intake_id IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 h:=encode(sha256(convert_to(jsonb_build_array(permit,to_jsonb(b),to_jsonb(w))::text,'UTF8')),'hex');
 SELECT coalesce(jsonb_agg(jsonb_build_object('slot',slot,'assetId',asset_id,'kind',kind) ORDER BY slot),'[]'::jsonb),
 coalesce(array_agg(asset_id ORDER BY slot),ARRAY[]::uuid[]) INTO assets,ids
 FROM teyza_registration.real_evidence_assets WHERE intake_id=who AND context_hash=h;
 SELECT jsonb_build_object('kind',claim_kind,'placeId',place_id,'reviewRequired',true)
 INTO loc FROM teyza_registration.real_location_requests WHERE intake_id=who AND context_hash=h AND evidence_ids=ids;
 RETURN jsonb_build_object('status',200,'intakeId',who,'contextHash',h,'name',b.business_name,'province',b.province,
 'legalType',b.legal_type,'assets',assets,'location',loc);
END $fn$;
CREATE FUNCTION teyza_registration.real_evidence_save(p_uid text,p_provider text,p_subject text,p_email text,p_context text,
 p_asset uuid,p_slot text,p_kind text,p_iv bytea,p_tag bytea,p_cipher bytea,p_key_version integer,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE g jsonb; who uuid;
BEGIN
 IF p_consent IS DISTINCT FROM true OR p_slot IS NULL OR p_kind IS NULL OR p_asset IS NULL OR p_context IS NULL
 OR p_iv IS NULL OR p_tag IS NULL OR p_cipher IS NULL OR p_key_version IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 g:=teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
 IF g->>'status' IS DISTINCT FROM '200' THEN RETURN g; END IF;
 IF p_context IS DISTINCT FROM g->>'contextHash' THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_slot='legal' AND NOT ((g->>'legalType'='company' AND p_kind='company_registration') OR
 (g->>'legalType'='individual' AND p_kind IN ('id','passport'))) THEN RETURN jsonb_build_object('status',400); END IF;
 who:=(g->>'intakeId')::uuid;
 IF EXISTS(SELECT 1 FROM teyza_registration.real_review_requests WHERE intake_id=who AND state IN ('pending_review','evidence_accepted','rejected')) THEN RETURN jsonb_build_object('status',409); END IF;
 BEGIN
 INSERT INTO teyza_registration.real_evidence_assets(intake_id,slot,asset_id,context_hash,kind,iv,auth_tag,ciphertext,key_version)
 VALUES(who,p_slot,p_asset,p_context,p_kind,p_iv,p_tag,p_cipher,p_key_version)
 ON CONFLICT(intake_id,slot) DO UPDATE SET asset_id=EXCLUDED.asset_id,context_hash=EXCLUDED.context_hash,kind=EXCLUDED.kind,
 iv=EXCLUDED.iv,auth_tag=EXCLUDED.auth_tag,ciphertext=EXCLUDED.ciphertext,key_version=EXCLUDED.key_version,recorded_at=clock_timestamp();
 EXCEPTION WHEN check_violation OR not_null_violation OR unique_violation THEN RETURN jsonb_build_object('status',400);
 END;
 -- Any replaced evidence invalidates a prior location request.
 DELETE FROM teyza_registration.real_location_requests WHERE intake_id=who;
 RETURN teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
END $fn$;
CREATE FUNCTION teyza_registration.real_location_save(p_uid text,p_provider text,p_subject text,p_email text,
 p_context text,p_evidence_ids uuid[],p_location jsonb,p_kind text,p_place text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE g jsonb; who uuid; ids uuid[];
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 g:=teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
 IF g->>'status' IS DISTINCT FROM '200' THEN RETURN g; END IF;
 IF p_context IS DISTINCT FROM g->>'contextHash' THEN RETURN jsonb_build_object('status',409); END IF;
 who:=(g->>'intakeId')::uuid;
 IF EXISTS(SELECT 1 FROM teyza_registration.real_review_requests WHERE intake_id=who AND state IN ('pending_review','evidence_accepted','rejected')) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT array_agg(asset_id ORDER BY slot) INTO ids FROM teyza_registration.real_evidence_assets WHERE intake_id=who AND context_hash=p_context;
 IF cardinality(ids) IS DISTINCT FROM 3 OR p_evidence_ids IS DISTINCT FROM ids THEN RETURN jsonb_build_object('status',409); END IF;
 -- Narrow server adapter contract; fields are not a verified GPS receipt.
 IF p_location IS NULL OR jsonb_typeof(p_location)<>'object' OR octet_length(p_location::text)>3000
 OR p_location->>'province' IS DISTINCT FROM g->>'province'
 OR p_location->>'locationReviewRequired' IS DISTINCT FROM 'true'
 OR p_location->>'onSiteDeclared' IS DISTINCT FROM 'true'
 OR p_location->>'locationPublicationConsent' IS DISTINCT FROM 'true'
 OR p_location->>'ownerAuthorityDeclared' IS DISTINCT FROM 'true'
 OR p_location->>'duplicateReviewRequired' IS DISTINCT FROM 'true'
 OR coalesce(p_location->>'address','') IN ('','Synthetic acceptance address')
 OR coalesce(p_location->>'area','') IN ('','Synthetic test area')
 OR jsonb_typeof(p_location->'latitude') IS DISTINCT FROM 'number'
 OR jsonb_typeof(p_location->'longitude') IS DISTINCT FROM 'number'
 OR jsonb_typeof(p_location->'accuracyM') IS DISTINCT FROM 'number'
 OR jsonb_typeof(p_location->'capturedAt') IS DISTINCT FROM 'number'
 OR p_kind IS NULL OR p_kind NOT IN ('existing','new') OR (p_kind='existing') IS DISTINCT FROM (p_place IS NOT NULL)
 THEN RETURN jsonb_build_object('status',400); END IF;
 IF (p_location->>'latitude')::numeric NOT BETWEEN -35 AND -22 OR (p_location->>'longitude')::numeric NOT BETWEEN 16 AND 33
 OR (p_location->>'accuracyM')::numeric<=0 OR (p_location->>'accuracyM')::numeric>100
 OR (p_location->>'capturedAt')::numeric NOT BETWEEN extract(epoch FROM clock_timestamp())*1000-600000 AND extract(epoch FROM clock_timestamp())*1000+30000
 THEN RETURN jsonb_build_object('status',400); END IF;
 BEGIN
 INSERT INTO teyza_registration.real_location_requests(intake_id,context_hash,evidence_ids,location_data,claim_kind,place_id)
 VALUES(who,p_context,ids,p_location,p_kind,p_place)
 ON CONFLICT(intake_id) DO UPDATE SET context_hash=EXCLUDED.context_hash,evidence_ids=EXCLUDED.evidence_ids,
 location_data=EXCLUDED.location_data,claim_kind=EXCLUDED.claim_kind,place_id=EXCLUDED.place_id,recorded_at=clock_timestamp();
 EXCEPTION WHEN check_violation OR not_null_violation THEN RETURN jsonb_build_object('status',400);
 END;
 RETURN teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.real_evidence_context(text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.real_evidence_save(text,text,text,text,text,uuid,text,text,bytea,bytea,bytea,integer,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.real_location_save(text,text,text,text,text,uuid[],jsonb,text,text) FROM PUBLIC;
-- No public pilot role grants here. Enable only in a later isolated service
-- deployment after synthetic upload, access, retention and scanner acceptance.
),
 revision integer NOT NULL CHECK(revision>=1),
 state text NOT NULL CHECK(state IN ('pending_review','evidence_accepted','needs_correction','rejected')),
 submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reviewer_id uuid REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 decided_at timestamptz,
 reason text,
 CHECK((state='pending_review')=(reviewer_id IS NULL AND decided_at IS NULL)),
 CHECK(reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 500)
);
CREATE TABLE teyza_registration.real_evidence_access (
 intake_id uuid NOT NULL REFERENCES teyza_registration.real_review_requests(intake_id) ON DELETE CASCADE,
 revision integer NOT NULL,
 asset_id uuid NOT NULL,
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(intake_id,revision,asset_id,reviewer_id)
);
CREATE TABLE teyza_registration.real_evidence_assets (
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
CREATE TABLE teyza_registration.real_location_requests (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 context_hash text NOT NULL CHECK(context_hash ~ '^[a-f0-9]{64}$'),
 evidence_ids uuid[] NOT NULL CHECK(cardinality(evidence_ids)=3),
 location_data jsonb NOT NULL CHECK(jsonb_typeof(location_data)='object'),
 claim_kind text NOT NULL CHECK(claim_kind IN ('existing','new')),
 place_id text CHECK(place_id ~ '^ovt_[a-f0-9]{64}$'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((claim_kind='existing')=(place_id IS NOT NULL))
);
REVOKE ALL ON TABLE teyza_registration.real_evidence_assets,teyza_registration.real_location_requests FROM PUBLIC;
-- Server-owned context changes with business/contact record revisions. An
-- old upload/claim cannot satisfy a changed business or contact preference.
CREATE FUNCTION teyza_registration.real_evidence_context(p_uid text,p_provider text,p_subject text,p_email text)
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
 FROM teyza_registration.real_evidence_assets WHERE intake_id=who AND context_hash=h;
 SELECT jsonb_build_object('kind',claim_kind,'placeId',place_id,'reviewRequired',true)
 INTO loc FROM teyza_registration.real_location_requests WHERE intake_id=who AND context_hash=h AND evidence_ids=ids;
 RETURN jsonb_build_object('status',200,'intakeId',who,'contextHash',h,'name',b.business_name,'province',b.province,
 'legalType',b.legal_type,'assets',assets,'location',loc);
END $fn$;
CREATE FUNCTION teyza_registration.real_evidence_save(p_uid text,p_provider text,p_subject text,p_email text,p_context text,
 p_asset uuid,p_slot text,p_kind text,p_iv bytea,p_tag bytea,p_cipher bytea,p_key_version integer,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE g jsonb; who uuid;
BEGIN
 IF p_consent IS DISTINCT FROM true OR p_slot IS NULL OR p_kind IS NULL OR p_asset IS NULL OR p_context IS NULL
 OR p_iv IS NULL OR p_tag IS NULL OR p_cipher IS NULL OR p_key_version IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 g:=teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
 IF g->>'status' IS DISTINCT FROM '200' THEN RETURN g; END IF;
 IF p_context IS DISTINCT FROM g->>'contextHash' THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_slot='legal' AND NOT ((g->>'legalType'='company' AND p_kind='company_registration') OR
 (g->>'legalType'='individual' AND p_kind IN ('id','passport'))) THEN RETURN jsonb_build_object('status',400); END IF;
 who:=(g->>'intakeId')::uuid;
 IF EXISTS(SELECT 1 FROM teyza_registration.real_review_requests WHERE intake_id=who AND state IN ('pending_review','evidence_accepted','rejected')) THEN RETURN jsonb_build_object('status',409); END IF;
 BEGIN
 INSERT INTO teyza_registration.real_evidence_assets(intake_id,slot,asset_id,context_hash,kind,iv,auth_tag,ciphertext,key_version)
 VALUES(who,p_slot,p_asset,p_context,p_kind,p_iv,p_tag,p_cipher,p_key_version)
 ON CONFLICT(intake_id,slot) DO UPDATE SET asset_id=EXCLUDED.asset_id,context_hash=EXCLUDED.context_hash,kind=EXCLUDED.kind,
 iv=EXCLUDED.iv,auth_tag=EXCLUDED.auth_tag,ciphertext=EXCLUDED.ciphertext,key_version=EXCLUDED.key_version,recorded_at=clock_timestamp();
 EXCEPTION WHEN check_violation OR not_null_violation OR unique_violation THEN RETURN jsonb_build_object('status',400);
 END;
 -- Any replaced evidence invalidates a prior location request.
 DELETE FROM teyza_registration.real_location_requests WHERE intake_id=who;
 RETURN teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
END $fn$;
CREATE FUNCTION teyza_registration.real_location_save(p_uid text,p_provider text,p_subject text,p_email text,
 p_context text,p_evidence_ids uuid[],p_location jsonb,p_kind text,p_place text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE g jsonb; who uuid; ids uuid[];
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 g:=teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
 IF g->>'status' IS DISTINCT FROM '200' THEN RETURN g; END IF;
 IF p_context IS DISTINCT FROM g->>'contextHash' THEN RETURN jsonb_build_object('status',409); END IF;
 who:=(g->>'intakeId')::uuid;
 IF EXISTS(SELECT 1 FROM teyza_registration.real_review_requests WHERE intake_id=who AND state IN ('pending_review','evidence_accepted','rejected')) THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT array_agg(asset_id ORDER BY slot) INTO ids FROM teyza_registration.real_evidence_assets WHERE intake_id=who AND context_hash=p_context;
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
 INSERT INTO teyza_registration.real_location_requests(intake_id,context_hash,evidence_ids,location_data,claim_kind,place_id)
 VALUES(who,p_context,ids,p_location,p_kind,p_place)
 ON CONFLICT(intake_id) DO UPDATE SET context_hash=EXCLUDED.context_hash,evidence_ids=EXCLUDED.evidence_ids,
 location_data=EXCLUDED.location_data,claim_kind=EXCLUDED.claim_kind,place_id=EXCLUDED.place_id,recorded_at=clock_timestamp();
 EXCEPTION WHEN check_violation OR not_null_violation THEN RETURN jsonb_build_object('status',400);
 END;
 RETURN teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.real_evidence_context(text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.real_evidence_save(text,text,text,text,text,uuid,text,text,bytea,bytea,bytea,integer,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.real_location_save(text,text,text,text,text,uuid[],jsonb,text,text) FROM PUBLIC;
-- No public pilot role grants here. Enable only in a later isolated service
-- deployment after synthetic upload, access, retention and scanner acceptance.

CREATE FUNCTION teyza_registration.real_capture_grant(p_token bytea,p_intake uuid,p_permit uuid,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reviewer uuid; o teyza_registration.owner_intake%ROWTYPE;
BEGIN
 reviewer:=teyza_registration.active_admin(p_token);
 IF reviewer IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_consent IS DISTINCT FROM true OR p_permit IS NULL OR p_intake IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 IF NOT FOUND OR o.state<>'pending_identity_review' OR o.declared_intent<>'new_business'
 OR EXISTS(SELECT 1 FROM teyza.accounts a WHERE a.id=reviewer AND lower(btrim(a.email))=lower(btrim(o.verified_email)))
 THEN RETURN jsonb_build_object('status',403); END IF;
 IF (teyza_registration.pilot_business_status(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email)->>'status') IS DISTINCT FROM '200'
 OR NOT EXISTS(SELECT 1 FROM teyza_registration.pilot_business_details WHERE intake_id=p_intake)
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.real_capture_permits WHERE intake_id=p_intake) THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.real_capture_permits(intake_id,permit_id,reviewer_id,expires_at)
 VALUES(p_intake,p_permit,reviewer,statement_timestamp()+interval '7 days');
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('realEvidenceEnabled',true,'businessApproved',false));
END $fn$;

CREATE FUNCTION teyza_registration.real_review_snapshot(p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE o teyza_registration.owner_intake%ROWTYPE; l teyza_registration.real_location_requests%ROWTYPE; g jsonb;
BEGIN
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN NULL; END IF;
 g:=teyza_registration.real_evidence_context(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email);
 IF g->>'status' IS DISTINCT FROM '200' OR jsonb_array_length(g->'assets')<>3 OR g->'location' IS NULL OR g->'location'='null'::jsonb THEN RETURN NULL; END IF;
 SELECT * INTO l FROM teyza_registration.real_location_requests WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('hash',encode(sha256(convert_to(jsonb_build_array(g->>'contextHash',g->'assets',to_jsonb(l))::text,'UTF8')),'hex'),
 'name',g->>'name','province',g->>'province','legalType',g->>'legalType','assets',g->'assets','location',l.location_data,'claimKind',l.claim_kind,'placeId',l.place_id);
END $fn$;
CREATE FUNCTION teyza_registration.real_review_submit(p_uid text,p_provider text,p_subject text,p_email text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE g jsonb; s jsonb; who uuid; r teyza_registration.real_review_requests%ROWTYPE;
BEGIN
 IF p_confirm IS DISTINCT FROM true THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 g:=teyza_registration.real_evidence_context(p_uid,p_provider,p_subject,p_email);
 IF g->>'status' IS DISTINCT FROM '200' THEN RETURN jsonb_build_object('status',403); END IF;
 who:=(g->>'intakeId')::uuid; s:=teyza_registration.real_review_snapshot(who);
 IF s IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO r FROM teyza_registration.real_review_requests WHERE intake_id=who FOR UPDATE;
 IF FOUND AND r.state<>'needs_correction' THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.real_review_requests(intake_id,snapshot_hash,revision,state) VALUES(who,s->>'hash',1,'pending_review')
 ON CONFLICT(intake_id) DO UPDATE SET snapshot_hash=EXCLUDED.snapshot_hash,revision=real_review_requests.revision+1,state='pending_review',
 submitted_at=clock_timestamp(),decided_at=NULL,reviewer_id=NULL,reason=NULL RETURNING * INTO r;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',r.state,'revision',r.revision,'businessApproved',false));
END $fn$;
CREATE FUNCTION teyza_registration.real_capture_withdraw(p_uid text,p_provider text,p_subject text,p_email text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 IF p_confirm IS DISTINCT FROM true THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT intake_id INTO who FROM teyza_registration.owner_intake WHERE auth_project='business-lift-3c19c' AND auth_uid=p_uid
 AND provider_id=p_provider AND provider_subject=p_subject AND lower(btrim(verified_email))=lower(btrim(p_email));
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 DELETE FROM teyza_registration.real_capture_permits WHERE intake_id=who;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('withdrawn',true,'businessApproved',false));
END $fn$;

CREATE FUNCTION teyza_registration.real_review_admin(p_token bytea,p_action text,p_intake uuid,p_revision integer,p_asset uuid,p_decision text,p_checks boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reviewer uuid; reviewer_email text; r teyza_registration.real_review_requests%ROWTYPE; s jsonb; e teyza_registration.real_evidence_assets%ROWTYPE; items jsonb;
BEGIN
 reviewer:=teyza_registration.active_admin(p_token);
 IF reviewer IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT lower(btrim(email)) INTO reviewer_email FROM teyza.accounts WHERE id=reviewer;
 PERFORM pg_advisory_xact_lock(7348627,1);
 IF p_action='list' THEN
 SELECT coalesce(jsonb_agg(v.item),'[]'::jsonb) INTO items FROM (
 SELECT jsonb_build_object('id',q.intake_id,'state',q.state,'revision',q.revision,'details',s.snap-'hash') AS item
 FROM teyza_registration.real_review_requests q JOIN teyza_registration.owner_intake o ON o.intake_id=q.intake_id
 CROSS JOIN LATERAL (SELECT teyza_registration.real_review_snapshot(q.intake_id) AS snap) s
 WHERE lower(btrim(o.verified_email)) IS DISTINCT FROM reviewer_email AND o.canonical_owner_id IS DISTINCT FROM reviewer
 AND s.snap->>'hash'=q.snapshot_hash ORDER BY q.submitted_at DESC LIMIT 50) v;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('items',items,'businessApprovalEnabled',false));
 END IF;
 IF p_action IS NULL OR p_action NOT IN ('view','ack_view','review') OR p_intake IS NULL OR p_revision IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 IF NOT EXISTS(SELECT 1 FROM teyza_registration.owner_intake o WHERE o.intake_id=p_intake
 AND lower(btrim(o.verified_email)) IS DISTINCT FROM reviewer_email AND o.canonical_owner_id IS DISTINCT FROM reviewer) THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO r FROM teyza_registration.real_review_requests WHERE intake_id=p_intake FOR UPDATE;
 s:=teyza_registration.real_review_snapshot(p_intake);
 IF r.intake_id IS NULL OR r.state<>'pending_review' OR r.revision<>p_revision OR s IS NULL OR s->>'hash' IS DISTINCT FROM r.snapshot_hash
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF p_action IN ('view','ack_view') THEN
 SELECT * INTO e FROM teyza_registration.real_evidence_assets WHERE intake_id=p_intake AND asset_id=p_asset;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(s->'assets') a WHERE a->>'assetId'=p_asset::text) THEN RETURN jsonb_build_object('status',404); END IF;
 IF p_action='ack_view' THEN
 INSERT INTO teyza_registration.real_evidence_access(intake_id,revision,asset_id,reviewer_id) VALUES(p_intake,p_revision,p_asset,reviewer)
 ON CONFLICT(intake_id,revision,asset_id,reviewer_id) DO UPDATE SET opened_at=clock_timestamp();
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('recorded',true));
 END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('intakeId',e.intake_id,'assetId',e.asset_id,'contextHash',e.context_hash,'kind',e.kind,
 'keyVersion',e.key_version,'iv',encode(e.iv,'hex'),'tag',encode(e.auth_tag,'hex'),'ciphertext',encode(e.ciphertext,'base64'),'bytes',octet_length(e.ciphertext)));
 END IF;
 IF p_decision IS NULL OR p_decision NOT IN ('evidence_accepted','needs_correction','rejected') OR p_checks IS DISTINCT FROM true
 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 500 THEN RETURN jsonb_build_object('status',400); END IF;
 IF p_decision='evidence_accepted' AND EXISTS(SELECT 1 FROM jsonb_array_elements(s->'assets') a
 WHERE NOT EXISTS(SELECT 1 FROM teyza_registration.real_evidence_access v WHERE v.intake_id=p_intake AND v.revision=p_revision AND v.reviewer_id=reviewer AND v.asset_id=(a->>'assetId')::uuid))
 THEN RETURN jsonb_build_object('status',409); END IF;
 UPDATE teyza_registration.real_review_requests SET state=p_decision,revision=revision+1,decided_at=clock_timestamp(),reviewer_id=reviewer,reason=btrim(p_reason)
 WHERE intake_id=p_intake RETURNING * INTO r;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('state',r.state,'revision',r.revision,'businessApproved',false));
END $fn$;
CREATE FUNCTION teyza_registration.real_capture_purge_expired()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE n integer;
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 DELETE FROM teyza_registration.real_capture_permits WHERE expires_at<=clock_timestamp();
 GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
END $fn$;
REVOKE ALL ON TABLE teyza_registration.real_capture_permits,teyza_registration.real_review_requests,teyza_registration.real_evidence_access FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.real_capture_grant(bytea,uuid,uuid,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.real_review_snapshot(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.real_review_submit(text,text,text,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.real_capture_withdraw(text,text,text,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.real_capture_purge_expired() FROM PUBLIC;
-- No production service roles receive access at this stage.
