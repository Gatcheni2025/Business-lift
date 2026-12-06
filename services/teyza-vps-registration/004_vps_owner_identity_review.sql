-- Identity review is distinct from business approval. This candidate does
-- not expose HTTP routes or grant either service role new permissions.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR
    to_regclass('teyza_registration.owner_intake') IS NULL OR
    to_regprocedure('teyza_registration.active_admin(bytea)') IS NULL
 THEN RAISE EXCEPTION 'Expected VPS identity intake and Admin session authority required';
 END IF;
END $guard$;

ALTER TABLE teyza_registration.owner_intake
 DROP CONSTRAINT owner_intake_state_check,
 ADD COLUMN canonical_owner_id uuid REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 ADD COLUMN reviewed_at timestamptz,
 ADD CONSTRAINT owner_intake_state_check CHECK (
  (state='pending_identity_review' AND canonical_owner_id IS NULL AND reviewed_at IS NULL)
  OR (state='ready_to_register' AND canonical_owner_id IS NOT NULL AND reviewed_at IS NOT NULL)
 );
CREATE TABLE teyza_registration.owner_identity_review_audit (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 reviewer_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 canonical_owner_id uuid NOT NULL REFERENCES teyza.accounts(id) ON DELETE RESTRICT,
 decision text NOT NULL CHECK(decision='release_new_identity'),
 review_note text NOT NULL CHECK(length(btrim(review_note)) BETWEEN 8 AND 500),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE teyza_registration.owner_identity_review_audit FROM PUBLIC;

-- Service-only entry point, called with values from the verified original
-- social token, NEVER from a browser identity assertion. No email merge.
CREATE FUNCTION teyza_registration.record_owner_intake(
 p_intake uuid,p_uid text,p_provider text,p_subject text,p_email text,p_intent text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp
AS $fn$
DECLARE existing_owner uuid; linked_ok boolean; r teyza_registration.owner_intake%ROWTYPE;
BEGIN
 IF p_intake IS NULL OR p_uid IS NULL OR p_uid !~ '^[A-Za-z0-9_.:-]{1,128}$'
 OR p_subject IS NULL OR p_subject !~ '^[A-Za-z0-9_.:-]{1,128}$'
 OR p_provider IS NULL OR p_provider NOT IN ('google.com','apple.com','facebook.com')
 OR p_email IS NULL OR length(p_email) NOT BETWEEN 3 AND 254 OR p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 OR p_intent IS NULL OR p_intent NOT IN ('new_business','existing_business','unsure')
 THEN RETURN jsonb_build_object('status',400,'error','Invalid identity intake'); END IF;
 SELECT l.account_id,(a.status='active' AND a.email_verified AND lower(btrim(a.email))=lower(btrim(p_email))
   AND NOT EXISTS(SELECT 1 FROM teyza.staff_credentials sc WHERE sc.account_id=a.id)
   AND NOT EXISTS(SELECT 1 FROM teyza.staff_assignments sa WHERE sa.account_id=a.id))
 INTO existing_owner,linked_ok
 FROM teyza.identity_links l JOIN teyza.accounts a ON a.id=l.account_id
 WHERE l.issuer='firebase:business-lift-3c19c:'||p_provider AND l.subject=p_subject;
 IF existing_owner IS NOT NULL THEN
   IF linked_ok IS NOT TRUE THEN RETURN jsonb_build_object('status',409,'error','Identity review required'); END IF;
   RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'status','linked_identity',
      'registrationCreated',false,'merchantAccess',false,'requiresIndependentReview',true));
 END IF;
 INSERT INTO teyza_registration.owner_intake(intake_id,auth_project,auth_uid,provider_id,provider_subject,verified_email,declared_intent)
 VALUES(p_intake,'business-lift-3c19c',p_uid,p_provider,p_subject,p_email,p_intent)
 ON CONFLICT DO NOTHING;
 SELECT * INTO r FROM teyza_registration.owner_intake
 WHERE auth_project='business-lift-3c19c' AND auth_uid=p_uid FOR UPDATE;
 IF NOT FOUND OR r.provider_id<>p_provider OR r.provider_subject<>p_subject
 OR lower(btrim(r.verified_email))<>lower(btrim(p_email)) OR r.declared_intent<>p_intent
 OR r.state<>'pending_identity_review'
 THEN RETURN jsonb_build_object('status',409,'error','Identity review required'); END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'status','pending_identity_review',
    'registrationCreated',false,'merchantAccess',false,'requiresIndependentReview',true));
END $fn$;

