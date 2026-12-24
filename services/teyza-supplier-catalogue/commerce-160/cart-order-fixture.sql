
-- Disposable database only: no changes survive rollback.
BEGIN;
UPDATE teyza_supplier_commerce.settings SET checkout_enabled=true,live_payments_enabled=false,fulfilment_enabled=false WHERE id=1;
SET LOCAL ROLE teyza_supplier_checkout_api;
DO $$
DECLARE
 q uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); h text:=repeat('a',64);
 items jsonb:=jsonb_build_array(jsonb_build_object('productId',repeat('b',64),'fingerprint',repeat('c',64),'variantId','fixture-vid','quantity',1,'maxSupplierLandedCents',1000,'supplierBalanceApproved',true,'warehouseStorageId','fixture-warehouse','logisticName','fixture carrier','supplierUnitUsdCents',100,'supplierPayableUsdCents',500));
 addr jsonb:='{"country":"ZA","postalCode":"4001","line1":"Fixture road"}'; r jsonb; ref text;
BEGIN
 IF teyza_supplier_commerce.save_cart_quote(q,'fixture-shopper','4001',h,items,1500,200,300,2000,CURRENT_DATE+2,CURRENT_DATE+4,clock_timestamp()+interval '10 minutes')<>q THEN RAISE EXCEPTION 'Cart quote not persisted'; END IF;
 BEGIN
  PERFORM teyza_supplier_commerce.claim_order_payment('other-shopper',q,req,h,addr,'fixture@example.invalid','test');
  RAISE EXCEPTION 'TEST FAILED owner isolation';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Supplier quote unavailable' THEN RAISE; END IF; END;
 BEGIN
  PERFORM teyza_supplier_commerce.claim_order_payment('fixture-shopper',q,req,h,addr,'fixture@example.invalid','live');
  RAISE EXCEPTION 'TEST FAILED live payment admitted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Supplier payment disabled' THEN RAISE; END IF; END;
 r:=teyza_supplier_commerce.claim_order_payment('fixture-shopper',q,req,h,addr,'fixture@example.invalid','test');
 IF r->>'claimed'<>'true' OR r->>'state'<>'initializing' OR (r->>'amount')::int<>2000 THEN RAISE EXCEPTION 'Claim failed'; END IF;
 ref:=r->>'reference';
 r:=teyza_supplier_commerce.claim_order_payment('fixture-shopper',q,req,h,addr,'fixture@example.invalid','test');
 IF r->>'claimed'<>'false' OR r->>'reference'<>ref THEN RAISE EXCEPTION 'Duplicate claim'; END IF;
 IF teyza_supplier_commerce.payment_state('other-shopper',ref,'test') IS NOT NULL THEN RAISE EXCEPTION 'Foreign payment exposed'; END IF;
 r:=teyza_supplier_commerce.record_checkout(ref,'test','https://checkout.paystack.com/fixture');
 IF r->>'state'<>'checkout_open' THEN RAISE EXCEPTION 'Checkout persist failed'; END IF;
 BEGIN
  PERFORM teyza_supplier_commerce.record_verified_payment(ref,'test',1,'ZAR','12345');
  RAISE EXCEPTION 'TEST FAILED wrong payment amount';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Verified payment mismatch' THEN RAISE; END IF; END;
 IF teyza_supplier_commerce.queue_payment_event('paystack:test:charge.success:12345',ref,'test','12345')<>'queued'
 OR teyza_supplier_commerce.complete_payment_event('paystack:test:charge.success:12345',ref,'test','12345') THEN RAISE EXCEPTION 'Webhook accepted as paid without provider verification'; END IF;
 r:=teyza_supplier_commerce.record_verified_payment(ref,'test',2000,'ZAR','12345');
 IF NOT teyza_supplier_commerce.complete_payment_event('paystack:test:charge.success:12345',ref,'test','12345')
 OR teyza_supplier_commerce.queue_payment_event('paystack:test:charge.success:12345',ref,'test','12345')<>'verified' THEN RAISE EXCEPTION 'Webhook deduplication failed'; END IF;
 IF r->>'state'<>'test_paid' OR r->>'orderStatus'<>'test_paid' THEN RAISE EXCEPTION 'Verified test payment failed'; END IF;
 r:=teyza_supplier_commerce.record_verified_payment(ref,'test',2000,'ZAR','12345');
 IF r->>'state'<>'test_paid' THEN RAISE EXCEPTION 'Duplicate verification was not idempotent'; END IF;
 BEGIN
  PERFORM teyza_supplier_commerce.record_verified_payment(ref,'test',2000,'ZAR','54321');
  RAISE EXCEPTION 'TEST FAILED transaction replaced';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'Transaction identity conflict' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM teyza_supplier_commerce.orders WHERE shopper_uid='fixture-shopper')<>1 OR EXISTS(SELECT 1 FROM teyza_supplier_commerce.fulfilment_jobs) THEN RAISE EXCEPTION 'Unsafe order/fulfilment state'; END IF;
 IF has_table_privilege('teyza_supplier_checkout_api','teyza_supplier_commerce.payments','SELECT,INSERT,UPDATE,DELETE') THEN RAISE EXCEPTION 'Unexpected ledger privilege'; END IF;
END $$;
ROLLBACK;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM teyza_supplier_commerce.settings WHERE checkout_enabled OR live_payments_enabled OR fulfilment_enabled)
 OR EXISTS(SELECT 1 FROM teyza_supplier_commerce.orders WHERE shopper_uid='fixture-shopper') THEN RAISE EXCEPTION 'Fixture rollback failed'; END IF;
END $$;
