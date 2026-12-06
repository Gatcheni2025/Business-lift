-- Private metadata only. No canonical business, listing, documents or payment.
DO $guard$
BEGIN
 IF current_database()<>'teyza_staff' OR to_regclass('teyza_registration.pilot_whatsapp_preferences') IS NULL
 THEN RAISE EXCEPTION 'Accepted WhatsApp pilot required'; END IF;
END $guard$;
CREATE TABLE teyza_registration.pilot_business_details (
 intake_id uuid PRIMARY KEY REFERENCES teyza_registration.owner_intake(intake_id) ON DELETE RESTRICT,
 business_name text NOT NULL CHECK(char_length(business_name) BETWEEN 2 AND 120 AND business_name=btrim(business_name) AND business_name !~ '[[:cntrl:]]'),
 category text NOT NULL,
 business_type text NOT NULL,
 province text NOT NULL CHECK(province IN ('Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape')),
 legal_type text NOT NULL CHECK(legal_type IN ('company','individual')),
 company_name text NOT NULL CHECK(char_length(company_name)<=160 AND company_name=btrim(company_name) AND company_name !~ '[[:cntrl:]]'),
 registration_number text NOT NULL CHECK(char_length(registration_number)<=50 AND registration_number=btrim(registration_number) AND registration_number !~ '[[:cntrl:]]'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((category='spaza' AND business_type IN ('spaza_shop','tuck_shop','mini_market','general_dealer','small_grocery','fruit_vegetables','butchery','bakery','takeaway','restaurant','cafe','clothing_shop','hardware_store','cellphone_shop','furniture_store','electronics_shop','beauty_products_shop','household_goods_shop','sporting_goods_shop','stationery_shop','agricultural_products_shop','automotive_parts_shop','building_supplies_shop','food_products_shop','other_product_seller'))
 OR (category='retail' AND business_type IN ('manufacturing_food','manufacturing_clothing','manufacturing_furniture','manufacturing_building_materials','manufacturing_metal','manufacturing_packaging','manufacturing_household','manufacturing_other','salon','barber','beauty_nails','tailoring','laundry','upholstery','car_wash','mechanic','tyre_repair','phone_repair','printing','cleaning','plumber','electrician','building','photography','catering','professional_services','financial_services','tech_services','logistics','education_training','health_wellness','agriculture','events','accommodation','other_services'))
 OR (category='wholesale' AND business_type IN ('wholesale_supplier'))),
 CHECK((legal_type='company' AND char_length(company_name)>=2 AND char_length(registration_number)>=2) OR
 (legal_type='individual' AND company_name='' AND registration_number=''))
);
REVOKE ALL ON TABLE teyza_registration.pilot_business_details FROM PUBLIC;
CREATE FUNCTION teyza_registration.pilot_business_status(p_uid text,p_provider text,p_subject text,p_email text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; wa jsonb; b teyza_registration.pilot_business_details%ROWTYPE;
BEGIN
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 IF who IS NULL OR NOT EXISTS(SELECT 1 FROM teyza_registration.owner_intake WHERE intake_id=who AND declared_intent='new_business')
 THEN RETURN jsonb_build_object('status',403); END IF;
 wa:=teyza_registration.pilot_whatsapp_status(p_uid,p_provider,p_subject,p_email);
 IF wa->>'status' IS DISTINCT FROM '200' OR wa->>'choice' IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT * INTO b FROM teyza_registration.pilot_business_details WHERE intake_id=who;
 RETURN jsonb_build_object('status',200,'details',CASE WHEN b.intake_id IS NULL THEN NULL ELSE jsonb_build_object(
 'name',b.business_name,'category',b.category,'businessType',b.business_type,'province',b.province,'legalType',b.legal_type,
 'companyName',b.company_name,'registrationNumber',b.registration_number) END);
END $fn$;
CREATE FUNCTION teyza_registration.pilot_business_save(p_uid text,p_provider text,p_subject text,p_email text,p_details jsonb,p_consent boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog,teyza_registration,teyza,pg_temp AS $fn$
DECLARE who uuid; gate jsonb;
BEGIN
 IF p_consent IS DISTINCT FROM true OR p_details IS NULL OR jsonb_typeof(p_details)<>'object' THEN RETURN jsonb_build_object('status',400); END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_details))<>7 OR NOT (p_details ?& ARRAY['name','category','businessType','province','legalType','companyName','registrationNumber'])
 OR EXISTS(SELECT 1 FROM jsonb_each(p_details) WHERE jsonb_typeof(value)<>'string') THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_advisory_xact_lock(7348627,1);
 gate:=teyza_registration.pilot_business_status(p_uid,p_provider,p_subject,p_email);
 IF gate->>'status' IS DISTINCT FROM '200' THEN RETURN gate; END IF;
 who:=teyza_registration.pilot_phone_intake(p_uid,p_provider,p_subject,p_email);
 BEGIN
 INSERT INTO teyza_registration.pilot_business_details(intake_id,business_name,category,business_type,province,legal_type,company_name,registration_number)
 VALUES(who,p_details->>'name',p_details->>'category',p_details->>'businessType',p_details->>'province',p_details->>'legalType',p_details->>'companyName',p_details->>'registrationNumber')
 ON CONFLICT(intake_id) DO UPDATE SET business_name=EXCLUDED.business_name,category=EXCLUDED.category,business_type=EXCLUDED.business_type,province=EXCLUDED.province,
 legal_type=EXCLUDED.legal_type,company_name=EXCLUDED.company_name,registration_number=EXCLUDED.registration_number,recorded_at=clock_timestamp();
 EXCEPTION WHEN check_violation OR not_null_violation THEN RETURN jsonb_build_object('status',400);
 END;
 RETURN teyza_registration.pilot_business_status(p_uid,p_provider,p_subject,p_email);
END $fn$;
REVOKE ALL ON FUNCTION teyza_registration.pilot_business_status(text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION teyza_registration.pilot_business_save(text,text,text,text,jsonb,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_business_status(text,text,text,text) TO teyza_registration_intake;
GRANT EXECUTE ON FUNCTION teyza_registration.pilot_business_save(text,text,text,text,jsonb,boolean) TO teyza_registration_intake;
