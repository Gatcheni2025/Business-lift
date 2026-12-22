\set ON_ERROR_STOP on
-- Disposable test PostgreSQL only; never run in production.
CREATE SCHEMA teyza_registration;
CREATE ROLE teyza_commerce_api NOLOGIN;
CREATE TABLE teyza_registration.applications(registration_id text PRIMARY KEY, owner_id uuid NOT NULL, status text NOT NULL, record jsonb NOT NULL);
CREATE FUNCTION teyza_registration.commerce_listing_active(p text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM teyza_registration.applications WHERE registration_id=p AND status='approved') $$;
CREATE FUNCTION teyza_registration.commerce_selling_active(p text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p<>'no-sell' $$;
CREATE FUNCTION teyza_registration.commerce_owner_registration(u text,p text,s text,e text) RETURNS text LANGUAGE sql STABLE AS $$ SELECT CASE u WHEN 'owner1' THEN 'reg1' WHEN 'owner2' THEN 'reg2' WHEN 'owner3' THEN 'no-sell' WHEN 'owner4' THEN 'far' ELSE NULL END $$;
INSERT INTO teyza_registration.applications VALUES
 ('reg1','11111111-1111-1111-1111-111111111111','approved','{"business":{"name":"First plumbing","locationPublicationConsent":true},"location":{"latitude":-29.85,"longitude":31.02}}'),
 ('reg2','22222222-2222-2222-2222-222222222222','approved','{"business":{"name":"Second plumbing","locationPublicationConsent":true},"location":{"latitude":-29.87,"longitude":31.04}}'),
 ('no-sell','33333333-3333-3333-3333-333333333333','approved','{"business":{"name":"No selling","locationPublicationConsent":true},"location":{"latitude":-29.85,"longitude":31.02}}'),
 ('far','44444444-4444-4444-4444-444444444444','approved','{"business":{"name":"Far provider","locationPublicationConsent":true},"location":{"latitude":-26.2,"longitude":28.04}}');
\ir 036_business_services.sql
CREATE FUNCTION public.fixture_call(u text,a text,d jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT teyza_registration.bs_api(u,'google.com',u,'test@example.invalid',a,d) $$;
DO $$
DECLARE out jsonb; request jsonb; rid uuid; rid2 uuid; qid uuid; qid2 uuid; slot jsonb; first_offer jsonb; user_id text;
BEGIN
 first_offer:='{"id":"a0000000-0000-0000-0000-000000000001","revision":0,"category":"plumber","title":"Drain repair","description":"Local service","pricingMode":"quote","priceCents":null,"radiusKm":20,"active":true}';
 out:=fixture_call('owner1','service_offer_save',first_offer); ASSERT out->>'status'='200',out::text;
 out:=fixture_call('owner2','service_offer_save',first_offer||'{"id":"a0000000-0000-0000-0000-000000000002"}'); ASSERT out->>'status'='200',out::text;
 out:=fixture_call('owner3','service_offer_save',first_offer||'{"id":"a0000000-0000-0000-0000-000000000003"}'); ASSERT out->>'status'='403',out::text;
 out:=fixture_call('owner4','service_offer_save',first_offer||'{"id":"a0000000-0000-0000-0000-000000000004"}'); ASSERT out->>'status'='200',out::text;
 request:='{"category":"plumber","latitude":-29.85,"longitude":31.02,"radiusKm":20,"requestKey":"b0000000-0000-0000-0000-000000000001","area":"Durban","description":"Please repair leaking pipe","preferredAt":null}';
 out:=fixture_call('shopper1','service_request',request); ASSERT out#>>'{result,matched}'='2',out::text; rid:=(out#>>'{result,requestId}')::uuid;
 out:=fixture_call('shopper1','service_request',request); ASSERT out#>>'{result,requestId}'=rid::text,out::text;
 out:=fixture_call('owner4','service_owner_inbox','{}'); ASSERT jsonb_array_length(out#>'{result,requests}')=0,out::text;
 out:=fixture_call('shopper2','service_my_requests','{}'); ASSERT jsonb_array_length(out#>'{result,requests}')=0,out::text;
 slot:=jsonb_build_object('requestId',rid,'revision',0,'amountCents',25000,'terms','Replace existing pipe','startsAt',clock_timestamp()+interval '2 days','endsAt',clock_timestamp()+interval '2 days 1 hour','expiresAt',clock_timestamp()+interval '1 day');
 out:=fixture_call('owner4','service_quote',slot); ASSERT out->>'status'='403',out::text;
 out:=fixture_call('owner1','service_quote',slot); ASSERT out->>'status'='200',out::text; qid:=(out#>>'{result,quoteId}')::uuid;
 out:=fixture_call('shopper2','service_accept_quote',jsonb_build_object('requestId',rid,'quoteId',qid,'revision',1)); ASSERT out->>'status'='403',out::text;
 out:=fixture_call('owner1','service_quote',slot||'{"revision":1,"amountCents":26000}'); ASSERT out#>>'{result,revision}'='2',out::text;
 out:=fixture_call('shopper1','service_accept_quote',jsonb_build_object('requestId',rid,'quoteId',qid,'revision',1)); ASSERT out->>'status'='409',out::text;
 out:=fixture_call('shopper2','service_request',request||'{"requestKey":"b0000000-0000-0000-0000-000000000002"}'); rid2:=(out#>>'{result,requestId}')::uuid;
 out:=fixture_call('owner1','service_quote',slot||jsonb_build_object('requestId',rid2)); ASSERT out->>'status'='200',out::text; qid2:=(out#>>'{result,quoteId}')::uuid;
 out:=fixture_call('shopper1','service_accept_quote',jsonb_build_object('requestId',rid,'quoteId',qid,'revision',2)); ASSERT out->>'status'='200' AND out#>>'{result,checkoutEnabled}'='false',out::text;
 out:=fixture_call('shopper2','service_accept_quote',jsonb_build_object('requestId',rid2,'quoteId',qid2,'revision',1)); ASSERT out->>'status'='409',out::text;
 out:=fixture_call('owner2','service_cancel',jsonb_build_object('requestId',rid)); ASSERT out->>'status'='403',out::text;
 out:=fixture_call('shopper1','service_cancel',jsonb_build_object('requestId',rid)); ASSERT out->>'status'='200',out::text;
 out:=fixture_call('shopper2','service_accept_quote',jsonb_build_object('requestId',rid2,'quoteId',qid2,'revision',1)); ASSERT out->>'status'='200',out::text;
 ASSERT NOT has_table_privilege('teyza_commerce_api','teyza_registration.bs_requests','SELECT');
 ASSERT has_function_privilege('teyza_commerce_api','teyza_registration.bs_api(text,text,text,text,text,jsonb)','EXECUTE');
 RAISE NOTICE 'BUSINESS_SERVICES_DATABASE_FLOW_PASSED';
END $$;
