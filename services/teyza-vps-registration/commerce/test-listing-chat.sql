-- Run only in a fresh disposable database. The fixtures stand in for existing
-- server-verified identity and eligibility, with no public contact numbers.
CREATE ROLE teyza_commerce_api NOLOGIN;
CREATE SCHEMA teyza;
CREATE SCHEMA teyza_registration;
CREATE TABLE teyza.accounts(id uuid PRIMARY KEY);
CREATE TABLE teyza_registration.applications(registration_id text PRIMARY KEY,owner_id uuid REFERENCES teyza.accounts,record jsonb);
INSERT INTO teyza.accounts VALUES ('00000000-0000-4000-8000-000000000001');
INSERT INTO teyza_registration.applications VALUES ('10000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','{"business":{"name":"Fixture shop"}}');
CREATE FUNCTION teyza_registration.commerce_owner_registration(u text,p text,s text,e text) RETURNS text LANGUAGE sql AS $$
 SELECT registration_id FROM teyza_registration.applications WHERE u='owner' AND s='owner-identity'
$$;
CREATE FUNCTION teyza_registration.commerce_listing_active(r text) RETURNS boolean LANGUAGE sql AS $$
 SELECT exists(SELECT 1 FROM teyza_registration.applications WHERE registration_id=r)
$$;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_commerce_api;
\ir 019_listing_chat.sql
SET ROLE teyza_commerce_api;
DO $$
DECLARE shop text:='10000000-0000-4000-8000-000000000001'; th text; data jsonb; res jsonb; msg jsonb;
BEGIN
 IF has_table_privilege(current_user,'teyza_registration.listing_chat_messages','SELECT') THEN RAISE EXCEPTION 'Direct table access'; END IF;
 res:=teyza_registration.listing_chat('s','google.com','s','s@example.org','chat_open',jsonb_build_object('shopId',shop));
 th:=res#>>'{result,threadId}';
 IF th IS NULL THEN RAISE EXCEPTION 'Open failed'; END IF;
 data:=jsonb_build_object('threadId',th);
 msg:=data||'{"messageId":"first","message":"Is the shop open?"}';
 res:=teyza_registration.listing_chat('s','google.com','s','s@example.org','chat_send',msg);
 IF res#>>'{result,messages,0,text}' IS DISTINCT FROM 'Is the shop open?' THEN RAISE EXCEPTION 'Shopper send'; END IF;
 res:=teyza_registration.listing_chat('s','google.com','s','s@example.org','chat_send',msg);
 IF jsonb_array_length(res#>'{result,messages}') IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Duplicate'; END IF;
 res:=teyza_registration.listing_chat('other','google.com','other','other@example.org','chat_read',data);
 IF res->>'status' IS DISTINCT FROM '403' THEN RAISE EXCEPTION 'Wrong participant'; END IF;
 res:=teyza_registration.listing_chat('owner','google.com','owner-identity','owner@example.org','chat_list','{"asOwner":true}');
 IF res#>>'{result,threads,0,id}' IS DISTINCT FROM th THEN RAISE EXCEPTION 'Owner inbox'; END IF;
 res:=teyza_registration.listing_chat('owner','google.com','owner-identity','owner@example.org','chat_send',data||'{"messageId":"reply","message":"Yes, until 6."}');
 res:=teyza_registration.listing_chat('s','google.com','s','s@example.org','chat_read',data);
 IF res#>>'{result,messages,1,text}' IS DISTINCT FROM 'Yes, until 6.' THEN RAISE EXCEPTION 'Owner reply'; END IF;
 PERFORM teyza_registration.listing_chat('owner','google.com','owner-identity','owner@example.org','chat_block',data||'{"blocked":true}');
 res:=teyza_registration.listing_chat('s','google.com','s','s@example.org','chat_send',msg);
 IF res->>'status' IS DISTINCT FROM '403' THEN RAISE EXCEPTION 'Block not respected'; END IF;
END $$;
RESET ROLE;
