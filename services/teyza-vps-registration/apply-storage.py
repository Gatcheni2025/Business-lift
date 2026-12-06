#!/usr/bin/env python3
"""Apply or transactionally dry-run the additive registration schema.

Receives SQL on standard input only from an explicitly pinned, reviewed commit.
This tool is intentionally not an application/website deployment.
"""
import argparse, hashlib, subprocess, sys

parser=argparse.ArgumentParser()
parser.add_argument('--apply',action='store_true')
parser.add_argument('--expected-sha256',required=True)
args=parser.parse_args()
sql=sys.stdin.buffer.read()
if not sql or hashlib.sha256(sql).hexdigest()!=args.expected_sha256.lower():
    raise SystemExit('Migration checksum mismatch. No change made.')
if b'CREATE SCHEMA teyza_registration;' not in sql:
    raise SystemExit('Unexpected migration.')
cmd=['runuser','-u','postgres','--','psql','-X','-v','ON_ERROR_STOP=1','-d','teyza_staff']
# The entire migration is executed atomically. Dry run always rolls back.
script=b'BEGIN;\n'+sql+b'\n'+(b'COMMIT;\n' if args.apply else b'ROLLBACK;\n')
subprocess.run(cmd,input=script,check=True)
print('REGISTRATION STORAGE INSTALLED; PROVIDERS AND STAFF GATEWAY NOT CONNECTED' if args.apply else 'REGISTRATION SCHEMA VALIDATED; ALL CHANGES ROLLED BACK',flush=True)
