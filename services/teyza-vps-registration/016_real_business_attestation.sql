-- 016: separate genuine business details and explicit owner declaration.
-- No production route or new role grants. The existing locked gateway stays
-- locked. Apply only as part of a separately accepted deployment.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff'
 OR to_regclass('teyza_registration.real_capture_permits') IS NULL
 OR EXISTS(SELECT 1 FROM teyza_registration.real_capture_permits)
 OR EXISTS(SELECT 1 FROM teyza_registration.real_evidence_assets)
 OR EXISTS(SELECT 1 FROM teyza_registration.real_location_requests)
 OR EXISTS(SELECT 1 FROM teyza_registration.real_review_requests)
 OR EXISTS(SELECT 1 FROM teyza_registration.real_evidence_access)
 THEN RAISE EXCEPTION 'Expected empty locked real evidence storage'; END IF;
END $guard$;
CREATE TABLE teyza_registration.real_business_attestations (
 LIKE teyza_registration.pilot_business_details INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
 PRIMARY KEY(intake_id),
 FOREIGN KEY(intake_id) REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 attestation_id uuid NOT NULL UNIQUE,
 contact_hash text NOT NULL CHECK(contact_hash ~ '^[a-f0-9]{64}$'),
 notice_version text NOT NULL CHECK(notice_version='real-evidence-pilot-v1'),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at>recorded_at AND expires_at<=recorded_at+interval '7 days')
);
REVOKE ALL ON TABLE teyza_registration.real_business_attestations FROM PUBLIC;

CREATE FUNCTION teyza_registration.real_contact_context(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; wa jsonb; pref teyza_registration.pilot_whatsapp_preferences%ROWTYPE;
BEGIN
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL OR NOT EXISTS(SELECT 1 FROM teyza_registration.owner_intake WHERE intake_id=who AND declared_intent='new_business')
 THEN RETURN jsonb_build_object('status',403); END IF;
 wa:=teyza_registration.pilot_whatsapp_status(p_uid,p_provider,p_subject,p_email);
 IF wa->>'status' IS DISTINCT FROM '200' OR wa->>'choice' IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO pref FROM teyza_registration.pilot_whatsapp_preferences WHERE intake_id=who;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN jsonb_build_object('status',200,'intakeId',who,'primaryLast4',wa->>'primaryLast4',
 'contactHash',encode(sha256(convert_to(to_jsonb(pref)::text,'UTF8')),'hex'));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.real_contact_context(text,text,text,text) FROM PUBLIC;

CREATE FUNCTION teyza_registration.real_attestation_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE g jsonb; a teyza_registration.real_business_attestations%ROWTYPE; who uuid; state text;
BEGIN
 g:=teyza_registration.real_contact_context(p_uid,p_provider,p_subject,p_email);
 IF g->>'status' IS DISTINCT FROM '200' THEN RETURN jsonb_build_object('status',403); END IF;
 who:=(g->>'intakeId')::uuid;
 SELECT * INTO a FROM teyza_registration.real_business_attestations WHERE intake_id=who;
 IF NOT FOUND THEN state:='not_attested';
 ELSIF a.expires_at<=clock_timestamp() OR a.contact_hash IS DISTINCT FROM g->>'contactHash' THEN state:='context_changed';
 ELSIF EXISTS(SELECT 1 FROM teyza_registration.real_capture_permits WHERE intake_id=who AND expires_at>clock_timestamp()) THEN state:='capture_permitted';
 ELSE state:='awaiting_review'; END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'state',state,
 'businessName',CASE WHEN state IN ('awaiting_review','capture_permitted') THEN a.business_name ELSE NULL END,
 'expiresAt',CASE WHEN state IN ('awaiting_review','capture_permitted') THEN floor(extract(epoch FROM a.expires_at)*1000)::bigint ELSE NULL END,
 'businessApproved',false,'publicRegistrationEnabled',false));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.real_attestation_status(text,text,text,text) FROM PUBLIC;

