-- Candidate restricted owner review bridge. No public grants or rollout.
-- Existing evidence remains encrypted under its ORIGINAL context hash.
-- Must apply after native-free-admin-approval.sql.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp;
CREATE TABLE teyza_agent_assist.native_free_owner_declarations(
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.real_capture_permits(intake_id) ON DELETE CASCADE,
 case_context text NOT NULL CHECK(case_context~'^[a-f0-9]{64}$'),
 terms_version text NOT NULL CHECK(terms_version='agent-free-owner-review-v1'),
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 publication_consent boolean NOT NULL CHECK(publication_consent),
 owner_authority boolean NOT NULL CHECK(owner_authority)
);
REVOKE ALL ON teyza_agent_assist.native_free_owner_declarations FROM PUBLIC;

-- Never substitute a fabricated legacy social identity, phone challenge,
-- or fresh GPS reading. An independently reviewed saved address is allowed.
CREATE FUNCTION teyza_agent_assist.native_free_review_snapshot(p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
DECLARE d teyza_agent_assist.native_free_owner_declarations%ROWTYPE;
 b teyza_registration.real_business_attestations%ROWTYPE;
 w teyza_registration.pilot_whatsapp_preferences%ROWTYPE;
 l teyza_registration.real_location_requests%ROWTYPE;
 p teyza_registration.pilot_phone_challenges%ROWTYPE;
 c teyza_agent_assist.cases%ROWTYPE; permit uuid; ids uuid[]; assets jsonb;
BEGIN
 IF NOT teyza_agent_assist.native_free_review_candidate(p_intake) THEN RETURN NULL; END IF;
 SELECT * INTO d FROM teyza_agent_assist.native_free_owner_declarations WHERE intake_id=p_intake;
 SELECT * INTO b FROM teyza_registration.real_business_attestations WHERE intake_id=p_intake AND expires_at>clock_timestamp();
 SELECT * INTO w FROM teyza_registration.pilot_whatsapp_preferences WHERE intake_id=p_intake;
 SELECT * INTO l FROM teyza_registration.real_location_requests WHERE intake_id=p_intake;
 SELECT * INTO p FROM teyza_registration.pilot_phone_challenges WHERE id=w.primary_proof_id AND intake_id=p_intake AND state='verified' AND verification_provider='twilio' AND verification_purpose='primary' AND verified_at IS NOT NULL;
 SELECT permit_id INTO permit FROM teyza_registration.real_capture_permits WHERE intake_id=p_intake AND expires_at>clock_timestamp();
 SELECT ca.* INTO c FROM teyza_agent_assist.cases ca JOIN teyza_agent_assist.owner_bindings ob ON ob.case_id=ca.id WHERE ob.intake_id=p_intake;
 IF d.intake_id IS NULL OR b.intake_id IS NULL OR w.intake_id IS NULL OR l.intake_id IS NULL OR p.id IS NULL OR permit IS NULL OR c.id IS NULL
 OR b.contact_hash IS DISTINCT FROM encode(sha256(convert_to(to_jsonb(w)::text,'UTF8')),'hex')
 OR d.case_context IS DISTINCT FROM encode(sha256(convert_to(jsonb_build_array('native-owner-pilot-evidence-v1',p_intake,c.id,c.details)::text,'UTF8')),'hex')
 OR l.context_hash IS DISTINCT FROM d.case_context
 OR b.legal_type IS DISTINCT FROM 'individual'
 OR w.choice NOT IN ('same','none') OR w.secondary_proof_id IS NOT NULL
 OR NOT EXISTS(SELECT FROM teyza_agent_assist.native_pilot_evidence_packets n WHERE n.intake_id=p_intake AND n.context_hash=d.case_context)
 THEN RETURN NULL; END IF;
 SELECT array_agg(asset_id ORDER BY slot),jsonb_agg(jsonb_build_object('slot',slot,'assetId',asset_id,'kind',kind) ORDER BY slot)
 INTO ids,assets FROM teyza_registration.real_evidence_assets WHERE intake_id=p_intake AND context_hash=d.case_context
 AND ((slot='legal' AND kind IN ('id','passport')) OR (slot='selfie' AND kind='selfie') OR (slot='frontage' AND kind='shop_front'));
 IF cardinality(ids) IS DISTINCT FROM 3 OR l.evidence_ids IS DISTINCT FROM ids THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('hash',encode(sha256(convert_to(jsonb_build_array(permit,to_jsonb(d),to_jsonb(b),to_jsonb(w),p.id,assets,to_jsonb(l))::text,'UTF8')),'hex'),
 'name',b.business_name,'province',coalesce(l.location_data->>'province',b.province),'declaredProvince',b.province,'legalType',b.legal_type,
 'category',b.category,'businessType',b.business_type,'companyName',b.company_name,'registrationNumber',b.registration_number,
 'verifiedEmail',NULL,'primaryLast4',right(p.phone,4),'noticeVersion',b.notice_version,'assets',assets,'location',l.location_data,
 'claimKind',l.claim_kind,'placeId',l.place_id);
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_free_review_snapshot(uuid) FROM PUBLIC;

-- Existing evidence review reads the private native snapshot only for the
-- exact native project. Other identities continue through their old function.
DO $$
DECLARE sig regprocedure:='teyza_registration.real_review_snapshot(uuid)'::regprocedure;
 prior text:=pg_get_functiondef(sig); role_name name;
 anchor constant text:=$a$ IF NOT FOUND THEN RETURN NULL; END IF;
 g:=teyza_registration.real_evidence_context(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email);$a$;
 changed constant text:=$a$ IF NOT FOUND THEN RETURN NULL; END IF;
 IF o.auth_project='teyza-vps-native-v1' THEN
  RETURN teyza_agent_assist.native_free_review_snapshot(p_intake);
 END IF;
 g:=teyza_registration.real_evidence_context(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email);$a$;
BEGIN
 IF array_length(string_to_array(prior,anchor),1) IS DISTINCT FROM 2
 OR strpos(prior,'teyza_registration.real_contact_context')=0
 OR strpos(prior,'teyza_registration.real_business_attestations')=0
 OR strpos(prior,'native_free_review_snapshot')>0
 THEN RAISE EXCEPTION 'Unexpected real review snapshot'; END IF;
 SELECT pg_get_userbyid(proowner) INTO role_name FROM pg_proc WHERE oid=sig;
 EXECUTE format('GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_free_review_snapshot(uuid) TO %I',role_name);
 EXECUTE replace(prior,anchor,changed);
END $$;

-- Owner-only review draft. Do not disclose the original agent's identity,
-- exact private device GPS, proof IDs, evidence keys, phone, or passwords.
CREATE FUNCTION teyza_agent_assist.native_free_owner_review_context(p_session text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
DECLARE s jsonb; g jsonb; c teyza_agent_assist.cases%ROWTYPE;
 who uuid; r teyza_registration.real_review_requests%ROWTYPE;
BEGIN
 IF p_session IS NULL OR p_session!~'^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('status',400); END IF;
 s:=teyza_agent_assist.native_owner_session_find(p_session);
 IF s->>'kind' IS DISTINCT FROM 'owner' OR s->>'credentialVersion' IS NULL OR s->>'proofId' IS NOT NULL
 THEN RETURN jsonb_build_object('status',401); END IF;
 SELECT b.intake_id INTO who FROM teyza_agent_assist.owner_bindings b WHERE b.uid=s->>'uid' AND teyza_agent_assist.native_bound_intake(b.intake_id,b.uid);
 SELECT ca.* INTO c FROM teyza_agent_assist.cases ca JOIN teyza_agent_assist.owner_bindings b ON b.case_id=ca.id WHERE b.intake_id=who;
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO r FROM teyza_registration.real_review_requests WHERE intake_id=who;
 IF FOUND THEN
  IF NOT EXISTS(SELECT FROM teyza_agent_assist.native_free_owner_declarations WHERE intake_id=who) THEN RETURN jsonb_build_object('status',409); END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'state',r.state,'revision',r.revision));
 END IF;
 IF NOT teyza_agent_assist.native_free_review_candidate(who) THEN RETURN jsonb_build_object('status',403); END IF;
 g:=teyza_agent_assist.native_pilot_evidence_context(p_session);
 IF g IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'state','draft',
 'contextHash',g->>'contextHash','assets',g->'assets','details',jsonb_build_object(
 'name',c.details->>'name','categoryLabel',c.details->>'category','address',c.details->>'address',
 'area',c.details->>'area','city',c.details->>'city','province',c.details->>'province','legalType',c.details->>'legalType'),
 'termsVersion','agent-free-owner-review-v1','companySupported',false));
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_free_owner_review_context(text) FROM PUBLIC;

