-- Commercial admission for approved active businesses, independent of the
-- historical launch cutoff. Retain explicit revocation, owner binding, and
-- duplicate billing protections. No changes to payments or entitlements.
CREATE FUNCTION teyza_registration.commercial_selling_state_v1(p_reg text)
RETURNS text LANGUAGE plpgsql STABLE
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE o teyza_registration.owner_intake%ROWTYPE;
 sub teyza_registration.commerce_selling_subscriptions%ROWTYPE;
BEGIN
 IF p_reg IS NULL OR teyza_registration.commerce_listing_active(p_reg) IS DISTINCT FROM true
 THEN RETURN 'listing_inactive'; END IF;
 SELECT i.* INTO o FROM teyza_registration.public_final_submissions f
 JOIN teyza_registration.applications a USING(registration_id)
 JOIN teyza_registration.owner_intake i ON i.intake_id=f.intake_id AND i.canonical_owner_id=a.owner_id
 WHERE a.registration_id=p_reg AND a.status='approved' AND f.state='approved'
 AND i.auth_project='business-lift-3c19c' AND i.state='ready_to_register'
 AND i.verified_email IS NOT NULL AND i.auth_uid IS NOT NULL AND i.provider_id IS NOT NULL AND i.provider_subject IS NOT NULL;
 IF NOT FOUND THEN RETURN 'owner_binding_review'; END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.owner_intake i WHERE i.intake_id<>o.intake_id
  AND i.state='ready_to_register' AND (i.auth_uid=o.auth_uid
   OR lower(btrim(i.verified_email))=lower(btrim(o.verified_email))
   OR (i.provider_id=o.provider_id AND i.provider_subject=o.provider_subject)))
 THEN RETURN 'owner_binding_review'; END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance c WHERE c.registration_id=p_reg
  AND c.service='sell' AND c.environment='live' AND c.revoked_at IS NOT NULL)
 THEN RETURN 'selling_revoked'; END IF;
 SELECT * INTO sub FROM teyza_registration.commerce_selling_subscriptions
 WHERE environment='live' AND registration_id=p_reg;
 IF FOUND THEN
  IF sub.owner_uid IS DISTINCT FROM o.auth_uid OR sub.provider_id IS DISTINCT FROM o.provider_id
    OR sub.provider_subject IS DISTINCT FROM o.provider_subject OR sub.email IS DISTINCT FROM lower(btrim(o.verified_email))
    OR sub.plan_code IS DISTINCT FROM 'PLN_jh46mc7utp2v2kh'
  THEN RETURN 'owner_binding_review'; END IF;
  IF sub.state IN ('setup_required','creating','action_required','refund_review','payment_failed')
  THEN RETURN 'selling_payment_review'; END IF;
  IF EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance c WHERE c.registration_id=p_reg
      AND c.service='sell' AND c.environment='live' AND c.revoked_at IS NULL)
  THEN RETURN 'existing_selling'; END IF;
  RETURN 'selling_payment_review';
 END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.commerce_selling_subscriptions s
  WHERE s.environment='live' AND s.email=lower(btrim(o.verified_email)))
 THEN RETURN 'selling_linked_to_other_registration'; END IF;
 IF EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_payments p WHERE p.registration_id=p_reg
    AND p.service='sell' AND p.environment='live')
 THEN RETURN 'selling_payment_review'; END IF;
 -- Do not treat an earlier registration or a listing subscription as a
 -- duplicate selling subscription. The finance sync records exact plan code
 -- from Paystack. Unclassified or selling subscriptions are never guessed.
 IF teyza_registration.combined_history_ready() IS DISTINCT FROM true
 THEN RETURN 'history_refresh_required'; END IF;
 IF EXISTS(
  SELECT 1 FROM teyza_registration.finance_provider_snapshot f
  CROSS JOIN LATERAL jsonb_array_elements(f.data->'subscriptions') s
  WHERE f.singleton AND lower(btrim(s->>'email'))=lower(btrim(o.verified_email))
  AND coalesce(s->>'planCode','') NOT IN ('PLN_ud5m0sza4kmr31f','PLN_b5od8uoz1vf4u4m'))
 THEN RETURN 'historical_billing_review'; END IF;
 RETURN 'eligible';
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.commercial_selling_state_v1(text) FROM PUBLIC;

