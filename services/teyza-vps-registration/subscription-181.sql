-- Staged only. Do not apply to the pilot or copy a pilot card into this table.
-- The activated service needs a separate owner-approved paid mandate and current approval.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE SCHEMA subscription181;
REVOKE ALL ON SCHEMA subscription181 FROM PUBLIC;
CREATE TABLE subscription181.control(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton), certified_at timestamptz,
 enabled boolean NOT NULL DEFAULT false CHECK(NOT enabled OR certified_at IS NOT NULL));
INSERT INTO subscription181.control DEFAULT VALUES;
CREATE TABLE subscription181.mandates(
 intake uuid PRIMARY KEY, uid text NOT NULL UNIQUE, agent_uid text NOT NULL, registration_id text NOT NULL UNIQUE,
 setup uuid NOT NULL UNIQUE, domain text NOT NULL CHECK(domain IN ('test','live')),
 terms text NOT NULL CHECK(terms='za-agent-181-72h-99-recurring-v1'), email text NOT NULL CHECK(email=lower(email) AND position('@' in email)>1),
 consented_at timestamptz NOT NULL, authorised_at timestamptz NOT NULL, approved_at timestamptz NOT NULL,
 authorization_box text NOT NULL CHECK(length(authorization_box) BETWEEN 40 AND 2048),
 CHECK(consented_at<=authorised_at AND authorised_at<=approved_at),
 approved boolean NOT NULL DEFAULT false,
 cancelled_at timestamptz, cycle integer NOT NULL DEFAULT 0 CHECK(cycle>=0), suspended boolean NOT NULL DEFAULT false
);
CREATE TABLE subscription181.attempts(
 reference text PRIMARY KEY CHECK(reference~'^TZ181-[a-f0-9]{32}$'),intake uuid NOT NULL REFERENCES subscription181.mandates,
 cycle integer NOT NULL, due_at timestamptz NOT NULL, started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','confirmed','failed')),
 transaction_id text UNIQUE, paid_at timestamptz, UNIQUE(intake,cycle),CHECK(started_at>=due_at));
CREATE VIEW subscription181.sales AS
 SELECT m.agent_uid,a.intake,a.reference,a.paid_at FROM subscription181.attempts a
 JOIN subscription181.mandates m USING(intake) WHERE a.state='confirmed' AND a.cycle=0 AND m.domain='live';
CREATE FUNCTION subscription181.due(approval timestamptz,n integer) RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT (((approval+interval '72 hours') AT TIME ZONE 'Africa/Johannesburg')+make_interval(months=>n)) AT TIME ZONE 'Africa/Johannesburg'
$$;
CREATE FUNCTION subscription181.reserve(environment text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE m subscription181.mandates%ROWTYPE; ref text; deadline timestamptz;
BEGIN
 IF environment NOT IN ('live','test') OR NOT EXISTS(SELECT FROM subscription181.control WHERE enabled AND certified_at<=clock_timestamp()) THEN RETURN NULL; END IF;
 SELECT x.* INTO m FROM subscription181.mandates x WHERE x.approved AND x.domain=environment AND NOT x.suspended AND x.cancelled_at IS NULL
 AND subscription181.due(x.approved_at,x.cycle)<=clock_timestamp()
 AND NOT EXISTS(SELECT FROM subscription181.attempts a WHERE a.intake=x.intake AND a.cycle=x.cycle)
 ORDER BY subscription181.due(x.approved_at,x.cycle) LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 deadline:=subscription181.due(m.approved_at,m.cycle);
 IF deadline<clock_timestamp()-interval '24 hours' THEN
  UPDATE subscription181.mandates SET suspended=true WHERE intake=m.intake;
  RETURN NULL;
 END IF;
 ref:='TZ181-'||replace(gen_random_uuid()::text,'-','');
 INSERT INTO subscription181.attempts(reference,intake,cycle,due_at) VALUES(ref,m.intake,m.cycle,deadline);
 RETURN jsonb_build_object('reference',ref,'setup',m.setup,'box',m.authorization_box,'email',m.email,'domain',m.domain);
END $$;
CREATE FUNCTION subscription181.settle(ref text,tx text,paid timestamptz,successful boolean) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE a subscription181.attempts%ROWTYPE;
BEGIN
 SELECT * INTO a FROM subscription181.attempts WHERE reference=ref AND state='pending' FOR UPDATE;
 IF NOT FOUND OR successful IS NULL OR (successful AND (tx IS NULL OR tx!~'^[1-9][0-9]*$' OR paid IS NULL OR paid<a.due_at OR paid>clock_timestamp()+interval '30 seconds')) THEN RETURN false; END IF;
 UPDATE subscription181.mandates SET suspended=NOT successful,cycle=cycle+CASE WHEN successful THEN 1 ELSE 0 END WHERE intake=a.intake AND cycle=a.cycle;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE subscription181.attempts SET state=CASE WHEN successful THEN 'confirmed' ELSE 'failed' END,transaction_id=tx,paid_at=paid WHERE reference=ref;
 RETURN true;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA subscription181 FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA subscription181 FROM PUBLIC;
COMMIT;