CREATE FUNCTION teyza_registration.real_attestation_save(p_uid text,p_provider text,p_subject text,p_email text,p_id uuid,p_details jsonb,p_notice text,p_genuine boolean,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE g jsonb; who uuid; now_at timestamptz;
BEGIN
 IF p_id IS NULL OR p_notice IS DISTINCT FROM 'real-evidence-pilot-v1' OR p_genuine IS DISTINCT FROM true
 OR p_consent IS DISTINCT FROM true OR p_details IS NULL OR jsonb_typeof(p_details)<>'object'
 THEN RETURN jsonb_build_object('status',400); END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_details))<>7 OR NOT(p_details ?& ARRAY['name','category','businessType','province','legalType','companyName','registrationNumber'])
 OR EXISTS(SELECT 1 FROM jsonb_each(p_details) WHERE jsonb_typeof(value)<>'string')
 OR lower(btrim(p_details->>'name'))='teyza sample'
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 g:=teyza_registration.real_contact_context(p_uid,p_provider,p_subject,p_email);
 IF g->>'status' IS DISTINCT FROM '200' THEN RETURN g; END IF;
 who:=(g->>'intakeId')::uuid;
 IF EXISTS(SELECT 1 FROM teyza_registration.real_capture_permits WHERE intake_id=who)
 OR EXISTS(SELECT 1 FROM teyza_registration.real_business_attestations WHERE intake_id=who AND expires_at>clock_timestamp())
 THEN RETURN jsonb_build_object('status',409); END IF;
 now_at:=clock_timestamp();
 BEGIN
 INSERT INTO teyza_registration.real_business_attestations(intake_id,business_name,category,business_type,province,legal_type,company_name,registration_number,
 recorded_at,attestation_id,contact_hash,notice_version,expires_at)
 VALUES(who,p_details->>'name',p_details->>'category',p_details->>'businessType',p_details->>'province',p_details->>'legalType',
 p_details->>'companyName',p_details->>'registrationNumber',now_at,p_id,g->>'contactHash',p_notice,now_at+interval '7 days')
 ON CONFLICT(intake_id) DO UPDATE SET business_name=EXCLUDED.business_name,category=EXCLUDED.category,business_type=EXCLUDED.business_type,
 province=EXCLUDED.province,legal_type=EXCLUDED.legal_type,company_name=EXCLUDED.company_name,registration_number=EXCLUDED.registration_number,
 recorded_at=EXCLUDED.recorded_at,attestation_id=EXCLUDED.attestation_id,contact_hash=EXCLUDED.contact_hash,notice_version=EXCLUDED.notice_version,expires_at=EXCLUDED.expires_at;
 EXCEPTION WHEN check_violation OR not_null_violation OR unique_violation THEN RETURN jsonb_build_object('status',400);
 END;
 RETURN teyza_registration.real_attestation_status(p_uid,p_provider,p_subject,p_email);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.real_attestation_save(text,text,text,text,uuid,jsonb,text,boolean,boolean) FROM PUBLIC;

CREATE FUNCTION teyza_registration.real_attestation_queue(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reviewer uuid; reviewer_email text; items jsonb;
BEGIN
 reviewer:=teyza_registration.active_admin(p_token);
 IF reviewer IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT lower(btrim(email)) INTO reviewer_email FROM teyza.accounts WHERE id=reviewer;
 SELECT coalesce(jsonb_agg(v.item),'[]'::jsonb) INTO items FROM (
 SELECT jsonb_build_object('id',a.intake_id,'businessName',a.business_name,'category',a.category,'businessType',a.business_type,
 'province',a.province,'legalType',a.legal_type,'verifiedEmail',o.verified_email,'primaryLast4',c.g->>'primaryLast4',
 'noticeVersion',a.notice_version,'expiresAt',floor(extract(epoch FROM a.expires_at)*1000)::bigint) item
 FROM teyza_registration.real_business_attestations a JOIN teyza_registration.owner_intake o ON o.intake_id=a.intake_id
 CROSS JOIN LATERAL (SELECT teyza_registration.real_contact_context(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email) g) c
 WHERE a.expires_at>clock_timestamp() AND c.g->>'status'='200' AND a.contact_hash=c.g->>'contactHash'
 AND lower(btrim(o.verified_email)) IS DISTINCT FROM reviewer_email AND o.canonical_owner_id IS DISTINCT FROM reviewer
 AND NOT EXISTS(SELECT 1 FROM teyza_registration.real_capture_permits p WHERE p.intake_id=a.intake_id)
 ORDER BY a.recorded_at DESC LIMIT 50) v;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('items',items,'businessApprovalEnabled',false));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.real_attestation_queue(bytea) FROM PUBLIC;

