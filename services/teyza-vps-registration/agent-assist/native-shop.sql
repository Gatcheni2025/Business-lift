-- Native phone/password owner tools. Existing shopper and social owner functions
-- are unchanged. Derived owner identity is never accepted from HTTP input.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
CREATE FUNCTION teyza_registration.native_shop_catalogue(p_hash text, p_id uuid, p_revision integer, p_product jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'teyza_registration', 'pg_temp'
AS $function$
DECLARE who text; ctx jsonb; reg text; can_sell boolean; p jsonb; n integer; items jsonb;
BEGIN
who:=teyza_agent_assist.native_commerce_owner(p_hash);
 IF who IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 ctx:=teyza_agent_assist.native_commerce_status(p_hash);
 IF ctx#>>'{result,freeListingActive}' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status',403); END IF;
 reg:=teyza_agent_assist.native_commerce_registration(who);
 IF reg IS NULL OR reg IS DISTINCT FROM ctx#>>'{result,registrationId}' THEN RETURN jsonb_build_object('status',403); END IF;
IF reg IS NULL OR NOT teyza_registration.commerce_listing_active(reg) THEN RETURN jsonb_build_object('status',403); END IF;
can_sell:=coalesce(teyza_registration.commerce_selling_active(reg),false);
IF p_id IS NOT NULL OR p_revision IS NOT NULL OR p_product IS NOT NULL THEN
IF NOT can_sell THEN RETURN jsonb_build_object('status',403); END IF;
IF p_id IS NULL OR p_revision IS NULL OR p_revision NOT BETWEEN 0 AND 999999999 OR jsonb_typeof(p_product) IS DISTINCT FROM 'object'
OR (SELECT count(*) FROM jsonb_object_keys(p_product))<>5 THEN RETURN jsonb_build_object('status',400); END IF;
p:=p_product;
IF jsonb_typeof(p->'name') IS DISTINCT FROM 'string' OR length(btrim(p->>'name')) NOT BETWEEN 1 AND 120
OR jsonb_typeof(p->'category') IS DISTINCT FROM 'string' OR length(btrim(p->>'category')) NOT BETWEEN 1 AND 80
OR p->>'name'~'[[:cntrl:]]' OR p->>'category'~'[[:cntrl:]]'
OR jsonb_typeof(p->'published') IS DISTINCT FROM 'boolean'
OR jsonb_typeof(p->'priceCents') IS DISTINCT FROM 'number' OR coalesce(p->>'priceCents','') !~ '^[1-9][0-9]{0,6}$'
OR jsonb_typeof(p->'stock') IS DISTINCT FROM 'number' OR coalesce(p->>'stock','') !~ '^(0|[1-9][0-9]{0,6})$'
THEN RETURN jsonb_build_object('status',400); END IF;
IF (p->>'priceCents')::integer NOT BETWEEN 1 AND 5000000 OR (p->>'stock')::integer NOT BETWEEN 0 AND 1000000 THEN RETURN jsonb_build_object('status',400); END IF;
-- Serialize per business, including new item limits; owner identity is server-derived.
PERFORM pg_advisory_xact_lock(hashtextextended('teyza-catalogue:'||reg,0));
IF p_revision=0 THEN
IF (SELECT count(*) FROM teyza_registration.commerce_products WHERE registration_id=reg)>=500 THEN RETURN jsonb_build_object('status',409); END IF;
INSERT INTO teyza_registration.commerce_products(product_id,registration_id,name,category,price_cents,stock,published)
VALUES(p_id,reg,btrim(p->>'name'),btrim(p->>'category'),(p->>'priceCents')::integer,(p->>'stock')::integer,(p->>'published')::boolean) ON CONFLICT DO NOTHING;
ELSE
UPDATE teyza_registration.commerce_products SET name=btrim(p->>'name'),category=btrim(p->>'category'),price_cents=(p->>'priceCents')::integer,
stock=(p->>'stock')::integer,published=(p->>'published')::boolean,revision=revision+1,updated_at=clock_timestamp()
WHERE product_id=p_id AND registration_id=reg AND revision=p_revision;
END IF;
GET DIAGNOSTICS n=ROW_COUNT;
IF n<>1 THEN RETURN jsonb_build_object('status',409); END IF;
END IF;
SELECT coalesce(jsonb_agg(jsonb_build_object('id',product_id,'name',name,'category',category,'priceCents',price_cents,'stock',stock,'published',published,'revision',revision)
ORDER BY name,product_id),'[]'::jsonb) INTO items FROM teyza_registration.commerce_products WHERE registration_id=reg;
RETURN jsonb_build_object('status',200,'result',jsonb_build_object('registrationId',reg,'sellingActive',can_sell,'products',items));
END $function$;

CREATE FUNCTION teyza_registration.native_shop_orders(p_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'teyza_registration', 'pg_temp'
AS $function$
DECLARE who text; ctx jsonb; reg text; items jsonb;
BEGIN
who:=teyza_agent_assist.native_commerce_owner(p_hash);
 IF who IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 ctx:=teyza_agent_assist.native_commerce_status(p_hash);
 IF ctx#>>'{result,freeListingActive}' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status',403); END IF;
 reg:=teyza_agent_assist.native_commerce_registration(who);
 IF reg IS NULL OR reg IS DISTINCT FROM ctx#>>'{result,registrationId}' THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT coalesce(jsonb_agg(teyza_registration.commerce_order_projection(o) ORDER BY o.created_at DESC),'[]'::jsonb) INTO items
FROM (SELECT * FROM teyza_registration.commerce_orders WHERE registration_id=reg ORDER BY created_at DESC LIMIT 100) o;
RETURN jsonb_build_object('status',200,'result',jsonb_build_object('orders',items));
END $function$;

CREATE FUNCTION teyza_registration.native_shop_order_update(p_hash text, p_id uuid, p_next text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'teyza_registration', 'pg_temp'
AS $function$
DECLARE who text; ctx jsonb; reg text; o teyza_registration.commerce_orders%ROWTYPE; actor text; allowed text[]; req jsonb; x jsonb;
BEGIN
who:=teyza_agent_assist.native_commerce_owner(p_hash);
 IF who IS NULL THEN RETURN jsonb_build_object('status',401); END IF;
 ctx:=teyza_agent_assist.native_commerce_status(p_hash);
 IF ctx#>>'{result,freeListingActive}' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('status',403); END IF;
 reg:=teyza_agent_assist.native_commerce_registration(who);
 IF reg IS NULL OR reg IS DISTINCT FROM ctx#>>'{result,registrationId}' THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_next IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT * INTO o FROM teyza_registration.commerce_orders WHERE order_id=p_id AND registration_id=reg FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 actor:='seller';
 allowed:=CASE o.status WHEN 'requested' THEN ARRAY['confirmed','cancelled'] WHEN 'confirmed' THEN ARRAY['preparing','cancelled']
WHEN 'preparing' THEN CASE o.mode WHEN 'delivery' THEN ARRAY['out_for_delivery','cancelled'] ELSE ARRAY['ready','cancelled'] END
WHEN 'ready' THEN ARRAY['completed','cancelled'] WHEN 'out_for_delivery' THEN ARRAY['completed'] ELSE ARRAY[]::text[] END;
IF NOT p_next=ANY(allowed) THEN RETURN jsonb_build_object('status',409); END IF;
IF o.payment_method='card' AND p_next IN ('preparing','ready','out_for_delivery','completed') AND NOT EXISTS(SELECT 1 FROM teyza_registration.shopper_order_payments p WHERE p.order_id=o.order_id AND p.environment='live' AND p.state='paid') THEN RETURN jsonb_build_object('status',409); END IF;
IF p_next='confirmed' OR (p_next='cancelled' AND o.reserved) THEN
PERFORM pg_advisory_xact_lock(hashtextextended('teyza-catalogue:'||o.registration_id,0));
IF p_next='confirmed' THEN
IF NOT coalesce(teyza_registration.commerce_selling_active(reg),false) THEN RETURN jsonb_build_object('status',403); END IF;
SELECT jsonb_agg(jsonb_build_object('id',i.value->>'id','quantity',i.value->'quantity') ORDER BY i.ord) INTO req
FROM jsonb_array_elements(o.items) WITH ORDINALITY i(value,ord);
x:=CASE WHEN o.payment_method='card' THEN teyza_registration.commerce_card_quote(o.shopper_uid,o.registration_id,o.mode,req,o.delivery_lat,o.delivery_lon) ELSE teyza_registration.commerce_quote_local(o.shopper_uid,o.registration_id,o.mode,req,o.delivery_lat,o.delivery_lon) END;
IF x->>'status' IS DISTINCT FROM '200' OR x#>>'{result,quoteId}' IS DISTINCT FROM o.quote_id THEN RETURN jsonb_build_object('status',409); END IF;
UPDATE teyza_registration.commerce_products p SET stock=p.stock-(i.value->>'quantity')::int,revision=p.revision+1,updated_at=clock_timestamp()
FROM jsonb_array_elements(o.items) i(value) WHERE p.registration_id=o.registration_id AND p.product_id=(i.value->>'id')::uuid;
ELSE
IF EXISTS(SELECT 1 FROM jsonb_array_elements(o.items) i(value)
LEFT JOIN teyza_registration.commerce_products p ON p.product_id=(i.value->>'id')::uuid AND p.registration_id=o.registration_id
WHERE p.product_id IS NULL OR p.stock+(i.value->>'quantity')::int>1000000) THEN RETURN jsonb_build_object('status',409); END IF;
UPDATE teyza_registration.commerce_products p SET stock=p.stock+(i.value->>'quantity')::int,revision=p.revision+1,updated_at=clock_timestamp()
FROM jsonb_array_elements(o.items) i(value) WHERE p.registration_id=o.registration_id AND p.product_id=(i.value->>'id')::uuid;
END IF;
END IF;
UPDATE teyza_registration.commerce_orders SET status=p_next,reserved=p_next IN ('confirmed','preparing','ready','out_for_delivery'),updated_at=clock_timestamp()
WHERE order_id=p_id RETURNING * INTO o;
INSERT INTO teyza_registration.commerce_order_events(order_id,status,actor_kind,actor_uid) VALUES(p_id,p_next,actor,who);
RETURN jsonb_build_object('status',200,'result',teyza_registration.commerce_order_projection(o));
END $function$;
REVOKE ALL ON FUNCTION teyza_registration.native_shop_catalogue(text,uuid,integer,jsonb),
 teyza_registration.native_shop_orders(text),teyza_registration.native_shop_order_update(text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.native_shop_catalogue(text,uuid,integer,jsonb),
 teyza_registration.native_shop_orders(text),teyza_registration.native_shop_order_update(text,uuid,text) TO teyza_commerce_api;
DO $$ BEGIN
 IF has_schema_privilege('teyza_commerce_api','teyza_agent_assist','USAGE')
 OR has_table_privilege('teyza_commerce_api','teyza_registration.commerce_orders','SELECT,INSERT,UPDATE,DELETE')
 OR has_function_privilege('teyza_commerce_payment','teyza_registration.native_shop_catalogue(text,uuid,integer,jsonb)','EXECUTE')
 THEN RAISE EXCEPTION 'Native shop role isolation failed'; END IF;
END $$;
SET LOCAL ROLE teyza_commerce_api;
DO $$ BEGIN
 IF teyza_registration.native_shop_catalogue(repeat('0',64),NULL,NULL,NULL)->>'status' IS DISTINCT FROM '401'
 OR teyza_registration.native_shop_orders(repeat('0',64))->>'status' IS DISTINCT FROM '401'
 OR teyza_registration.native_shop_order_update(repeat('0',64),NULL,NULL)->>'status' IS DISTINCT FROM '401'
 THEN RAISE EXCEPTION 'Unauthenticated native shop request was not denied'; END IF;
END $$;
RESET ROLE;
COMMIT;
