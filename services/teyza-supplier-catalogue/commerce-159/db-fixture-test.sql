
BEGIN;

SET LOCAL ROLE teyza_supplier_checkout_api;

DO $$
BEGIN
 BEGIN
  PERFORM teyza_supplier_commerce.save_quote(
   gen_random_uuid(),'test-shopper','4001',
   '[{"productId":"TEST","quantity":1}]'::jsonb,
   26924,31284,9711,67919,
   CURRENT_DATE+8,CURRENT_DATE+16,
   now()+interval '10 minutes'
  );
  RAISE EXCEPTION 'TEST FAILED: disabled checkout accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM <> 'Supplier checkout disabled' THEN
   RAISE;
  END IF;
  RAISE NOTICE 'PASS: disabled checkout rejected';
 END;
END
$$;

RESET ROLE;

UPDATE teyza_supplier_commerce.settings
SET checkout_enabled=true
WHERE id=1;

SET LOCAL ROLE teyza_supplier_checkout_api;

SELECT teyza_supplier_commerce.save_quote(
 gen_random_uuid(),'test-shopper','4001',
 '[{"productId":"TEST","quantity":1}]'::jsonb,
 26924,31284,9711,67919,
 CURRENT_DATE+8,CURRENT_DATE+16,
 now()+interval '10 minutes'
) AS test_quote_id;

DO $$
BEGIN
 BEGIN
  PERFORM teyza_supplier_commerce.save_quote(
   gen_random_uuid(),'test-shopper','4001',
   '[{"productId":"TEST","quantity":1}]'::jsonb,
   26924,31284,9711,67919,
   CURRENT_DATE+8,CURRENT_DATE+16,
   now()-interval '1 minute'
  );
  RAISE EXCEPTION 'TEST FAILED: expired quote accepted';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM <> 'Invalid supplier quotation' THEN
   RAISE;
  END IF;
  RAISE NOTICE 'PASS: expired quotation rejected';
 END;
END
$$;

RESET ROLE;

ROLLBACK;

SELECT * FROM teyza_supplier_commerce.settings;

SELECT count(*) AS remaining_test_quotes
FROM teyza_supplier_commerce.quotes
WHERE shopper_uid='test-shopper';


DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM teyza_supplier_commerce.settings WHERE checkout_enabled OR live_payments_enabled OR fulfilment_enabled)
 OR EXISTS(SELECT 1 FROM teyza_supplier_commerce.quotes WHERE shopper_uid='test-shopper') THEN
  RAISE EXCEPTION 'Fixture rollback failed';
 END IF;
END
$$;
