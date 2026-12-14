-- Private proof of bank account, bound to the original intake request.
-- Apply only alongside the new upload/review services. No public URLs,
-- provider operations, new charges, or changes to already verified accounts.
BEGIN;
SET LOCAL lock_timeout='8s';
CREATE TABLE teyza_registration.seller_bank_proofs(
 request_id uuid PRIMARY KEY REFERENCES teyza_registration.seller_bank_intake(request_id) ON DELETE RESTRICT,
 sealed_proof bytea CHECK(octet_length(sealed_proof) BETWEEN 157 AND 245789),
 proof_fingerprint text NOT NULL CHECK(proof_fingerprint~'^[a-f0-9]{64}$'),
 viewed_by uuid REFERENCES teyza.accounts(id),
 viewed_at timestamptz,
 approved_by uuid REFERENCES teyza.accounts(id),
 approved_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((viewed_by IS NULL)=(viewed_at IS NULL)),
 CHECK((approved_by IS NULL)=(approved_at IS NULL)),
 CHECK(approved_by IS NULL OR approved_by=viewed_by)
);
REVOKE ALL ON TABLE teyza_registration.seller_bank_proofs FROM PUBLIC,teyza_commerce_api,teyza_commerce_payment,teyza_staff_app,teyza_seller_bank_api,teyza_seller_bank_reviewer,teyza_approved_listing_reader;
CREATE FUNCTION teyza_registration.seller_bank_submit_with_proof(p_uid text,p_provider text,p_subject text,p_email text,p_reg text,p_request uuid,p_bank text,p_last4 text,p_sealed bytea,p_hash text,p_policy uuid,p_proof bytea,p_proof_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE r jsonb; prior text;
BEGIN
 IF p_proof IS NULL OR octet_length(p_proof) NOT BETWEEN 157 AND 245789
 OR coalesce(p_proof_hash,'')!~'^[a-f0-9]{64}$' THEN RETURN jsonb_build_object('status',400); END IF;
 r:=teyza_registration.seller_bank_submit_v2(p_uid,p_provider,p_subject,p_email,p_reg,p_request,p_bank,p_last4,p_sealed,p_hash,p_policy);
 IF r->>'status' IS DISTINCT FROM '200' THEN RETURN r; END IF;
 IF r#>>'{result,bankStatus}' IS DISTINCT FROM 'pending_review' THEN RETURN r; END IF;
 SELECT proof_fingerprint INTO prior FROM teyza_registration.seller_bank_proofs WHERE request_id=p_request FOR UPDATE;
 IF FOUND THEN
  IF prior<>p_proof_hash THEN RAISE EXCEPTION 'Bank proof differs from original request' USING ERRCODE='23514'; END IF;
 ELSE
  INSERT INTO teyza_registration.seller_bank_proofs(request_id,sealed_proof,proof_fingerprint) VALUES(p_request,p_proof,p_proof_hash);
 END IF;
 RETURN jsonb_set(r,'{result,proofSubmitted}','true'::jsonb);
END $fn$;
-- Read is limited to the independently authenticated reviewer. The ciphertext
-- is only returned to the isolated review process, not the staff gateway.
CREATE FUNCTION teyza_registration.seller_bank_proof_read(p_token bytea,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE who uuid; b teyza_registration.seller_bank_intake%ROWTYPE; p teyza_registration.seller_bank_proofs%ROWTYPE;
BEGIN
 who:=teyza_registration.seller_bank_review_actor(p_token,p_request);
 SELECT * INTO b FROM teyza_registration.seller_bank_intake WHERE request_id=p_request FOR UPDATE;
 IF b.state IS DISTINCT FROM 'pending_review' OR b.expires_at<=clock_timestamp() THEN RETURN jsonb_build_object('status',409); END IF;
 SELECT * INTO p FROM teyza_registration.seller_bank_proofs WHERE request_id=p_request FOR UPDATE;
 IF NOT FOUND OR p.sealed_proof IS NULL THEN RETURN jsonb_build_object('status',404); END IF;
 IF p.approved_by IS NULL THEN
  UPDATE teyza_registration.seller_bank_proofs SET viewed_by=who,viewed_at=clock_timestamp() WHERE request_id=p_request;
 END IF;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',b.registration_id,'requestId',b.request_id,
 'sealedProof',encode(p.sealed_proof,'base64'),'proofFingerprint',p.proof_fingerprint,'approved',p.approved_at IS NOT NULL));
