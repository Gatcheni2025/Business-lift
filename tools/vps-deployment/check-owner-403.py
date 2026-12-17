#!/usr/bin/env python3
"""Local-only VPS diagnosis of owner status. No writes, tokens or account changes."""
import getpass
import hashlib
import json
import secrets
import subprocess
import sys
import warnings

DB = ['/usr/bin/sudo', '-u', 'postgres', '--', '/usr/bin/psql', '-X', '-w',
      '-qAt', '-v', 'ON_ERROR_STOP=1', '-h', '/var/run/postgresql', '-d', 'teyza_staff']
URL = 'https://teyza.co.za/api/registration/v1/public-evidence/final-status'
START = """BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '1s';
"""
def query(email, name):
    # User input is never passed to psql. Match only inside the local database.
    salt = secrets.token_hex(24)
    def compare(column, value):
        if not value:
            return 'false'
        digest = hashlib.sha256((salt + value.strip().lower()).encode()).hexdigest()
        return f"encode(sha256(convert_to('{salt}' || lower(btrim({column})), 'UTF8')), 'hex') = '{digest}'"
    return START + f"""
WITH input_match AS (
  SELECT o.intake_id, {compare('o.verified_email', email)} AS app_email
  FROM teyza_registration.owner_intake o
), cases AS (
  SELECT o.intake_id, coalesce(i.app_email, false) AS app_email,
    coalesce({compare("b.record#>>'{business,name}'", name)},false) AS business_name,
    coalesce({compare('c.email',email)},false) AS canonical_email,
    o.provider_id, a.consent_at IS NOT NULL AS admitted,
    f.state AS submitted, b.status AS application,
    o.canonical_owner_id = b.owner_id AS owner_matches,
    EXISTS (SELECT 1 FROM teyza.identity_links l
      WHERE l.issuer='firebase:'||o.auth_project||':'||o.provider_id
      AND l.subject=o.provider_subject AND l.account_id=b.owner_id) AS provider_link,
    o.auth_uid, o.provider_subject, o.verified_email
  FROM teyza_registration.owner_intake o
  LEFT JOIN input_match i USING(intake_id)
  LEFT JOIN teyza_registration.public_contact_admissions a USING(intake_id)
  FULL JOIN teyza_registration.public_final_submissions f USING(intake_id)
  FULL JOIN teyza_registration.applications b ON b.registration_id=f.registration_id
  LEFT JOIN teyza.accounts c ON c.id=b.owner_id
), selected AS MATERIALIZED (
  SELECT *, CASE WHEN intake_id IS NOT NULL THEN
    teyza_registration.public_final_status(auth_uid,provider_id,provider_subject,verified_email)
  END AS stored FROM cases WHERE app_email OR business_name OR canonical_email
)
SELECT jsonb_build_object(
  'matches', coalesce((SELECT jsonb_agg(jsonb_build_object(
    'ref',left(intake_id::text,8), 'appEmail',app_email, 'name',business_name,
    'accountEmail',canonical_email, 'provider',provider_id, 'admitted',admitted,
    'submission',submitted,'application',application,'sameOwner',owner_matches,
    'providerLink',provider_link,'storedStatus',stored->>'status',
    'storedState',stored#>>'{{result,state}}'
  )) FROM selected),'[]'::jsonb),
  'historyEmail',(SELECT EXISTS (
     SELECT 1 FROM jsonb_array_elements_text(
       CASE jsonb_typeof(h.data->'emails')
        WHEN 'array' THEN h.data->'emails'
        WHEN 'object' THEN (SELECT jsonb_agg(k) FROM jsonb_object_keys(h.data->'emails') AS keys(k))
        ELSE '[]'::jsonb END
     ) AS addresses(addr) WHERE {compare('addr', email)}
  ) FROM teyza_registration.legacy_review_registry h WHERE singleton),
  'historyCoverage',(SELECT coverage_accepted AND source_freeze_accepted
    FROM teyza_registration.legacy_review_registry WHERE singleton)
);
ROLLBACK;
"""

