-- Candidate only. Do not enable native registration from this migration.
-- Exact live source checks from 19 Dec 2026. Free listings use a dedicated
-- final mode; all existing social and paid paths retain their checks.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp;

-- Only an actual bound, password-enabled new native owner may enter the
-- evidence-review queue before final submission. The existing real snapshot,
-- location, document access and independent Admin requirements remain.
CREATE FUNCTION teyza_agent_assist.native_free_review_candidate(p_intake uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,teyza_registration,teyza_agent_assist,teyza,pg_temp AS $$
 SELECT EXISTS(SELECT FROM teyza_registration.owner_intake o
 JOIN teyza_agent_assist.owner_bindings b ON b.intake_id=o.intake_id AND b.uid=o.auth_uid
 JOIN teyza_agent_assist.cases c ON c.id=b.case_id
 JOIN teyza_agent_assist.owner_credentials k ON k.uid=b.uid AND k.phone_hash=b.phone_hash
 WHERE o.intake_id=p_intake AND o.auth_project='teyza-vps-native-v1'
 AND o.state='pending_identity_review' AND o.canonical_owner_id IS NULL
 AND teyza_agent_assist.native_bound_intake(o.intake_id,o.auth_uid)
 AND teyza_agent_assist.native_owner_enabled(o.auth_uid)
 AND c.details->>'ownerPermission'='true' AND NOT(c.details ? 'tier'))
 AND NOT EXISTS(SELECT FROM teyza_registration.memberships WHERE intake_id=p_intake)
 AND NOT EXISTS(SELECT FROM teyza_registration.membership_attempts WHERE intake_id=p_intake)
 AND NOT EXISTS(SELECT FROM teyza_registration.public_card_verifications WHERE intake_id=p_intake)
 AND NOT EXISTS(SELECT FROM teyza_registration.public_membership_intents WHERE intake_id=p_intake AND mode<>'agent_free')
$$;
REVOKE ALL ON FUNCTION teyza_agent_assist.native_free_review_candidate(uuid) FROM PUBLIC;
DO $$
DECLARE sig regprocedure:='teyza_registration.real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text)'::regprocedure;
 prior text:=pg_get_functiondef(sig); code text:=prior; role_name name;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=sig) IS DISTINCT FROM 'c55c92353eac2e9f9d826208f5a12022' THEN
  RAISE EXCEPTION 'Unexpected production function: real_review_admin';
 END IF;
 SELECT pg_get_userbyid(proowner) INTO role_name FROM pg_proc WHERE oid=sig;
 IF array_length(string_to_array(code,$anchor$OR NOT EXISTS(SELECT 1 FROM teyza_registration.public_contact_admissions a WHERE a.intake_id=q.intake_id)$anchor$),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected real_review_admin patch anchor'; END IF;
 code:=replace(code,$anchor$OR NOT EXISTS(SELECT 1 FROM teyza_registration.public_contact_admissions a WHERE a.intake_id=q.intake_id)$anchor$,$anchor$OR NOT EXISTS(SELECT 1 FROM teyza_registration.public_contact_admissions a WHERE a.intake_id=q.intake_id)
  OR teyza_agent_assist.native_free_review_candidate(q.intake_id)$anchor$);
 IF array_length(string_to_array(code,$anchor$IF EXISTS(SELECT 1 FROM teyza_registration.public_contact_admissions a WHERE a.intake_id=p_intake)
 AND NOT EXISTS$anchor$),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected real_review_admin patch anchor'; END IF;
 code:=replace(code,$anchor$IF EXISTS(SELECT 1 FROM teyza_registration.public_contact_admissions a WHERE a.intake_id=p_intake)
 AND NOT EXISTS$anchor$,$anchor$IF EXISTS(SELECT 1 FROM teyza_registration.public_contact_admissions a WHERE a.intake_id=p_intake)
 AND NOT teyza_agent_assist.native_free_review_candidate(p_intake)
 AND NOT EXISTS$anchor$);
 EXECUTE format('GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_free_review_candidate(uuid) TO %I',role_name);
 EXECUTE code;
 IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=sig) IS DISTINCT FROM role_name THEN RAISE EXCEPTION 'Function owner changed'; END IF;
END $$;

DO $$
DECLARE sig regprocedure:='teyza_registration.public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)'::regprocedure;
 prior text:=pg_get_functiondef(sig); code text:=prior; role_name name;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=sig) IS DISTINCT FROM 'a36d71769354764783d98d3552f04ac4' THEN
  RAISE EXCEPTION 'Unexpected production function: public_final_admin_review';
 END IF;
 SELECT pg_get_userbyid(proowner) INTO role_name FROM pg_proc WHERE oid=sig;
 IF array_length(string_to_array(code,$anchor$OR NOT teyza_registration.member_registration_ready(p_intake) THEN RETURN jsonb_build_object('status',409); END IF;$anchor$),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected public_final_admin_review patch anchor'; END IF;
 code:=replace(code,$anchor$OR NOT teyza_registration.member_registration_ready(p_intake) THEN RETURN jsonb_build_object('status',409); END IF;$anchor$,$anchor$OR (f.mode<>'agent_free' AND NOT teyza_registration.member_registration_ready(p_intake))
 OR (f.mode='agent_free' AND NOT teyza_agent_assist.native_free_review_candidate(p_intake))
 THEN RETURN jsonb_build_object('status',409); END IF;$anchor$);
 IF array_length(string_to_array(code,$anchor$IF (SELECT count(*) FROM jsonb_object_keys(p_checks))<>cardinality(names)$anchor$),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected public_final_admin_review patch anchor'; END IF;
 code:=replace(code,$anchor$IF (SELECT count(*) FROM jsonb_object_keys(p_checks))<>cardinality(names)$anchor$,$anchor$IF f.mode='agent_free' THEN
  names:=array_replace(names,'billing','freeListing');
  IF f.services IS DISTINCT FROM '["teyza:listing"]'::jsonb THEN RETURN jsonb_build_object('status',409); END IF;
 END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_checks))<>cardinality(names)$anchor$);
 IF array_length(string_to_array(code,$anchor$ELSIF m.terms_version<>'za-membership-59-v1' THEN$anchor$),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected public_final_admin_review patch anchor'; END IF;
 code:=replace(code,$anchor$ELSIF m.terms_version<>'za-membership-59-v1' THEN$anchor$,$anchor$ELSIF m.mode='agent_free' THEN
  IF NOT teyza_agent_assist.native_free_review_ready(p_intake,g) THEN RETURN jsonb_build_object('status',409); END IF;
 ELSIF m.terms_version<>'za-membership-59-v1' THEN$anchor$);
 IF array_length(string_to_array(code,$anchor$ELSIF m.terms_version='za-membership-59-v1' THEN
   record:=$anchor$),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected public_final_admin_review patch anchor'; END IF;
 code:=replace(code,$anchor$ELSIF m.terms_version='za-membership-59-v1' THEN
   record:=$anchor$,$anchor$ELSIF m.mode='agent_free' THEN
   record:=jsonb_set(record,'{plan}',(record->'plan')||jsonb_build_object(
    'listingMonthlyCents',0,'termsVersion',m.terms_version,'freeListingPermanent',true));
  ELSIF m.terms_version='za-membership-59-v1' THEN
   record:=$anchor$);
 IF array_length(string_to_array(code,$anchor$  INSERT INTO teyza_registration.outbox(event_key,registration_id,kind,payload) VALUES
   ('registration:'||reg||':2:listing'$anchor$),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected public_final_admin_review patch anchor'; END IF;
 code:=replace(code,$anchor$  INSERT INTO teyza_registration.outbox(event_key,registration_id,kind,payload) VALUES
   ('registration:'||reg||':2:listing'$anchor$,$anchor$  IF m.mode<>'agent_free' THEN
  INSERT INTO teyza_registration.outbox(event_key,registration_id,kind,payload) VALUES
   ('registration:'||reg||':2:listing'$anchor$);
 IF array_length(string_to_array(code,$anchor$  UPDATE teyza_registration.public_final_submissions SET state='approved',revision=revision+1,reviewer_id=staff,reason=btrim(p_reason),registration_id=reg WHERE intake_id=p_intake;$anchor$),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected public_final_admin_review patch anchor'; END IF;
 code:=replace(code,$anchor$  UPDATE teyza_registration.public_final_submissions SET state='approved',revision=revision+1,reviewer_id=staff,reason=btrim(p_reason),registration_id=reg WHERE intake_id=p_intake;$anchor$,$anchor$  END IF;
  UPDATE teyza_registration.public_final_submissions SET state='approved',revision=revision+1,reviewer_id=staff,reason=btrim(p_reason),registration_id=reg WHERE intake_id=p_intake;
  IF m.mode='agent_free' AND NOT teyza_agent_assist.native_issue_free_listing(p_intake) THEN
   RAISE EXCEPTION 'Native free listing issuance failed' USING ERRCODE='23514';
  END IF;$anchor$);
 EXECUTE format('GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_free_review_candidate(uuid) TO %I',role_name);
 EXECUTE format('GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_free_review_ready(uuid,jsonb) TO %I',role_name);
 EXECUTE format('GRANT EXECUTE ON FUNCTION teyza_agent_assist.native_issue_free_listing(uuid) TO %I',role_name);
 EXECUTE code;
 IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=sig) IS DISTINCT FROM role_name THEN RAISE EXCEPTION 'Function owner changed'; END IF;
END $$;

DO $$
DECLARE sig regprocedure:='teyza_registration.final_owner_projection(uuid)'::regprocedure;
 prior text:=pg_get_functiondef(sig); code text:=prior; role_name name;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=sig) IS DISTINCT FROM '3e0556eab9181ca5209f585acd4ac36a' THEN
  RAISE EXCEPTION 'Unexpected production function: final_owner_projection';
 END IF;
 SELECT pg_get_userbyid(proowner) INTO role_name FROM pg_proc WHERE oid=sig;
 IF array_length(string_to_array(code,$anchor$e.source='voucher' AND e.revoked_at$anchor$),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected final_owner_projection patch anchor'; END IF;
 code:=replace(code,$anchor$e.source='voucher' AND e.revoked_at$anchor$,$anchor$e.source IN ('voucher','agent_free') AND e.revoked_at$anchor$);
 IF array_length(string_to_array(code,$anchor$(SELECT max(e.ends_at) FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=a.registration_id$anchor$),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected final_owner_projection patch anchor'; END IF;
 code:=replace(code,$anchor$(SELECT max(e.ends_at) FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=a.registration_id$anchor$,$anchor$(SELECT CASE WHEN f.mode='agent_free' THEN NULL ELSE max(e.ends_at) END FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=a.registration_id$anchor$);
 IF array_length(string_to_array(code,$anchor$'membership',teyza_registration.member_summary(p_intake,true)$anchor$),1) IS DISTINCT FROM 2 THEN RAISE EXCEPTION 'Unexpected final_owner_projection patch anchor'; END IF;
 code:=replace(code,$anchor$'membership',teyza_registration.member_summary(p_intake,true)$anchor$,$anchor$'membership',CASE WHEN f.mode='agent_free' THEN NULL ELSE teyza_registration.member_summary(p_intake,true) END$anchor$);
 EXECUTE code;
 IF (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=sig) IS DISTINCT FROM role_name THEN RAISE EXCEPTION 'Function owner changed'; END IF;
END $$;

-- No runtime role granted access to new functions. This candidate does not
-- mount the approval UI, real owner evidence submission, or selling checkout.
COMMIT;