END $fn$;
CREATE FUNCTION teyza_registration.seller_bank_proof_approve(p_token bytea,p_request uuid,p_hash text,p_confirm boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
DECLARE who uuid; b teyza_registration.seller_bank_intake%ROWTYPE;
BEGIN
 who:=teyza_registration.seller_bank_review_actor(p_token,p_request);
 IF p_confirm IS DISTINCT FROM true OR coalesce(p_hash,'')!~'^[a-f0-9]{64}$' THEN RETURN false; END IF;
 SELECT * INTO b FROM teyza_registration.seller_bank_intake WHERE request_id=p_request FOR UPDATE;
 IF b.state IS DISTINCT FROM 'pending_review' OR b.expires_at<=clock_timestamp() THEN RETURN false; END IF;
 UPDATE teyza_registration.seller_bank_proofs SET approved_by=who,approved_at=clock_timestamp()
 WHERE request_id=p_request AND sealed_proof IS NOT NULL AND proof_fingerprint=p_hash
 AND approved_at IS NULL AND viewed_by=who AND viewed_at>=clock_timestamp()-interval '10 minutes';
 IF FOUND THEN RETURN true; END IF;
 RETURN EXISTS(SELECT 1 FROM teyza_registration.seller_bank_proofs WHERE request_id=p_request AND proof_fingerprint=p_hash AND approved_by=who AND approved_at IS NOT NULL);
END $fn$;
-- The existing independent review procedure is kept intact. Even old clients
-- cannot authorize a new validation claim without reviewed proof.
CREATE FUNCTION teyza_registration.seller_bank_proof_claim_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 IF NEW.state='validation_claimed' AND NOT EXISTS(SELECT 1 FROM teyza_registration.seller_bank_proofs
 WHERE request_id=NEW.request_id AND approved_by IS NOT NULL AND approved_at IS NOT NULL AND sealed_proof IS NOT NULL)
 THEN RAISE EXCEPTION 'Independent bank proof review required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER seller_bank_proof_claim_guard BEFORE INSERT ON teyza_registration.seller_settlement_attempts
 FOR EACH ROW EXECUTE FUNCTION teyza_registration.seller_bank_proof_claim_guard();
-- Remove the encrypted document when the application is resolved or expires.
-- Keep the fingerprint and review metadata as the non-document audit record.
CREATE FUNCTION teyza_registration.seller_bank_proof_purge_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog,teyza_registration,pg_temp AS $fn$
BEGIN
 IF NEW.state IN ('verified','rejected','expired') AND OLD.state IS DISTINCT FROM NEW.state THEN
  UPDATE teyza_registration.seller_bank_proofs SET sealed_proof=NULL WHERE request_id=NEW.request_id;
 END IF;
 RETURN NEW;
END $fn$;
CREATE TRIGGER seller_bank_proof_purge_guard AFTER UPDATE ON teyza_registration.seller_bank_intake
 FOR EACH ROW EXECUTE FUNCTION teyza_registration.seller_bank_proof_purge_guard();
REVOKE ALL ON FUNCTION teyza_registration.seller_bank_submit_with_proof(text,text,text,text,text,uuid,text,text,bytea,text,uuid,bytea,text),
 teyza_registration.seller_bank_proof_read(bytea,uuid),teyza_registration.seller_bank_proof_approve(bytea,uuid,text,boolean),
 teyza_registration.seller_bank_proof_claim_guard(),teyza_registration.seller_bank_proof_purge_guard() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.seller_bank_submit_with_proof(text,text,text,text,text,uuid,text,text,bytea,text,uuid,bytea,text) TO teyza_seller_bank_api;
GRANT EXECUTE ON FUNCTION teyza_registration.seller_bank_proof_read(bytea,uuid),teyza_registration.seller_bank_proof_approve(bytea,uuid,text,boolean) TO teyza_seller_bank_reviewer;
REVOKE EXECUTE ON FUNCTION teyza_registration.seller_bank_submit_v2(text,text,text,text,text,uuid,text,text,bytea,text,uuid) FROM teyza_seller_bank_api;
COMMIT;