-- Private summary: only the authenticated independent Admin final-review
-- queue can invoke this. Do not expose UIDs, emails, provider codes, card data
-- or any payment credentials, and do not transfer historical entitlements.
CREATE FUNCTION teyza_registration.commercial_registration_review_v1(p_reg text)
RETURNS jsonb LANGUAGE plpgsql STABLE
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE o teyza_registration.owner_intake%ROWTYPE; h jsonb; s jsonb; state text;
BEGIN
 state:=teyza_registration.commercial_selling_state_v1(p_reg);
 SELECT i.* INTO o FROM teyza_registration.public_final_submissions f
 JOIN teyza_registration.applications a USING(registration_id)
 JOIN teyza_registration.owner_intake i ON i.intake_id=f.intake_id AND i.canonical_owner_id=a.owner_id
 WHERE a.registration_id=p_reg AND f.state='approved';
 IF NOT FOUND THEN RETURN jsonb_build_object('sellingState',state,'advertisingEligible',false,'listingActive',false,'historyCurrent',false,'businesses','[]'::jsonb,'subscriptions','[]'::jsonb); END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('name',x->>'name','approvalStatus',x->>'approvalStatus')),'[]'::jsonb) INTO h
 FROM (SELECT a AS x FROM teyza_registration.legacy_review_registry r
 CROSS JOIN LATERAL jsonb_array_elements(coalesce(r.data->'accounts','[]'::jsonb)) a
 WHERE r.singleton AND (a->>'uid'=o.auth_uid OR lower(btrim(a->>'email'))=lower(btrim(o.verified_email))) LIMIT 20) q;
 SELECT coalesce(jsonb_agg(jsonb_build_object('plan',x->>'plan','status',x->>'status',
 'kind',CASE x->>'planCode' WHEN 'PLN_ud5m0sza4kmr31f' THEN 'listing' WHEN 'PLN_jh46mc7utp2v2kh' THEN 'selling' WHEN 'PLN_b5od8uoz1vf4u4m' THEN 'advertising' ELSE 'unclassified' END,
 'amountCents',x->'amount','currency',x->>'currency','interval',x->>'interval','nextPaymentAt',x->>'nextPaymentAt')),'[]'::jsonb) INTO s
 FROM (SELECT a AS x FROM teyza_registration.finance_provider_snapshot f
 CROSS JOIN LATERAL jsonb_array_elements(coalesce(f.data->'subscriptions','[]'::jsonb)) a
 WHERE f.singleton AND lower(btrim(a->>'email'))=lower(btrim(o.verified_email)) LIMIT 20) q;
 RETURN jsonb_build_object('sellingState',state,'advertisingEligible',teyza_registration.commerce_approved_advertising(p_reg),
 'advertisingAddressReady',teyza_registration.advertising_address_ready(p_reg),
 'listingActive',teyza_registration.commerce_listing_active(p_reg),
 'historyCurrent',teyza_registration.combined_history_ready(),'businesses',h,'subscriptions',s);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.commercial_registration_review_v1(text) FROM PUBLIC;

