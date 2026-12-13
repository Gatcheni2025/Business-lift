-- All rows are synthetic and confined to the disposable CI database.
BEGIN;
INSERT INTO teyza.accounts VALUES('aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa'),('bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb');
INSERT INTO teyza_registration.applications VALUES('cccccccc-cccc-4ccc-cccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa','approved',
 '{"business":{"locationPublicationConsent":true,"category":"retail","name":"Synthetic seller"}}');
INSERT INTO teyza_registration.commerce_products(product_id,registration_id,name,category,price_cents,stock,published)
 VALUES('dddddddd-dddd-4ddd-dddd-dddddddddddd','cccccccc-cccc-4ccc-cccc-cccccccccccc','Fixture item','General',25000,5,true);
INSERT INTO teyza_registration.seller_settlement_reviews(registration_id,owner_id,provider_subaccount,provider_id,provider_fingerprint,bank_fingerprint,bank_last4,commission_bps,provider_verified_at,consent_reference,reviewer_id)
 VALUES('cccccccc-cccc-4ccc-cccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa','ACCT_fixture',123,repeat('a',64),repeat('b',64),'0000',0,clock_timestamp(),'eeeeeeee-eeee-4eee-eeee-eeeeeeeeeeee','bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb');
INSERT INTO teyza_registration.shopper_card_terms(registration_id,consent_reference,commission_bps,fee_bearer)
 VALUES('cccccccc-cccc-4ccc-cccc-cccccccccccc','eeeeeeee-eeee-4eee-eeee-eeeeeeeeeeee',0,'subaccount');
DO $test$
DECLARE q uuid:='11111111-1111-4111-8111-111111111111';o uuid:='22222222-2222-4222-8222-222222222222';
 reg text:='cccccccc-cccc-4ccc-cccc-cccccccccccc';x jsonb;bad boolean;
 packing jsonb:='{"collection_address":{"country":"ZA","street_address":"1 Fixture Rd"},"delivery_address":{"country":"ZA","street_address":"2 Fixture Rd","local_area":"Fixture","city":"Sandton","zone":"Gauteng","code":"2196"},"parcels":[{"submitted_weight_kg":2}]}';
 items jsonb:='[{"id":"dddddddd-dddd-4ddd-dddd-dddddddddddd","quantity":1}]';
BEGIN
 x:=teyza_registration.courier_quote_store_tcg(q,reg,'shopper-fixture',items,packing,'ECO',14113,clock_timestamp());
 IF x->>'status'<>'200' OR (x#>>'{result,totalCents}')::int<>39113 THEN RAISE EXCEPTION 'Exact quote failed %',x; END IF;
 x:=teyza_registration.courier_order_accept('shopper-fixture',q,'request1',o,'0310000000');
 IF x->>'status'<>'409' THEN RAISE EXCEPTION 'Closed release accepted order'; END IF;
 INSERT INTO teyza_registration.courier_release(singleton,enabled,accepted_at) VALUES(true,true,clock_timestamp());
 x:=teyza_registration.courier_order_accept('shopper-fixture',q,'request1',o,'0310000000');
 IF x->>'status'<>'409' THEN RAISE EXCEPTION 'Missing packing confirmation accepted'; END IF;
 INSERT INTO teyza_registration.courier_packing_confirmation(quote_id,owner_id,fulfilment_fingerprint)
 SELECT quote_id,'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',fulfilment_fingerprint FROM teyza_registration.courier_quotes WHERE quote_id=q;
 x:=teyza_registration.courier_order_accept('different-shopper',q,'request1',o,'0310000000');
 IF x->>'status'<>'409' THEN RAISE EXCEPTION 'Wrong customer accepted quote'; END IF;
 x:=teyza_registration.courier_order_accept('shopper-fixture',q,'request1',o,'0310000000');
 IF x->>'status'<>'200' OR x#>>'{result,mode}'<>'courier' OR (x#>>'{result,totalCents}')::int<>39113
 THEN RAISE EXCEPTION 'National order acceptance failed %',x; END IF;
 x:=teyza_registration.courier_order_accept('shopper-fixture',q,'request1',o,'0310000000');
 IF x->>'status'<>'200' OR (SELECT stock FROM teyza_registration.commerce_products WHERE registration_id=reg)<>4
 THEN RAISE EXCEPTION 'Duplicate request changed stock'; END IF;
 x:=teyza_registration.courier_order_accept('shopper-fixture',q,'other-request',o,'0310000000');
 IF x->>'status'<>'409' THEN RAISE EXCEPTION 'Quote reused'; END IF;
 bad:=false;
 BEGIN
  INSERT INTO teyza_registration.shopper_order_payments(order_id,reference,environment,shopper_email,amount_cents,subaccount,subaccount_id,settlement_fingerprint,platform_cents,fee_bearer)
  VALUES(o,'TZO-'||repeat('c',32),'live','fixture@example.invalid',39113,'ACCT_fixture',123,repeat('a',64),0,'subaccount');
 EXCEPTION WHEN check_violation THEN bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'Local-style payment bypassed courier allocation'; END IF;
 x:=teyza_registration.courier_card_claim('shopper-fixture','fixture@example.invalid',o,'TZO-'||repeat('d',32));
 IF x->>'status'<>'200' OR (x#>>'{result,platformCents}')::int<>14113 OR (x#>>'{result,amountCents}')::int<>39113 OR x#>>'{result,initializationClaimed}'<>'true'
 THEN RAISE EXCEPTION 'Exact courier payment claim failed %',x; END IF;
 x:=teyza_registration.courier_card_claim('shopper-fixture','fixture@example.invalid',o,'TZO-'||repeat('e',32));
 IF x#>>'{result,reference}'<>'TZO-'||repeat('d',32) OR x#>>'{result,initializationClaimed}'<>'false'
 THEN RAISE EXCEPTION 'Payment idempotency failed %',x; END IF;
 bad:=false;
 BEGIN
 INSERT INTO teyza_registration.courier_shipments(order_id,quote_id,booking_reference) VALUES(o,q,'TZS-'||repeat('f',32));
 EXCEPTION WHEN check_violation THEN bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'Unpaid order entered booking'; END IF;
 UPDATE teyza_registration.shopper_order_payments SET state='paid',provider_transaction_id='1234',paid_at=clock_timestamp() WHERE order_id=o;
 INSERT INTO teyza_registration.courier_shipments(order_id,quote_id,booking_reference) VALUES(o,q,'TZS-'||repeat('f',32));
 bad:=false;
 BEGIN
  UPDATE teyza_registration.commerce_orders SET status='completed',reserved=false WHERE order_id=o;
 EXCEPTION WHEN check_violation THEN bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'Order completed without carrier delivery'; END IF;
 RAISE NOTICE 'PASS: quote owner, gate, packing confirmation, exact price, stock, payment claim, unpaid booking and carrier completion controls';
END $test$;
ROLLBACK;
