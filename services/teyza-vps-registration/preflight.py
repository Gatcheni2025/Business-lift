#!/usr/bin/env python3
"""Read-only VPS registration integration inventory; no customer rows or secrets."""
import re
import subprocess
from pathlib import Path

def cmd(args):
    return subprocess.check_output(args, text=True, timeout=30).strip()

def sql(database, query):
    return cmd(['runuser','-u','postgres','--','psql','-X','-At','-v','ON_ERROR_STOP=1','-d',database,'-c',query])

print('=== TEYZA REGISTRATION INTEGRATION READINESS ===')
for service in ['teyza-staff.service','nginx.service']:
    try:
        print(service, cmd(['systemctl','show',service,'-p','ActiveState','-p','WorkingDirectory']))
    except Exception as e:
        print(service, type(e).__name__)

root=Path(cmd(['systemctl','show','teyza-staff.service','-p','WorkingDirectory','--value']))
for name in ['gateway.cjs','registrations.cjs','auth.cjs','app.js','email.cjs','communications.cjs']:
    path=root/name
    if path.is_file():
        print(name, 'present', 'bytes='+str(path.stat().st_size))
        content=path.read_text(errors='replace')
        if name=='gateway.cjs':
            print('registration routes:', ', '.join(sorted(set(re.findall(r"/admin/registrations/[A-Za-z0-9_/-]+",content)))))
        if name=='registrations.cjs':
            print('dashboard adapter:', 'app_registration_dashboard' in content)

print('=== INDEPENDENT WEBSITE ROUTE STATUS ===')
for route in ['https://teyza.co.za/business-register.html','https://admin.teyza.co.za/admin/','https://api.teyza.co.za/health']:
    try:
        print(route,cmd(['curl','--disable','-sS','--max-time','12','-o','/dev/null','-w','%{http_code}',route]))
    except Exception as e:
        print(route,type(e).__name__)

print('=== APPLICATION / STAFF DATABASE SCHEMAS ===')
databases=sql('postgres',"SELECT datname FROM pg_database WHERE datallowconn AND NOT datistemplate AND datname IN ('teyza_stage','teyza_staff')").splitlines()
for db in databases:
    print('DATABASE:',db)
    print(sql(db,"""
      SELECT table_schema || '.' || table_name || ': ' ||
             string_agg(column_name || ':' || data_type, ', ' ORDER BY ordinal_position)
      FROM information_schema.columns
      WHERE table_schema NOT IN ('pg_catalog','information_schema')
      AND table_name ~* '(registr|account|shopper|seller|business|identity|verification|session|staff|voucher|listing|payment|consent|mail|outbox|document)'
      GROUP BY table_schema,table_name
      ORDER BY table_schema,table_name
    """))
    print('Relevant stored functions:')
    print(sql(db,"""
      SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname NOT IN ('pg_catalog','information_schema')
      AND p.proname ~* '(registr|approv|auth|session|voucher|listing|paystack|mail|consent|outbox)'
      ORDER BY n.nspname,p.proname
    """))
    if db=='teyza_staff':
        print('Existing dashboard function (review output before sharing):')
        print(sql(db,"SELECT pg_get_functiondef(to_regprocedure('teyza.app_registration_dashboard(bytea,text,integer)'))"))
print('READ-ONLY INVENTORY COMPLETE; no data or configuration changed.')