-- The existing one-minute systemd timer calls this root-only transaction.
-- Existing clearance rows (including revocations) are never overwritten.
-- An empty previous admission remains an explicit emergency purchase pause.
CREATE FUNCTION teyza_registration.refresh_approved_commercial_v1(p_previous jsonb)
RETURNS jsonb LANGUAGE plpgsql
SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE policy jsonb; sell_new int; ad_new int;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'Root operator only' USING ERRCODE='42501'; END IF;
 IF p_previous IS NULL OR p_previous->>'schema' IS DISTINCT FROM '1'
 OR jsonb_typeof(p_previous->'sell') IS DISTINCT FROM 'array'
 OR jsonb_typeof(p_previous->'advertise') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid prior admission'; END IF;
 IF jsonb_array_length(p_previous->'sell')=0 AND jsonb_array_length(p_previous->'advertise')=0
 THEN RETURN jsonb_build_object('policy',p_previous,'paused',true,'sellingClearancesAdded',0,'advertisingClearancesAdded',0); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('teyza-commerce-history-execution-v1',0));
 LOCK TABLE teyza_registration.legacy_review_registry,teyza_registration.finance_provider_snapshot IN SHARE MODE;
 INSERT INTO teyza_registration.commerce_growth_clearance(registration_id,service,environment,reconciliation_reference)
 SELECT a.registration_id,'sell','live','approved-commercial-v2:'||to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYYMMDDHH24MISS')
 FROM teyza_registration.applications a WHERE a.status='approved'
 AND teyza_registration.commercial_selling_state_v1(a.registration_id)='eligible'
 ON CONFLICT(registration_id,service,environment) DO NOTHING;
 GET DIAGNOSTICS sell_new=ROW_COUNT;
 -- Paid advertising verification also reads clearance, so ensure that
 -- eligible approved businesses have a row even if their listing predates
 -- the commercial launch. No address is fabricated or consent changed.
 INSERT INTO teyza_registration.commerce_growth_clearance(registration_id,service,environment,reconciliation_reference)
 SELECT a.registration_id,'advertise','live','approved-commercial-v2:'||to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYYMMDDHH24MISS')
 FROM teyza_registration.applications a WHERE a.status='approved'
 AND teyza_registration.commerce_approved_advertising(a.registration_id)
 ON CONFLICT(registration_id,service,environment) DO NOTHING;
 GET DIAGNOSTICS ad_new=ROW_COUNT;
 WITH selling AS MATERIALIZED (
 SELECT a.registration_id,teyza_registration.commercial_selling_state_v1(a.registration_id) AS state
 FROM teyza_registration.applications a
 JOIN teyza_registration.commerce_growth_clearance c USING(registration_id)
 WHERE a.status='approved' AND c.service='sell' AND c.environment='live' AND c.revoked_at IS NULL
 )
 SELECT jsonb_build_object('schema',1,
 'sell',coalesce((SELECT jsonb_agg(registration_id ORDER BY registration_id) FROM selling
  WHERE state IN ('eligible','existing_selling') OR (state='history_refresh_required' AND (p_previous->'sell') ? registration_id)),'[]'::jsonb),
 'advertise',coalesce((SELECT jsonb_agg(a.registration_id ORDER BY a.registration_id)
 FROM teyza_registration.applications a WHERE a.status='approved' AND teyza_registration.commerce_approved_advertising(a.registration_id)),'[]'::jsonb))
 INTO policy;
 RETURN jsonb_build_object('policy',policy,'paused',false,'sellingClearancesAdded',sell_new,'advertisingClearancesAdded',ad_new);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.refresh_approved_commercial_v1(jsonb) FROM PUBLIC;
CREATE OR REPLACE FUNCTION teyza_registration.public_final_admin_queue(p_token bytea,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE staff uuid; items jsonb; total bigint;
BEGIN
 staff:=teyza_registration.active_admin(p_token);
 IF staff IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT count(*) INTO total FROM teyza_registration.public_final_submissions f WHERE teyza_registration.final_independent(f.intake_id,staff);
 SELECT coalesce(jsonb_agg(v.item ORDER BY v.submitted_at DESC,v.intake_id),'[]'::jsonb) INTO items FROM (
 SELECT f.intake_id,f.submitted_at,jsonb_build_object('id',f.intake_id,'revision',f.revision,'state',teyza_registration.final_owner_projection(f.intake_id)->>'state',
 'name',coalesce(app.record#>>'{business,name}',att.business_name),'province',coalesce(app.record#>>'{business,province}',att.province),
 'mode',f.mode,'submittedAt',f.submitted_at,
 'historyReview',CASE WHEN f.state='pending_review' OR EXISTS(SELECT 1 FROM teyza_registration.legacy_migration_approval_audit k WHERE k.intake_id=f.intake_id) THEN teyza_registration.legacy_migration_review_summary(f.intake_id) ELSE NULL END,
 'commercialReview',CASE WHEN f.state='approved' THEN teyza_registration.commercial_registration_review_v1(f.registration_id) ELSE NULL END,
 'evidenceState',coalesce((SELECT r.state FROM teyza_registration.real_review_requests r WHERE r.intake_id=f.intake_id),'unavailable'),
 'reason',CASE WHEN f.state IN ('needs_correction','rejected') THEN f.reason ELSE NULL END,
 'requestedTeyzaServices',CASE WHEN f.services IN ('["teyza:listing"]'::jsonb,
    '["teyza:listing","teyza:selling"]'::jsonb,
    '["teyza:listing","teyza:advertising"]'::jsonb,
    '["teyza:listing","teyza:selling","teyza:advertising"]'::jsonb) THEN f.services ELSE NULL END) item
 FROM teyza_registration.public_final_submissions f LEFT JOIN teyza_registration.real_business_attestations att ON att.intake_id=f.intake_id AND att.expires_at>clock_timestamp()
 LEFT JOIN teyza_registration.applications app ON app.registration_id=f.registration_id
 WHERE teyza_registration.final_independent(f.intake_id,staff) ORDER BY f.submitted_at DESC,f.intake_id LIMIT 50 OFFSET p_offset) v;
 RETURN jsonb_build_object('status',200,'result',jsonb_build_object('items',items,'total',total,'offset',p_offset));
END $fn$;
