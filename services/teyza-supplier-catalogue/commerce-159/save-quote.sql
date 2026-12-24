BEGIN;
CREATE OR REPLACE FUNCTION
teyza_supplier_commerce.save_quote(
 p_quote_id uuid,
 p_shopper_uid text,
 p_postal_code text,
 p_items jsonb,
 p_subtotal bigint,
 p_shipping bigint,
 p_import bigint,
 p_total bigint,
 p_arrival_from date,
 p_arrival_to date,
 p_expires_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
BEGIN

 IF NOT EXISTS (
  SELECT 1
  FROM teyza_supplier_commerce.settings
  WHERE id=1 AND checkout_enabled
 ) THEN
  RAISE EXCEPTION 'Supplier checkout disabled';
 END IF;

 IF p_quote_id IS NULL
 OR p_shopper_uid IS NULL
 OR length(p_shopper_uid) NOT BETWEEN 1 AND 128
 OR p_postal_code IS NULL
 OR p_postal_code !~ '^[0-9]{4}$'
 OR p_items IS NULL
 OR jsonb_typeof(p_items) <> 'array'
 OR p_subtotal IS NULL
 OR p_shipping IS NULL
 OR p_import IS NULL
 OR p_total IS NULL
 OR p_subtotal < 0
 OR p_shipping < 0
 OR p_import < 0
 OR p_total NOT BETWEEN 1 AND 10000000
 OR p_subtotal > p_total
 OR p_shipping > p_total
 OR p_import > p_total
 OR p_total <> p_subtotal+p_shipping+p_import
 OR p_arrival_from IS NULL
 OR p_arrival_to IS NULL
 OR p_arrival_from < CURRENT_DATE
 OR p_arrival_to < p_arrival_from
 OR p_arrival_to > CURRENT_DATE+21
 OR p_expires_at IS NULL
 OR p_expires_at <= now()
 OR p_expires_at > now()+interval '15 minutes'
 THEN
  RAISE EXCEPTION 'Invalid supplier quotation';
 END IF;

 IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50
 OR octet_length(p_items::text)>32000
 THEN
  RAISE EXCEPTION 'Invalid quotation items';
 END IF;

 INSERT INTO teyza_supplier_commerce.quotes (
  quote_id, shopper_uid, postal_code, items,
  subtotal_cents, shipping_cents, import_cents,
  total_cents, estimated_arrival_from,
  estimated_arrival_to, expires_at
 )
 VALUES (
  p_quote_id, p_shopper_uid, p_postal_code,
  p_items, p_subtotal, p_shipping, p_import,
  p_total, p_arrival_from, p_arrival_to,
  p_expires_at
 );

 RETURN p_quote_id;
END;
$function$;

REVOKE ALL ON FUNCTION
teyza_supplier_commerce.save_quote(
 uuid,text,text,jsonb,bigint,bigint,bigint,bigint,
 date,date,timestamptz
) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
teyza_supplier_commerce.save_quote(
 uuid,text,text,jsonb,bigint,bigint,bigint,bigint,
 date,date,timestamptz
) TO teyza_supplier_checkout_api;

COMMIT;
