BEGIN;
UPDATE teyza_supplier_commerce.settings SET checkout_enabled=true,live_payments_enabled=true,fulfilment_enabled=false,manual_fulfilment_enabled=true WHERE id=1;
SET LOCAL ROLE teyza_supplier_checkout_api;
DO $$
DECLARE q uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); p jsonb; v jsonb; repeat_v jsonb; h text:=repeat('a',64);
BEGIN
 PERFORM teyza_supplier_commerce.save_cart_quote(q,'manual-fixture','4001',h,jsonb_build_array(jsonb_build_object('productId',repeat('b',64),'fingerprint',repeat('c',64),'variantId','fixture','quantity',1,'maxSupplierLandedCents',20000,'warehouseStorageId','fixture-wh','logisticName','Fixture','supplierUnitUsdCents',500,'supplierPayableUsdCents',1000,'manualFulfilmentApproved',true,'supplierBalanceApproved',false)),20000,10000,10000,40000,CURRENT_DATE+3,CURRENT_DATE+15,clock_timestamp()+interval '10 minutes');
 p:=teyza_supplier_commerce.claim_order_payment('manual-fixture',q,req,h,'{"country":"ZA","postalCode":"4001"}'::jsonb,'fixture@example.invalid','live');
 IF p->>'claimed'<>'true' OR p->>'amount'<>'40000' THEN RAISE EXCEPTION 'Manual claim failed'; END IF;
 PERFORM teyza_supplier_commerce.record_checkout(p->>'reference','live','https://checkout.paystack.com/fixture');
 v:=teyza_supplier_commerce.record_verified_payment(p->>'reference','live',40000,'ZAR','12345678901');
 repeat_v:=teyza_supplier_commerce.record_verified_payment(p->>'reference','live',40000,'ZAR','12345678901');
 IF v->>'state'<>'paid' OR v->>'orderStatus'<>'manual_fulfilment_pending' OR repeat_v->>'orderId'<>v->>'orderId' THEN RAISE EXCEPTION 'Manual verified payment misrouted'; END IF;
 IF has_function_privilege(current_user,'teyza_supplier_commerce.manual_queue()','EXECUTE') THEN RAISE EXCEPTION 'Public checkout role can read order queue'; END IF;
END $$;
RESET ROLE;
DO $$BEGIN
 IF EXISTS(SELECT 1 FROM teyza_supplier_commerce.fulfilment_jobs j JOIN teyza_supplier_commerce.orders o ON o.order_id=j.order_id WHERE o.shopper_uid='manual-fixture') THEN RAISE EXCEPTION 'Automatic fulfillment job created'; END IF;
 IF EXISTS(SELECT 1 FROM teyza_supplier_commerce.pending_fulfilment_work() id WHERE id IN (SELECT order_id FROM teyza_supplier_commerce.orders WHERE shopper_uid='manual-fixture')) THEN RAISE EXCEPTION 'Manual order exposed to automatic worker'; END IF;
END$$;
SET LOCAL ROLE teyza_supplier_manual_admin;
DO $$DECLARE q jsonb; id uuid;BEGIN
 q:=teyza_supplier_commerce.manual_queue();id:=(q->0->>'orderId')::uuid;
 IF jsonb_array_length(q)<>1 OR q->0->>'state'<>'awaiting_supplier' THEN RAISE EXCEPTION 'Manual order not queued'; END IF;
 IF NOT teyza_supplier_commerce.manual_update(id,'supplier_ordered','CJ-FIXTURE') OR NOT teyza_supplier_commerce.manual_update(id,'shipped','TRACK-FIXTURE') OR NOT teyza_supplier_commerce.manual_update(id,'delivered','') THEN RAISE EXCEPTION 'Manual order update rejected'; END IF;
 IF teyza_supplier_commerce.manual_update(id,'supplier_ordered','DUPLICATE') THEN RAISE EXCEPTION 'Duplicate manual order accepted'; END IF;
END$$;
RESET ROLE;
ROLLBACK;
