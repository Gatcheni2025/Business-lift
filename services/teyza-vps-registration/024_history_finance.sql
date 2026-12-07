-- Private historical review registry, read-only Paystack reporting, durable payment guard.
-- Historical rows are NOT canonical owners, active businesses or entitlements.
CREATE ROLE teyza_finance_sync NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
-- Explicit CONNECT is required on the hardened production database.
GRANT CONNECT ON DATABASE teyza_staff TO teyza_finance_sync;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_finance_sync;
CREATE TABLE teyza_registration.legacy_review_registry(
 singleton boolean PRIMARY KEY CHECK(singleton),
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'),
 imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 coverage_accepted boolean NOT NULL DEFAULT false,
 source_freeze_accepted boolean NOT NULL DEFAULT false
);
CREATE TABLE teyza_registration.finance_provider_snapshot(
 singleton boolean PRIMARY KEY CHECK(singleton),
 data jsonb NOT NULL CHECK(jsonb_typeof(data)='object'),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON TABLE teyza_registration.legacy_review_registry,teyza_registration.finance_provider_snapshot FROM PUBLIC;
CREATE FUNCTION teyza_registration.finance_snapshot_store(p jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF p IS NULL OR jsonb_typeof(p) IS DISTINCT FROM 'object' OR p->>'schema' IS DISTINCT FROM '1'
 OR p->>'currency' IS DISTINCT FROM 'ZAR' OR jsonb_typeof(p->'subscriptions') IS DISTINCT FROM 'array'
 OR octet_length(p::text)>2000000 OR jsonb_array_length(p->'subscriptions')>5000
 OR jsonb_typeof(p->'receipts') IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 INSERT INTO teyza_registration.finance_provider_snapshot(singleton,data) VALUES(true,p)
 ON CONFLICT(singleton) DO UPDATE SET data=excluded.data,observed_at=clock_timestamp();
 RETURN true;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.finance_snapshot_store(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.finance_snapshot_store(jsonb) TO teyza_finance_sync;

CREATE FUNCTION teyza_registration.legacy_registration_verdict(p_uid text,p_provider text,p_subject text,p_email text,p_place text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE h teyza_registration.legacy_review_registry%ROWTYPE; f teyza_registration.finance_provider_snapshot%ROWTYPE;
 owner_match boolean:=false; other_match boolean:=false; ready boolean:=false;
BEGIN
 IF p_uid IS NULL OR p_uid !~ '^[A-Za-z0-9_.:-]{1,128}$' OR p_provider IS NULL OR p_provider NOT IN ('google.com','apple.com','facebook.com')
 OR p_subject IS NULL OR p_subject !~ '^[A-Za-z0-9_.:-]{1,128}$' OR p_email IS NULL OR length(p_email) NOT BETWEEN 3 AND 254
 THEN RETURN jsonb_build_object('complete',false,'hasRegistration',false,'identityConflict',true); END IF;
 SELECT * INTO h FROM teyza_registration.legacy_review_registry WHERE singleton;
 SELECT * INTO f FROM teyza_registration.finance_provider_snapshot WHERE singleton;
 owner_match:=coalesce((h.data->'ownerIds') ? p_uid,false);
 other_match:=coalesce((h.data->'emails') ? lower(btrim(p_email)),false)
 OR coalesce((h.data->'subjects') ? (p_provider||':'||p_subject),false)
 OR (p_place IS NOT NULL AND coalesce((h.data->'places') ? p_place,false))
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(f.data->'subscriptions','[]'::jsonb)) s WHERE lower(btrim(s->>'email'))=lower(btrim(p_email)));
 ready:=coalesce(h.coverage_accepted AND h.source_freeze_accepted AND f.observed_at>clock_timestamp()-interval '1 hour'
 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(h.data->'subscriptionCodes') c
 WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(f.data->'subscriptions') s WHERE s->>'code'=c.value)),false);
 RETURN jsonb_build_object('complete',ready,'hasRegistration',owner_match OR other_match,'identityConflict',NOT owner_match AND other_match);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.legacy_registration_verdict(text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.legacy_registration_verdict(text,text,text,text,text) TO teyza_registration_payment,teyza_real_review;
CREATE FUNCTION teyza_registration.assert_new_history(p_intake uuid,p_place text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE o teyza_registration.owner_intake%ROWTYPE; h jsonb;
BEGIN
 SELECT * INTO o FROM teyza_registration.owner_intake WHERE intake_id=p_intake;
 h:=teyza_registration.legacy_registration_verdict(o.auth_uid,o.provider_id,o.provider_subject,o.verified_email,p_place);
 IF h->>'complete' IS DISTINCT FROM 'true' OR h->>'hasRegistration' IS DISTINCT FROM 'false' OR h->>'identityConflict' IS DISTINCT FROM 'false'
 THEN RAISE EXCEPTION 'Historical registration review required' USING ERRCODE='check_violation'; END IF;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.assert_new_history(uuid,text) FROM PUBLIC;
CREATE FUNCTION teyza_registration.guard_live_card_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN IF NEW.environment='live' THEN PERFORM teyza_registration.assert_new_history(NEW.intake_id,NULL); END IF; RETURN NEW; END $fn$;
CREATE FUNCTION teyza_registration.guard_final_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
BEGIN
 IF NEW.state='approved' AND OLD.state IS DISTINCT FROM 'approved' THEN
  PERFORM teyza_registration.assert_new_history(NEW.intake_id,teyza_registration.real_review_snapshot(NEW.intake_id)->>'placeId');
 END IF;
 RETURN NEW;
END $fn$;
CREATE FUNCTION teyza_registration.guard_renewal_history()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid;
BEGIN
 SELECT f.intake_id INTO who FROM teyza_registration.public_final_submissions f WHERE f.registration_id=NEW.registration_id AND f.state='approved';
 PERFORM teyza_registration.assert_new_history(who,NULL);
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.guard_live_card_history(),teyza_registration.guard_final_history(),teyza_registration.guard_renewal_history() FROM PUBLIC;
CREATE TRIGGER guard_live_card_history BEFORE INSERT ON teyza_registration.public_card_verifications FOR EACH ROW EXECUTE FUNCTION teyza_registration.guard_live_card_history();
CREATE TRIGGER guard_final_history BEFORE UPDATE OF state ON teyza_registration.public_final_submissions FOR EACH ROW EXECUTE FUNCTION teyza_registration.guard_final_history();
CREATE TRIGGER guard_renewal_history BEFORE INSERT ON teyza_registration.public_listing_charges FOR EACH ROW EXECUTE FUNCTION teyza_registration.guard_renewal_history();

CREATE FUNCTION teyza_registration.finance_admin_view(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE h teyza_registration.legacy_review_registry%ROWTYPE; f teyza_registration.finance_provider_snapshot%ROWTYPE; rows jsonb; counts jsonb;
BEGIN
 IF teyza_registration.active_admin(p_token) IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO h FROM teyza_registration.legacy_review_registry WHERE singleton;
 SELECT * INTO f FROM teyza_registration.finance_provider_snapshot WHERE singleton;
 SELECT coalesce(jsonb_agg(jsonb_build_object('registrationId',b.registration_id,'name',a.record#>>'{business,name}','email',p.owner_email,
  'cancelled',b.cancelled_at IS NOT NULL,'nextDueAt',b.next_due_at,'paidUntil',e.ends_at,'active',coalesce(e.revoked_at IS NULL AND e.ends_at>clock_timestamp(),false))
 ORDER BY b.registration_id),'[]'::jsonb) INTO rows
 FROM teyza_registration.public_listing_billing b JOIN teyza_registration.applications a USING(registration_id)
 JOIN teyza_registration.public_card_verifications p ON p.payment_id=b.payment_id LEFT JOIN teyza_registration.public_listing_entitlements e USING(registration_id);
 SELECT jsonb_build_object('activeVouchers',count(*) FILTER(WHERE source='voucher' AND revoked_at IS NULL AND ends_at>clock_timestamp()),
 'activePaidListings',count(*) FILTER(WHERE source='card' AND revoked_at IS NULL AND ends_at>clock_timestamp())) INTO counts
 FROM teyza_registration.public_listing_entitlements;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('schema',1,'historyImportedAt',h.imported_at,
 'historyCoverageAccepted',coalesce(h.coverage_accepted,false),'sourceFreezeAccepted',coalesce(h.source_freeze_accepted,false),
 'historyTotals',h.data->'totals','accounts',coalesce(h.data->'accounts','[]'::jsonb),
 'providerObservedAt',f.observed_at,'providerFresh',coalesce(f.observed_at>clock_timestamp()-interval '1 hour',false),
 'provider',f.data,'vpsMemberships',rows,'vpsCounts',counts,
 'missingLegacySubscriptions',coalesce((SELECT count(*) FROM jsonb_array_elements_text(h.data->'subscriptionCodes') c WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(coalesce(f.data->'subscriptions','[]'::jsonb)) s WHERE s->>'code'=c.value)),0)));
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.finance_admin_view(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.finance_admin_view(bytea) TO teyza_real_review;
