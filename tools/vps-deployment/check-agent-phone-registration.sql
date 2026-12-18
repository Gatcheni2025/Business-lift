\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT table_name,column_name,data_type,is_nullable
FROM information_schema.columns
WHERE table_schema='teyza_registration'
AND table_name IN ('owner_intake','public_contact_admissions','public_final_submissions','memberships','membership_attempts')
AND column_name IN ('auth_uid','provider_id','provider_subject','verified_email','intake_id','state','tier','cycle','approved_at','zero_verified_at','authorization_box','cancelled_at','cents','registration_id')
ORDER BY table_name,ordinal_position;
SELECT c.conname,pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
WHERE n.nspname='teyza_registration' AND t.relname='owner_intake' AND c.contype IN ('c','u');
SELECT proname,pg_get_function_identity_arguments(p.oid) AS arguments
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='teyza_registration' AND (proname LIKE 'public%intake%' OR proname LIKE 'public%phone%' OR proname LIKE 'public%final%' OR proname LIKE '%membership%' OR proname LIKE 'public%contact%')
ORDER BY proname;
ROLLBACK;
