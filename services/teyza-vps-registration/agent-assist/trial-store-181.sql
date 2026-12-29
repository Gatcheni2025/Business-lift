BEGIN;
DO $$ BEGIN
 IF current_database() <> 'teyza_trial_181_test' THEN RAISE EXCEPTION 'Isolated test database required'; END IF;
END $$;
CREATE SCHEMA trial181;
REVOKE ALL ON SCHEMA trial181 FROM PUBLIC;
CREATE TABLE trial181.ledger(
 intake uuid PRIMARY KEY,
 payload jsonb NOT NULL DEFAULT '{}'::jsonb,
 CHECK (jsonb_typeof(payload)='object' AND octet_length(payload::text)<16384),
 CHECK (payload='{}' OR (payload->>'id'=intake::text AND payload ? 'state')),
 CHECK (NOT (payload ? 'sale') OR (payload->>'state'='paid' AND payload->'sale'->>'reference'=payload->>'reference'))
);
CREATE UNIQUE INDEX single_setup ON trial181.ledger((payload->>'setup'));
CREATE UNIQUE INDEX single_payment ON trial181.ledger((payload->>'reference'));
CREATE UNIQUE INDEX single_trial_owner ON trial181.ledger((payload->>'uid'));
REVOKE ALL ON trial181.ledger FROM PUBLIC;
COMMIT;
