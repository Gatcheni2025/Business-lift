\set ON_ERROR_STOP on
BEGIN;
CREATE TABLE teyza_registration.bs_offers(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id), owner_id uuid NOT NULL,
 category text NOT NULL CHECK(category IN ('plumber','electrician','cleaning','salon','mechanic','building','gardening','laundry','repairs','professional','technology','education','photography','transport','other')),
 title text NOT NULL CHECK(length(btrim(title)) BETWEEN 3 AND 120), description text NOT NULL CHECK(length(description)<=1000),
 pricing_mode text NOT NULL CHECK(pricing_mode IN ('quote','fixed','callout')), price_cents integer,
 radius_km integer NOT NULL CHECK(radius_km BETWEEN 1 AND 50), active boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((pricing_mode='quote' AND price_cents IS NULL) OR (pricing_mode IN ('fixed','callout') AND price_cents IS NOT NULL AND price_cents BETWEEN 1 AND 100000000)));
CREATE INDEX bs_offer_lookup ON teyza_registration.bs_offers(category,registration_id) WHERE active;
CREATE TABLE teyza_registration.bs_requests(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), shopper_uid text NOT NULL, request_key uuid NOT NULL,
 category text NOT NULL, description text NOT NULL CHECK(length(btrim(description)) BETWEEN 10 AND 1000), area text NOT NULL CHECK(length(btrim(area)) BETWEEN 2 AND 100),
 latitude numeric(5,2) NOT NULL CHECK(latitude BETWEEN -35 AND -22), longitude numeric(5,2) NOT NULL CHECK(longitude BETWEEN 16 AND 34),
 radius_km integer NOT NULL CHECK(radius_km BETWEEN 1 AND 50), preferred_at timestamptz,
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','booked','cancelled','completed')), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(shopper_uid,request_key));
CREATE INDEX bs_requests_shopper ON teyza_registration.bs_requests(shopper_uid,created_at DESC);
CREATE TABLE teyza_registration.bs_matches(
 request_id uuid NOT NULL REFERENCES teyza_registration.bs_requests(id), registration_id text NOT NULL REFERENCES teyza_registration.applications(registration_id),
 owner_id uuid NOT NULL, offer_id uuid NOT NULL REFERENCES teyza_registration.bs_offers(id), distance_km numeric(6,1) NOT NULL,
 PRIMARY KEY(request_id,registration_id));
CREATE INDEX bs_matches_owner ON teyza_registration.bs_matches(registration_id,request_id);
CREATE TABLE teyza_registration.bs_quotes(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL, registration_id text NOT NULL, owner_id uuid NOT NULL,
 amount_cents integer NOT NULL CHECK(amount_cents BETWEEN 1 AND 100000000), terms text NOT NULL CHECK(length(btrim(terms)) BETWEEN 3 AND 1000),
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, revision integer NOT NULL DEFAULT 1,
 CHECK(ends_at>starts_at AND ends_at<=starts_at+interval '24 hours'), CHECK(expires_at<=starts_at),
 UNIQUE(request_id,registration_id), FOREIGN KEY(request_id,registration_id) REFERENCES teyza_registration.bs_matches(request_id,registration_id));
CREATE TABLE teyza_registration.bs_bookings(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid UNIQUE NOT NULL REFERENCES teyza_registration.bs_requests(id),
 quote_id uuid UNIQUE NOT NULL REFERENCES teyza_registration.bs_quotes(id), registration_id text NOT NULL, owner_id uuid NOT NULL,
 shopper_uid text NOT NULL, quote_revision integer NOT NULL, agreed_cents integer NOT NULL, terms text NOT NULL,
 starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, state text NOT NULL DEFAULT 'confirmed' CHECK(state IN ('confirmed','cancelled','completed')),
 created_at timestamptz DEFAULT clock_timestamp() NOT NULL);