-- Session-derived identity, not owner ID, phone, agent identity or proof
-- supplied by the browser. Exact case fingerprint binds the owner consent
-- to the reviewed address and the current captured evidence.
CREATE FUNCTION teyza_agent_assist.native_free_owner_review_submit(
 p_session text,p_context text,p_category text,p_business_type text,p_whatsapp text,p_service_consent boolean,
 p_terms text,p_genuine boolean,p_publication boolean,p_authority boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
DECLARE s jsonb; g jsonb; who uuid; c teyza_agent_assist.cases%ROWTYPE;
 primary_id uuid; deadline timestamptz; now_at timestamptz; ids uuid[]; loc jsonb; snap jsonb;
 w teyza_registration.pilot_whatsapp_preferences%ROWTYPE;
BEGIN
 IF p_session IS NULL OR p_session!~'^[a-f0-9]{64}$' OR p_context IS NULL OR p_context!~'^[a-f0-9]{64}$'
 OR p_category IS NULL OR length(p_category)>20 OR p_business_type IS NULL OR length(p_business_type)>80
 OR p_whatsapp IS NULL OR p_whatsapp NOT IN ('same','none') OR p_service_consent IS NULL OR (p_whatsapp='none' AND p_service_consent)
 OR p_terms IS DISTINCT FROM 'agent-free-owner-review-v1' OR p_genuine IS DISTINCT FROM true OR p_publication IS DISTINCT FROM true OR p_authority IS DISTINCT FROM true
 THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 s:=teyza_agent_assist.native_owner_session_find(p_session);
 IF s->>'kind' IS DISTINCT FROM 'owner' OR s->>'credentialVersion' IS NULL OR s->>'proofId' IS NOT NULL
 THEN RETURN jsonb_build_object('status',401); END IF;
 g:=teyza_agent_assist.native_pilot_evidence_context(p_session);
 IF g IS NULL OR g->>'contextHash' IS DISTINCT FROM p_context OR jsonb_array_length(g->'assets') IS DISTINCT FROM 3
 THEN RETURN jsonb_build_object('status',409); END IF;
 who:=(g->>'intakeId')::uuid;
 IF NOT teyza_agent_assist.native_free_review_candidate(who) THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT ca.* INTO c FROM teyza_agent_assist.cases ca JOIN teyza_agent_assist.owner_bindings ob ON ob.case_id=ca.id WHERE ob.intake_id=who AND ob.uid=s->>'uid';
 -- Company path needs its company registration document in addition to
 -- owner ID; never mislabel an identity image as that company document.
 IF c.id IS NULL OR c.details->>'legalType' IS DISTINCT FROM 'individual'
 OR char_length(coalesce(c.details->>'name','')) NOT BETWEEN 2 AND 120
 OR char_length(coalesce(c.details->>'address','')) NOT BETWEEN 5 AND 240
 OR char_length(coalesce(c.details->>'area','')) NOT BETWEEN 2 AND 100
 OR char_length(coalesce(c.details->>'city','')) NOT BETWEEN 2 AND 100
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT id INTO primary_id FROM teyza_registration.pilot_phone_challenges WHERE intake_id=who AND state='verified'
 AND verification_provider='twilio' AND verification_purpose='primary' AND verified_at IS NOT NULL;
 IF primary_id IS NULL OR (SELECT count(*) FROM teyza_registration.pilot_phone_challenges WHERE intake_id=who AND state='verified' AND verification_purpose='primary')<>1
 THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT expires_at INTO deadline FROM teyza_registration.real_capture_permits WHERE intake_id=who AND expires_at>clock_timestamp();
 SELECT array_agg(asset_id ORDER BY slot) INTO ids FROM teyza_registration.real_evidence_assets WHERE intake_id=who AND context_hash=p_context;
 IF deadline IS NULL OR cardinality(ids) IS DISTINCT FROM 3 THEN RETURN jsonb_build_object('status',409); END IF;
 IF EXISTS(SELECT FROM teyza_registration.real_review_requests WHERE intake_id=who)
 OR EXISTS(SELECT FROM teyza_registration.real_business_attestations WHERE intake_id=who)
 OR EXISTS(SELECT FROM teyza_registration.pilot_whatsapp_preferences WHERE intake_id=who)
 OR EXISTS(SELECT FROM teyza_registration.real_location_requests WHERE intake_id=who)
 THEN RETURN jsonb_build_object('status',409); END IF;
 now_at:=clock_timestamp();
 -- The agent device coordinates are not asserted as the owner's GPS.
 -- The original capture remains private in the case and independently
 -- reviewable; the owner explicitly declares this saved address instead.
 loc:=jsonb_build_object('address',c.details->>'address','area',c.details->>'area','city',c.details->>'city','province',c.details->>'province',
 'latitude',NULL,'longitude',NULL,'accuracyM',NULL,'capturedAt',NULL,'locationSource','manual','directorySearchPending',true,
 'locationReviewRequired',true,'onSiteDeclared',false,'locationPublicationConsent',true,'ownerAuthorityDeclared',true,'duplicateReviewRequired',true);
 BEGIN
 INSERT INTO teyza_registration.pilot_whatsapp_preferences(intake_id,choice,primary_proof_id,secondary_proof_id,service_contact_consent,recorded_at)
 VALUES(who,p_whatsapp,primary_id,NULL,p_service_consent,now_at) RETURNING * INTO w;
 INSERT INTO teyza_registration.real_business_attestations(intake_id,business_name,category,business_type,province,legal_type,company_name,registration_number,
 recorded_at,attestation_id,contact_hash,notice_version,expires_at)
 VALUES(who,c.details->>'name',p_category,p_business_type,c.details->>'province','individual','','',now_at,gen_random_uuid(),
 encode(sha256(convert_to(to_jsonb(w)::text,'UTF8')),'hex'),'real-evidence-pilot-v1',least(deadline,now_at+interval '7 days'));
 INSERT INTO teyza_agent_assist.native_free_owner_declarations(intake_id,case_context,terms_version,confirmed_at,publication_consent,owner_authority)
 VALUES(who,p_context,p_terms,now_at,true,true);
 INSERT INTO teyza_registration.real_location_requests(intake_id,context_hash,evidence_ids,location_data,claim_kind,place_id,recorded_at)
 VALUES(who,p_context,ids,loc,'new',NULL,now_at);
 snap:=teyza_agent_assist.native_free_review_snapshot(who);
 IF snap IS NULL THEN RAISE EXCEPTION 'Incomplete native verification packet' USING ERRCODE='23514'; END IF;
 INSERT INTO teyza_registration.real_review_requests(intake_id,snapshot_hash,revision,state)
 VALUES(who,snap->>'hash',1,'pending_review');
 EXCEPTION WHEN check_violation OR not_null_violation OR unique_violation THEN RETURN jsonb_build_object('status',409);
 END;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'state','pending_review','revision',1,'businessApproved',false,'paymentEnabled',false));
END $$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_free_owner_review_submit(text,text,text,text,text,boolean,text,boolean,boolean,boolean) FROM PUBLIC;
-- No network, runtime or role enablement. Candidate for restricted preflight.
COMMIT;
