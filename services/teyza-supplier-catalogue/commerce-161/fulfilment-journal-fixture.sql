
-- Disposable PostgreSQL only. Synthetic payment rows; no gateway/supplier calls.
BEGIN;
UPDATE teyza_supplier_commerce.settings SET checkout_enabled=true,live_payments_enabled=true,fulfilment_enabled=true WHERE id=1;
SET LOCAL ROLE teyza_supplier_checkout_api;
DO $$
DECLARE q uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); h text:=repeat('a',64);
 items jsonb:=jsonb_build_array(jsonb_build_object('productId',repeat('b',64),'fingerprint',repeat('c',64),'variantId','fixture-vid','quantity',1,'maxSupplierLandedCents',1000,'supplierBalanceApproved',true,'warehouseStorageId','fixture-warehouse','logisticName','fixture carrier','supplierUnitUsdCents',100,'supplierPayableUsdCents',500));
 addr jsonb:='{"country":"ZA","postalCode":"4001","line1":"Fixture road"}'; r jsonb;
BEGIN
 PERFORM teyza_supplier_commerce.save_cart_quote(q,'fulfilment-fixture','4001',h,items,1500,200,300,2000,CURRENT_DATE+2,CURRENT_DATE+4,clock_timestamp()+interval '10 minutes');
 r:=teyza_supplier_commerce.claim_order_payment('fulfilment-fixture',q,req,h,addr,'fixture@example.invalid','live');
 r:=teyza_supplier_commerce.record_verified_payment(r->>'reference','live',2000,'ZAR','987654321');
 IF r->>'state'<>'paid' THEN RAISE EXCEPTION 'Synthetic paid ledger setup failed'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE teyza_supplier_fulfilment_api;
DO $$
DECLARE oid uuid; w jsonb; rec jsonb; v integer:=0; st text;
BEGIN
 SELECT id INTO oid FROM teyza_supplier_commerce.pending_fulfilment_work() id LIMIT 1;
 IF oid IS NULL THEN RAISE EXCEPTION 'Verified paid order unavailable'; END IF;
 w:=teyza_supplier_commerce.fulfilment_work(oid);
 rec:=jsonb_build_object('orderId',oid,'descriptorHash',repeat('f',64),'customerPaymentRef',w->>'customerPaymentRef','customerTransactionId',w->>'customerTransactionId','state','new','version',v);
 IF NOT teyza_supplier_commerce.fulfilment_journal_cas(oid,NULL,rec) THEN RAISE EXCEPTION 'CAS insert failed'; END IF;
 IF teyza_supplier_commerce.fulfilment_journal_cas(oid,NULL,rec) THEN RAISE EXCEPTION 'Duplicate insert accepted'; END IF;
 IF teyza_supplier_commerce.fulfilment_journal_cas(oid,0,rec||'{"state":"paying","version":1}') THEN RAISE EXCEPTION 'Invalid transition accepted'; END IF;
 FOREACH st IN ARRAY ARRAY['creating','create_ack','created','carting','cart_ack','carted','confirming','confirm_ack','confirmed','generating','payment_ready','paying'] LOOP
  rec:=rec||jsonb_build_object('state',st,'version',v+1);
  IF st='create_ack' THEN rec:=rec||'{"providerOrderId":"fixture-cj-order"}'; END IF;
  IF st='payment_ready' THEN rec:=rec||'{"parentId":"fixture-parent","payId":"fixture-pay"}'; END IF;
  IF NOT teyza_supplier_commerce.fulfilment_journal_cas(oid,v,rec) THEN RAISE EXCEPTION 'CAS transition failed: %',st; END IF;
  IF teyza_supplier_commerce.fulfilment_journal_cas(oid,v,rec) THEN RAISE EXCEPTION 'Stale CAS accepted'; END IF;
  v:=v+1;
 END LOOP;
END $$;
RESET ROLE;
UPDATE teyza_supplier_commerce.settings SET checkout_enabled=false,live_payments_enabled=false,fulfilment_enabled=false WHERE id=1;
SET LOCAL ROLE teyza_supplier_fulfilment_api;
DO $$
DECLARE oid uuid; rec jsonb; v integer;
BEGIN
 SELECT id INTO oid FROM teyza_supplier_commerce.pending_fulfilment_work() id LIMIT 1;
 rec:=teyza_supplier_commerce.fulfilment_journal_get(oid);v:=(rec->>'version')::int;
 IF rec->>'state'<>'paying' THEN RAISE EXCEPTION 'Fixture payment claim missing'; END IF;
 IF teyza_supplier_commerce.fulfilment_journal_cas(oid,v,rec||jsonb_build_object('state','balance_ack','version',v+1,'payId','tampered')) THEN RAISE EXCEPTION 'Provider identity changed'; END IF;
 rec:=rec||jsonb_build_object('state','balance_ack','version',v+1);
 IF NOT teyza_supplier_commerce.fulfilment_journal_cas(oid,v,rec) THEN RAISE EXCEPTION 'Reconciliation blocked by pause'; END IF;
 v:=v+1;rec:=rec||jsonb_build_object('state','supplier_paid','version',v+1);
 IF NOT teyza_supplier_commerce.fulfilment_journal_cas(oid,v,rec) THEN RAISE EXCEPTION 'Verified supplier reconciliation failed'; END IF;
 IF teyza_supplier_commerce.fulfilment_work(oid)->>'orderStatus'<>'supplier_paid' THEN RAISE EXCEPTION 'Supplier status not recorded'; END IF;
 IF has_table_privilege(current_user,'teyza_supplier_commerce.payments','SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Worker role unexpected payment privilege'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM teyza_supplier_commerce.fulfilment_jobs) OR EXISTS(SELECT 1 FROM teyza_supplier_commerce.orders WHERE shopper_uid='fulfilment-fixture') OR EXISTS(SELECT 1 FROM teyza_supplier_commerce.settings WHERE checkout_enabled OR live_payments_enabled OR fulfilment_enabled) THEN RAISE EXCEPTION 'Fixture rollback failed'; END IF;
END $$;