CREATE INDEX bs_booking_calendar ON teyza_registration.bs_bookings(registration_id,starts_at,ends_at) WHERE state='confirmed';
CREATE TABLE teyza_registration.bs_events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,request_id uuid REFERENCES teyza_registration.bs_requests(id),registration_id text,action text NOT NULL,occurred_at timestamptz NOT NULL DEFAULT clock_timestamp());
REVOKE ALL ON teyza_registration.bs_offers,teyza_registration.bs_requests,teyza_registration.bs_matches,teyza_registration.bs_quotes,teyza_registration.bs_bookings,teyza_registration.bs_events FROM PUBLIC,teyza_commerce_api;
-- Canonical membership, verified ownership and publicly consented business pin only.
CREATE FUNCTION teyza_registration.bs_eligible() RETURNS TABLE(reg text,owner_id uuid,name text,lat double precision,lon double precision)
LANGUAGE sql STABLE SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
 SELECT a.registration_id,a.owner_id,a.record#>>'{business,name}',
 CASE WHEN jsonb_typeof(a.record#>'{location,latitude}')='number' THEN (a.record#>>'{location,latitude}')::double precision END,
 CASE WHEN jsonb_typeof(a.record#>'{location,longitude}')='number' THEN (a.record#>>'{location,longitude}')::double precision END
 FROM applications a WHERE a.status='approved' AND commerce_listing_active(a.registration_id) AND commerce_selling_active(a.registration_id)
 AND a.record#>>'{business,locationPublicationConsent}'='true' AND coalesce(a.record#>>'{location,mapPublicationPending}','false')<>'true'
 AND coalesce(a.record#>>'{business,name}','')<>''
$$;
REVOKE ALL ON FUNCTION teyza_registration.bs_eligible() FROM PUBLIC;
CREATE FUNCTION teyza_registration.bs_distance(a double precision,b double precision,c double precision,d double precision) RETURNS double precision
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $$ SELECT 6371*2*asin(sqrt(least(1.0,greatest(0.0,power(sin(radians(c-a)/2),2)+cos(radians(a))*cos(radians(c))*power(sin(radians(d-b)/2),2))))) $$;
REVOKE ALL ON FUNCTION teyza_registration.bs_distance(double precision,double precision,double precision,double precision) FROM PUBLIC;
CREATE FUNCTION teyza_registration.bs_api(p_uid text,p_provider text,p_subject text,p_email text,act text,d jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,teyza_registration,pg_temp AS $$
DECLARE v_registration text; own uuid; eligible boolean; req bs_requests%ROWTYPE; q bs_quotes%ROWTYPE; b bs_bookings%ROWTYPE; offer bs_offers%ROWTYPE;
 result jsonb; rid uuid; oid uuid; n integer; la numeric; lo numeric; radius integer; cat text; start_at timestamptz; end_at timestamptz; expiry timestamptz; desired timestamptz; rev integer;
BEGIN
 IF p_uid IS NULL OR length(p_uid) NOT BETWEEN 1 AND 128 OR jsonb_typeof(d) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('status',400); END IF;
 v_registration:=commerce_owner_registration(p_uid,p_provider,p_subject,p_email);
 SELECT e.owner_id INTO own FROM bs_eligible() e WHERE e.reg=v_registration AND e.lat BETWEEN -35 AND -22 AND e.lon BETWEEN 16 AND 34;
 eligible:=own IS NOT NULL;
 IF act IN ('service_discover','service_request') THEN
  cat:=d->>'category'; la:=round((d->>'latitude')::numeric,2); lo:=round((d->>'longitude')::numeric,2); radius:=(d->>'radiusKm')::integer;
  IF cat IS NULL OR cat NOT IN ('plumber','electrician','cleaning','salon','mechanic','building','gardening','laundry','repairs','professional','technology','education','photography','transport','other') OR la IS NULL OR lo IS NULL OR la NOT BETWEEN -35 AND -22 OR lo NOT BETWEEN 16 AND 34 OR radius IS NULL OR radius NOT BETWEEN 1 AND 50 THEN RETURN jsonb_build_object('status',400); END IF;
  IF act='service_discover' THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'title',s.title,'description',s.description,'category',s.category,'pricingMode',s.pricing_mode,'priceCents',s.price_cents,'distanceKm',round(s.distance::numeric,1)) ORDER BY s.distance,s.id),'[]') INTO result FROM (
    SELECT o.*,e.name,bs_distance(la::double precision,lo::double precision,e.lat,e.lon) distance FROM bs_offers o JOIN bs_eligible() e ON e.reg=o.registration_id AND e.owner_id=o.owner_id
    WHERE o.active AND o.category=cat AND e.lat BETWEEN -35 AND -22 AND e.lon BETWEEN 16 AND 34
    AND bs_distance(la::double precision,lo::double precision,e.lat,e.lon)<=least(radius,o.radius_km) ORDER BY distance,o.id LIMIT 50) s;
   RETURN jsonb_build_object('status',200,'result',jsonb_build_object('offers',result,'checkoutEnabled',false));
  END IF;
  desired:=(d->>'preferredAt')::timestamptz;
  IF length(btrim(coalesce(d->>'description',''))) NOT BETWEEN 10 AND 1000 OR length(btrim(coalesce(d->>'area',''))) NOT BETWEEN 2 AND 100 OR (desired IS NOT NULL AND (desired<=clock_timestamp() OR desired>clock_timestamp()+interval '90 days')) THEN RETURN jsonb_build_object('status',400); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bs-shopper:'||p_uid,0));
  SELECT * INTO req FROM bs_requests WHERE shopper_uid=p_uid AND request_key=(d->>'requestKey')::uuid;
  IF FOUND THEN
   IF (req.category,req.description,req.area,req.latitude,req.longitude,req.radius_km,req.preferred_at) IS DISTINCT FROM (cat,btrim(d->>'description'),btrim(d->>'area'),la,lo,radius,desired) THEN RETURN jsonb_build_object('status',409); END IF;
   RETURN jsonb_build_object('status',200,'result',jsonb_build_object('requestId',req.id,'matched',(SELECT count(*) FROM bs_matches WHERE request_id=req.id),'checkoutEnabled',false));
  END IF;
  IF (SELECT count(*) FROM bs_requests WHERE shopper_uid=p_uid AND created_at>clock_timestamp()-interval '24 hours')>=5 THEN RETURN jsonb_build_object('status',429); END IF;
  INSERT INTO bs_requests(shopper_uid,request_key,category,description,area,latitude,longitude,radius_km,preferred_at) VALUES(p_uid,(d->>'requestKey')::uuid,cat,btrim(d->>'description'),btrim(d->>'area'),la,lo,radius,desired) RETURNING id INTO rid;
  INSERT INTO bs_matches(request_id,registration_id,owner_id,offer_id,distance_km)
   SELECT rid,s.registration_id,s.owner_id,s.id,round(s.distance::numeric,1) FROM (
    SELECT DISTINCT ON (o.registration_id) o.registration_id,o.owner_id,o.id,bs_distance(la::double precision,lo::double precision,e.lat,e.lon) distance FROM bs_offers o JOIN bs_eligible() e ON e.reg=o.registration_id AND e.owner_id=o.owner_id
    WHERE o.active AND o.category=cat AND o.registration_id IS DISTINCT FROM v_registration AND e.lat BETWEEN -35 AND -22 AND e.lon BETWEEN 16 AND 34
    AND bs_distance(la::double precision,lo::double precision,e.lat,e.lon)<=least(radius,o.radius_km) ORDER BY o.registration_id,distance,o.id) s ORDER BY s.distance,s.registration_id LIMIT 5;
  GET DIAGNOSTICS n=ROW_COUNT;
  INSERT INTO bs_events(request_id,action) VALUES(rid,'request_created');
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('requestId',rid,'matched',n,'checkoutEnabled',false));
 END IF;
 IF act IN ('service_offer_save','service_offers','service_owner_inbox') AND NOT eligible THEN RETURN jsonb_build_object('status',403); END IF;
 IF act='service_offer_save' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('bs-provider:'||v_registration,0));
  oid:=(d->>'id')::uuid; rev:=(d->>'revision')::integer;
  IF oid IS NOT NULL AND rev=0 THEN
   IF (SELECT count(*) FROM bs_offers WHERE registration_id=v_registration)>=100 THEN RETURN jsonb_build_object('status',409); END IF;
   INSERT INTO bs_offers(id,registration_id,owner_id,category,title,description,pricing_mode,price_cents,radius_km,active) VALUES(oid,v_registration,own,d->>'category',btrim(d->>'title'),btrim(d->>'description'),d->>'pricingMode',(d->>'priceCents')::integer,(d->>'radiusKm')::integer,(d->>'active')::boolean) ON CONFLICT(id) DO NOTHING RETURNING * INTO offer;
   IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
  ELSE
   UPDATE bs_offers SET category=d->>'category',title=btrim(d->>'title'),description=btrim(d->>'description'),pricing_mode=d->>'pricingMode',price_cents=(d->>'priceCents')::integer,radius_km=(d->>'radiusKm')::integer,active=(d->>'active')::boolean,revision=revision+1,updated_at=clock_timestamp() WHERE id=oid AND registration_id=v_registration AND owner_id=own AND revision=rev RETURNING * INTO offer;
   IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
  END IF;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('id',offer.id,'revision',offer.revision,'checkoutEnabled',false));
 END IF;
 IF act='service_offers' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'title',title,'category',category,'description',description,'pricingMode',pricing_mode,'priceCents',price_cents,'radiusKm',radius_km,'active',active,'revision',revision) ORDER BY updated_at DESC),'[]') INTO result FROM bs_offers WHERE registration_id=v_registration AND owner_id=own;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('offers',result,'checkoutEnabled',false));
 END IF;
 IF act='service_owner_inbox' THEN
  SELECT coalesce(jsonb_agg(item),'[]') INTO result FROM (SELECT jsonb_build_object('id',r.id,'category',r.category,'description',r.description,'area',r.area,'preferredAt',r.preferred_at,'state',r.state,'distanceKm',m.distance_km,'quote',CASE WHEN quoted.id IS NULL THEN NULL ELSE jsonb_build_object('id',quoted.id,'revision',quoted.revision,'amountCents',quoted.amount_cents,'terms',quoted.terms,'startsAt',quoted.starts_at,'endsAt',quoted.ends_at,'expiresAt',quoted.expires_at) END,'booking',CASE WHEN booked.id IS NULL THEN NULL ELSE jsonb_build_object('id',booked.id,'state',booked.state,'startsAt',booked.starts_at,'endsAt',booked.ends_at,'agreedCents',booked.agreed_cents) END) item FROM bs_matches m JOIN bs_requests r ON r.id=m.request_id LEFT JOIN bs_quotes quoted ON quoted.request_id=r.id AND quoted.registration_id=m.registration_id LEFT JOIN bs_bookings booked ON booked.request_id=r.id AND booked.registration_id=m.registration_id WHERE m.registration_id=v_registration AND m.owner_id=own ORDER BY r.created_at DESC LIMIT 100) x;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('requests',result,'checkoutEnabled',false));
 END IF;
 IF act='service_my_requests' THEN
  SELECT coalesce(jsonb_agg(item),'[]') INTO result FROM (SELECT jsonb_build_object('id',r.id,'category',r.category,'description',r.description,'area',r.area,'state',r.state,'matched',(SELECT count(*) FROM bs_matches m WHERE m.request_id=r.id),'quotes',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',quoted.id,'revision',quoted.revision,'name',e.name,'amountCents',quoted.amount_cents,'terms',quoted.terms,'startsAt',quoted.starts_at,'endsAt',quoted.ends_at,'expiresAt',quoted.expires_at)),'[]') FROM bs_quotes quoted JOIN bs_eligible() e ON e.reg=quoted.registration_id AND e.owner_id=quoted.owner_id WHERE quoted.request_id=r.id AND quoted.expires_at>clock_timestamp()),'booking',(SELECT jsonb_build_object('id',booked.id,'state',booked.state,'startsAt',booked.starts_at,'endsAt',booked.ends_at,'agreedCents',booked.agreed_cents,'terms',booked.terms) FROM bs_bookings booked WHERE booked.request_id=r.id)) item FROM bs_requests r WHERE shopper_uid=p_uid ORDER BY r.created_at DESC LIMIT 100) x;
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('requests',result,'checkoutEnabled',false));
 END IF;
 rid:=(d->>'requestId')::uuid;
 SELECT * INTO req FROM bs_requests WHERE id=rid FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF act='service_quote' THEN
  IF NOT eligible OR req.state<>'open' OR NOT EXISTS(SELECT 1 FROM bs_matches m JOIN bs_offers o ON o.id=m.offer_id AND o.owner_id=m.owner_id WHERE m.request_id=rid AND m.registration_id=v_registration AND m.owner_id=own AND o.active AND o.category=req.category) THEN RETURN jsonb_build_object('status',403); END IF;
  start_at:=(d->>'startsAt')::timestamptz; end_at:=(d->>'endsAt')::timestamptz; expiry:=(d->>'expiresAt')::timestamptz; rev:=(d->>'revision')::integer;
  IF start_at<=clock_timestamp() OR start_at>clock_timestamp()+interval '90 days' OR expiry<=clock_timestamp() OR expiry>start_at OR end_at<=start_at OR end_at>start_at+interval '24 hours' THEN RETURN jsonb_build_object('status',400); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bs-provider:'||v_registration,0));
  IF EXISTS(SELECT 1 FROM bs_bookings WHERE registration_id=v_registration AND state='confirmed' AND starts_at<end_at AND ends_at>start_at) THEN RETURN jsonb_build_object('status',409); END IF;
  SELECT * INTO q FROM bs_quotes WHERE request_id=rid AND registration_id=v_registration;
  IF FOUND THEN
   IF rev<>q.revision OR q.owner_id<>own THEN RETURN jsonb_build_object('status',409); END IF;
   UPDATE bs_quotes SET amount_cents=(d->>'amountCents')::integer,terms=btrim(d->>'terms'),starts_at=start_at,ends_at=end_at,expires_at=expiry,revision=revision+1 WHERE id=q.id RETURNING * INTO q;
  ELSE
   IF rev<>0 THEN RETURN jsonb_build_object('status',409); END IF;
   INSERT INTO bs_quotes(request_id,registration_id,owner_id,amount_cents,terms,starts_at,ends_at,expires_at) VALUES(rid,v_registration,own,(d->>'amountCents')::integer,btrim(d->>'terms'),start_at,end_at,expiry) RETURNING * INTO q;
  END IF;
  INSERT INTO bs_events(request_id,registration_id,action) VALUES(rid,v_registration,'quote_submitted');
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('quoteId',q.id,'revision',q.revision,'checkoutEnabled',false));
 END IF;
 IF act='service_accept_quote' THEN
  IF req.shopper_uid<>p_uid THEN RETURN jsonb_build_object('status',403); END IF;
  SELECT * INTO b FROM bs_bookings WHERE request_id=rid;
  IF FOUND THEN
   IF b.quote_id=(d->>'quoteId')::uuid AND b.quote_revision=(d->>'revision')::integer AND b.state='confirmed' THEN RETURN jsonb_build_object('status',200,'result',jsonb_build_object('bookingId',b.id,'checkoutEnabled',false)); END IF;
   RETURN jsonb_build_object('status',409);
  END IF;
  SELECT * INTO q FROM bs_quotes WHERE id=(d->>'quoteId')::uuid AND request_id=rid;
  IF NOT FOUND OR req.state<>'open' OR q.revision<>(d->>'revision')::integer OR q.expires_at<=clock_timestamp() OR q.starts_at<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM bs_eligible() e JOIN bs_matches m ON m.registration_id=e.reg AND m.owner_id=e.owner_id JOIN bs_offers o ON o.id=m.offer_id AND o.owner_id=e.owner_id WHERE m.request_id=rid AND e.reg=q.registration_id AND e.owner_id=q.owner_id AND o.active AND o.category=req.category) THEN RETURN jsonb_build_object('status',409); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('bs-provider:'||q.registration_id,0));
  -- Recheck after serializing against provider edits and bookings.
  IF NOT EXISTS(SELECT 1 FROM bs_eligible() e JOIN bs_matches m ON m.registration_id=e.reg AND m.owner_id=e.owner_id JOIN bs_offers o ON o.id=m.offer_id AND o.owner_id=e.owner_id WHERE m.request_id=rid AND e.reg=q.registration_id AND e.owner_id=q.owner_id AND o.active AND o.category=req.category) OR q.expires_at<=clock_timestamp() OR q.starts_at<=clock_timestamp() THEN RETURN jsonb_build_object('status',409); END IF;
  IF EXISTS(SELECT 1 FROM bs_bookings WHERE registration_id=q.registration_id AND state='confirmed' AND starts_at<q.ends_at AND ends_at>q.starts_at) THEN RETURN jsonb_build_object('status',409); END IF;
  INSERT INTO bs_bookings(request_id,quote_id,registration_id,owner_id,shopper_uid,quote_revision,agreed_cents,terms,starts_at,ends_at) VALUES(rid,q.id,q.registration_id,q.owner_id,p_uid,q.revision,q.amount_cents,q.terms,q.starts_at,q.ends_at) RETURNING * INTO b;
  UPDATE bs_requests SET state='booked' WHERE id=rid;
  INSERT INTO bs_events(request_id,registration_id,action) VALUES(rid,q.registration_id,'booking_confirmed');
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('bookingId',b.id,'checkoutEnabled',false));
 END IF;
 IF act IN ('service_cancel','service_complete') THEN
  SELECT * INTO b FROM bs_bookings WHERE request_id=rid;
  IF act='service_cancel' AND req.shopper_uid=p_uid AND req.state='open' THEN UPDATE bs_requests SET state='cancelled' WHERE id=rid;
  ELSIF b.id IS NOT NULL AND (req.shopper_uid=p_uid OR (b.registration_id=v_registration AND b.owner_id=own)) AND b.state='confirmed' THEN
   IF act='service_complete' AND (b.registration_id IS DISTINCT FROM v_registration OR b.owner_id IS DISTINCT FROM own OR b.ends_at>clock_timestamp()) THEN RETURN jsonb_build_object('status',403); END IF;
   UPDATE bs_bookings SET state=CASE WHEN act='service_complete' THEN 'completed' ELSE 'cancelled' END WHERE id=b.id;
   UPDATE bs_requests SET state=CASE WHEN act='service_complete' THEN 'completed' ELSE 'cancelled' END WHERE id=rid;
  ELSE RETURN jsonb_build_object('status',403); END IF;
  INSERT INTO bs_events(request_id,registration_id,action) VALUES(rid,v_registration,act);
  RETURN jsonb_build_object('status',200,'result',jsonb_build_object('checkoutEnabled',false));
 END IF;
 RETURN jsonb_build_object('status',400);
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range OR check_violation OR not_null_violation OR datetime_field_overflow OR invalid_datetime_format THEN RETURN jsonb_build_object('status',400);
END $$;
REVOKE ALL ON FUNCTION teyza_registration.bs_api(text,text,text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.bs_api(text,text,text,text,text,jsonb) TO teyza_commerce_api;
COMMIT;