CREATE OR REPLACE FUNCTION teyza_registration.real_evidence_context(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; b teyza_registration.real_business_attestations%ROWTYPE; w teyza_registration.pilot_whatsapp_preferences%ROWTYPE;
 gate jsonb; h text; assets jsonb; ids uuid[]; loc jsonb; permit uuid;
BEGIN
 gate:=teyza_registration.real_contact_context(p_uid,p_provider,p_subject,p_email);
 IF gate->>'status' IS DISTINCT FROM '200' THEN RETURN jsonb_build_object('status',403); END IF;
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 SELECT permit_id INTO permit FROM teyza_registration.real_capture_permits WHERE intake_id=who AND expires_at>clock_timestamp();
 IF permit IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO b FROM teyza_registration.real_business_attestations WHERE intake_id=who AND expires_at>clock_timestamp() AND contact_hash=gate->>'contactHash';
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
CREATE OR REPLACE FUNCTION teyza_registration.real_capture_grant(p_token bytea,p_intake uuid,p_permit uuid,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE reviewer uuid; o teyza_registration.owner_intake%ROWTYPE; a teyza_registration.real_business_attestations%ROWTYPE; g jsonb;
BEGIN
 reviewer:=teyza_registration.active_admin(p_token);
 IF reviewer IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_consent IS DISTINCT FROM true OR p_permit IS NULL OR p_intake IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 IF NOT FOUND OR o.state<>'pending_identity_review' OR o.declared_intent<>'new_business'
 OR o.canonical_owner_id=reviewer OR EXISTS(SELECT 1 FROM teyza.accounts reviewer_account WHERE reviewer_account.id=reviewer AND lower(btrim(reviewer_account.email))=lower(btrim(o.verified_email)))
 THEN RETURN jsonb_build_object('status',403); END IF;
 g:=teyza_registration.real_contact_context(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email);
 SELECT * INTO a FROM teyza_registration.real_business_attestations WHERE intake_id=p_intake AND expires_at>clock_timestamp();
 IF g->>'status' IS DISTINCT FROM '200' OR a.intake_id IS NULL OR a.contact_hash IS DISTINCT FROM g->>'contactHash'
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.real_capture_permits WHERE intake_id=p_intake) THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO teyza_registration.real_capture_permits(intake_id,permit_id,reviewer_id,expires_at)
 VALUES(p_intake,p_permit,reviewer,a.expires_at);
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('realEvidenceEnabled',true,'businessApproved',false));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.real_review_snapshot(p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE o teyza_registration.owner_intake%ROWTYPE; l teyza_registration.real_location_requests%ROWTYPE; g jsonb; a teyza_registration.real_business_attestations%ROWTYPE; c jsonb;
BEGIN
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN NULL; END IF;
 g:=teyza_registration.real_evidence_context(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email);
 IF g->>'status' IS DISTINCT FROM '200' OR jsonb_array_length(g->'assets')<>3 OR g->'location' IS NULL OR g->'location'='null'::jsonb THEN RETURN NULL; END IF;
 SELECT * INTO l FROM teyza_registration.real_location_requests WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO a FROM teyza_registration.real_business_attestations WHERE intake_id=p_intake;
 IF NOT FOUND THEN RETURN NULL; END IF;
 c:=teyza_registration.real_contact_context(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email);
 IF c->>'status' IS DISTINCT FROM '200' THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('hash',encode(sha256(convert_to(jsonb_build_array(g->>'contextHash',g->'assets',to_jsonb(l))::text,'UTF8')),'hex'),
 'name',g->>'name','province',g->>'province','legalType',g->>'legalType','category',a.category,'businessType',a.business_type,
 'companyName',a.company_name,'registrationNumber',a.registration_number,'verifiedEmail',o.verified_email,'primaryLast4',c->>'primaryLast4','noticeVersion',a.notice_version,'assets',g->'assets','location',l.location_data,'claimKind',l.claim_kind,'placeId',l.place_id);
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.real_capture_withdraw(p_uid text,p_provider text,p_subject text,p_email text,p_confirm boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 IF p_confirm IS DISTINCT FROM true THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 SELECT intake_id INTO who FROM teyza_registration.owner_intake WHERE auth_project='business-lift-3c19c' AND auth_uid=p_uid
 AND provider_id=p_provider AND provider_subject=p_subject AND lower(btrim(verified_email))=lower(btrim(p_email));
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 DELETE FROM teyza_registration.real_capture_permits WHERE intake_id=who;
 DELETE FROM teyza_registration.real_business_attestations WHERE intake_id=who;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('withdrawn',true,'businessApproved',false));
END $fn$;
CREATE OR REPLACE FUNCTION teyza_registration.real_capture_purge_expired()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE n integer;
BEGIN
 PERFORM pg_advisory_xact_lock(7348627,1);
 DELETE FROM teyza_registration.real_capture_permits WHERE expires_at<=clock_timestamp();
 GET DIAGNOSTICS n=ROW_COUNT;
 DELETE FROM teyza_registration.real_business_attestations WHERE expires_at<=clock_timestamp() AND NOT EXISTS(SELECT 1 FROM teyza_registration.real_capture_permits p WHERE p.intake_id=real_business_attestations.intake_id);
 RETURN n;
END $fn$;