-- The existing permanent five-minute Admin authority is the only gate.
-- The page includes a minimal verified email for authorised staff contact;
-- no Firebase UID, provider subject, credentials or payment evidence.
CREATE FUNCTION teyza_registration.admin_owner_intake_queue(p_token bytea,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp
AS $fn$
DECLARE who uuid; items jsonb; total bigint;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403,'error','Active Administrator session required'); END IF;
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000
 THEN RETURN jsonb_build_object('status',400,'error','Invalid page'); END IF;
 SELECT count(*) INTO total FROM teyza_registration.owner_intake WHERE state='pending_identity_review';
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at,q.intake_id),'[]'::jsonb) INTO items
 FROM (SELECT intake_id,provider_id,verified_email,declared_intent,created_at,
   EXISTS(SELECT 1 FROM teyza.accounts a WHERE lower(btrim(a.email))=lower(btrim(i.verified_email))) AS existing_email_collision
   FROM teyza_registration.owner_intake i WHERE state='pending_identity_review'
   ORDER BY created_at,intake_id LIMIT 50 OFFSET p_offset) q;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('items',items,'total',total,'offset',p_offset,
 'scope','vps_provisional_identities_only'));
END $fn$;

-- Release an independently reviewed NEW identity only, not an existing
-- business claim, payment, entitlement, staff account or approved listing.
-- Existing/uncertain owner identities and email collisions stay pending for
-- assisted recovery. The caller may not choose the account ID or link target.
CREATE FUNCTION teyza_registration.admin_release_new_owner(
 p_token bytea,p_intake uuid,p_review_note text,p_identity_reviewed boolean,p_no_existing_owner_evidence boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp
AS $fn$
DECLARE who uuid; r teyza_registration.owner_intake%ROWTYPE; owner uuid;
BEGIN
 who:=teyza_registration.active_admin(p_token);
 IF who IS NULL THEN RETURN jsonb_build_object('status',403,'error','Active Administrator session required'); END IF;
 IF p_intake IS NULL OR p_identity_reviewed IS NOT TRUE OR p_no_existing_owner_evidence IS NOT TRUE
 OR p_review_note IS NULL OR length(btrim(p_review_note)) NOT BETWEEN 8 AND 500
 THEN RETURN jsonb_build_object('status',400,'error','Independent review and a reason are required'); END IF;
 SELECT * INTO r FROM teyza_registration.owner_intake WHERE intake_id=p_intake FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404,'error','Identity intake not found'); END IF;
 IF r.state<>'pending_identity_review' OR r.declared_intent<>'new_business'
 THEN RETURN jsonb_build_object('status',409,'error','Existing or already reviewed identity requires assisted review'); END IF;
 -- Serialize new-account decisions for matching normalized email and
 -- provider identity. Never use email as ownership proof or merge accounts.
 -- Brief lock also serializes against legacy staff-account inserts.
 LOCK TABLE teyza.accounts IN SHARE ROW EXCLUSIVE MODE;
 IF EXISTS(SELECT 1 FROM teyza.accounts a WHERE lower(btrim(a.email))=lower(btrim(r.verified_email)))
 OR EXISTS(SELECT 1 FROM teyza.identity_links l WHERE l.issuer='firebase:'||r.auth_project||':'||r.provider_id AND l.subject=r.provider_subject)
 THEN RETURN jsonb_build_object('status',409,'error','Existing identity requires assisted review'); END IF;
 owner:=gen_random_uuid();
 INSERT INTO teyza.accounts(id,email,email_verified,display_name,status)
 VALUES(owner,r.verified_email,true,'Business owner','active');
 INSERT INTO teyza.identity_links(issuer,subject,account_id)
 VALUES('firebase:'||r.auth_project||':'||r.provider_id,r.provider_subject,owner);
 UPDATE teyza_registration.owner_intake SET state='ready_to_register',canonical_owner_id=owner,reviewed_at=clock_timestamp()
 WHERE intake_id=p_intake;
 INSERT INTO teyza_registration.owner_identity_review_audit(intake_id,reviewer_id,canonical_owner_id,decision,review_note)
 VALUES(p_intake,who,owner,'release_new_identity',btrim(p_review_note));
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('status','ready_to_register','registrationCreated',false,
    'merchantAccess',false,'businessApproved',false,'historicalAbsenceVerified',false));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.record_owner_intake(uuid,text,text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.admin_owner_intake_queue(bytea,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean) FROM PUBLIC;
-- Intentional: production service grants and HTTP route wiring are separate.