def watch(ticks=60):
    # Observe only existence of a recent call. Never display query text, parameters
    # or network addresses. Last-query sampling can miss calls or see other users.
    check = r"""
SELECT pg_stat_clear_snapshot();
SELECT EXISTS (
 SELECT 1 FROM pg_stat_activity
 WHERE datname=current_database() AND usename='teyza_public_evidence'
 AND query_start>=:'started'::timestamptz
 AND position('teyza_registration.public_final_status(' in lower(query))>0
) AS seen \gset
\if :seen
  \echo SEEN
  ROLLBACK;
  \quit
\endif
SELECT pg_sleep(0.5);
"""
    return START + r"""
SELECT clock_timestamp() AS started \gset
""" + check*ticks + "\nROLLBACK;\n\\echo NOT_OBSERVED\n"

def run(sql, timeout=25):
    result = subprocess.run(DB, input=sql, text=True, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, timeout=timeout, check=True)
    return result.stdout.strip()

def public_check():
    try:
        # Unauthenticated GET only. No redirects, no private inputs.
        r = subprocess.run(['/usr/bin/curl','--disable','--silent','--max-time','10',
                            '--output','/dev/null','--write-out','%{http_code}',
                            '--header','Accept: application/json',URL],
                            capture_output=True, text=True, timeout=12)
        return r.stdout if r.returncode==0 and r.stdout.isdigit() else 'unavailable'
    except (OSError, subprocess.TimeoutExpired):
        return 'unavailable'

def main():
    warnings.simplefilter('error', getpass.GetPassWarning)
    if not sys.stdin.isatty():
        sys.exit('Run from an interactive SSH terminal.')
    subprocess.run(['/usr/bin/sudo','-v'],check=True)
    email=getpass.getpass('Email displayed in the Teyza app (hidden): ').strip()
    if email.count('@')!=1 or len(email)>254 or any(x.isspace() for x in email):
        sys.exit('Expected a sign-in email only.')
    name=getpass.getpass('Exact registered business name (hidden, Enter to skip): ').strip()
    report=json.loads(run(query(email,name)))
    del email,name
    print('=== PRIVATE VALUES OMITTED ===')
    print(json.dumps(report,indent=2))
    named=[row for row in report['matches'] if row['name'] and row['application']=='approved']
    if len(named)>1:
        print('Multiple approved name matches. Independent owner review required.')
    elif named and named[0]['ref'] is None:
        print('Approved application outside the public intake path. Check historical ownership.')
    elif named and not named[0]['appEmail']:
        print('App email differs from the registered sign-in. Check the original provider account.')
    elif named and named[0]['storedState']=='approved':
        print('Stored approval found. Verify live login and request routing.')
    elif not report['matches'] and report['historyEmail']:
        print('Historical email only. Requires verified owner review. Do not register again.')
    elif not report['matches']:
        print('No exact current match. Check spelling and original sign-in. Ownership is unresolved.')
    print('Public GET without credentials (normally 401):',public_check())
    if input('Have the affected phone ready. Enter to watch, or s to skip: ').lower()=='s':
        return
    # The watch uses a single new, time-limited read-only connection.
    print('Tap Refresh status in the app NOW. Watching for 30 seconds.',flush=True)
    lines=run(watch(),timeout=45).splitlines()
    result=lines[-1].strip() if lines else 'UNKNOWN'
    print('VPS status query (all users):',result if result in ('SEEN','NOT_OBSERVED') else 'UNKNOWN')

if __name__=='__main__':
    try:
        main()
    except (EOFError, KeyboardInterrupt, getpass.GetPassWarning):
        sys.exit('Stopped. Use an interactive terminal with hidden input.')
    except (OSError, subprocess.SubprocessError, ValueError):
        sys.exit('Read-only check unsuccessful. Check local psql, sudo and database availability.')
