#!/usr/bin/env python3
"""Read-only production inventory for registration gateway stage 1.

Run on the existing VPS as root. Never print account rows, identity subjects,
email addresses, credentials, environment values or private evidence paths.
This script does not start services, install packages, apply migrations,
create roles, change nginx, send SMS or make payment requests.
"""
import json
import subprocess

def get(args, timeout=18):
    try:
        result=subprocess.run(args, check=True, capture_output=True, text=True, timeout=timeout)
        return result.stdout.strip()
    except (subprocess.SubprocessError, OSError):
        return None

def sql(query):
    # Explicit read-only transaction, quiet output and only fixed queries.
    return get(['runuser','-u','postgres','--','psql','-X','-qAt',
                '-v','ON_ERROR_STOP=1','-d','teyza_staff','-c',
                "BEGIN READ ONLY; SET LOCAL statement_timeout='8s'; "+query+"; ROLLBACK;"])

def scalar(query):
    result=sql(query)
    if result is None:
        return 'UNAVAILABLE'
    return result

def exists(relation):
    return scalar("SELECT (to_regclass('"+relation+"') IS NOT NULL)::text")=='true'

def http_status(host,path,method='GET'):
    args=['curl','--disable','--noproxy','*','--resolve',host+':443:127.0.0.1',
          '--silent','--max-time','10','--output','/dev/null','--write-out','%{http_code}']
    if method=='POST':
        args+=['-X','POST','-H','Content-Type: application/json','--data','{}']
    value=get(args+['https://'+host+path])
    return value if value and value.isdigit() else 'UNAVAILABLE'

def main():
    print('=== TEYZA VPS REGISTRATION GATEWAY: READ-ONLY PREFLIGHT ===',flush=True)
    staff=get(['systemctl','is-active','teyza-staff.service'])
    nginx=get(['systemctl','is-active','nginx.service'])
    print('STAFF SERVICE:',staff or 'UNAVAILABLE')
    print('NGINX SERVICE:',nginx or 'UNAVAILABLE')
    for name,host,path,method in [
      ('PUBLIC REGISTRATION ENTRY','teyza.co.za','/business-register.html','GET'),
      ('PUBLIC GATEWAY READINESS','teyza.co.za','/api/registration/v1/readiness','GET'),
      ('OWNER STATUS WITHOUT TOKEN','api.teyza.co.za','/v1/owner-registration-status','GET'),
      ('DIRECTORY API HEALTH','api.teyza.co.za','/health','GET'),
      ('ADMIN PORTAL','admin.teyza.co.za','/admin/','GET'),
      ('ADMIN VERIFICATION UI','admin.teyza.co.za','/admin/staff-v72-verification.js','GET'),
      ('ADMIN VERIFICATION LIST WITHOUT SESSION','admin.teyza.co.za','/admin/registrations/verification/list','POST'),
      ('ADMIN VERIFICATION DETAIL WITHOUT SESSION','admin.teyza.co.za','/admin/registrations/verification/detail','POST')]:
        print(name+':',http_status(host,path,method))
    tables=['applications','private_evidence','review_audit','approved_claims','consumed_vouchers','outbox']
    present=[t for t in tables if exists('teyza_registration.'+t)]
    print('REGISTRATION TABLES:',str(len(present))+'/'+str(len(tables)))
    if 'applications' in present:
        print('APPLICATIONS TOTAL:',scalar('SELECT count(*) FROM teyza_registration.applications'))
        counts=scalar("SELECT COALESCE(json_object_agg(status,n),'{}'::json)::text FROM (SELECT status,count(*) AS n FROM teyza_registration.applications GROUP BY status) s")
        if counts!='UNAVAILABLE':
            try:
                data=json.loads(counts)
                for status in ('draft','pending_review','approved','needs_correction','rejected'):
                    print('APPLICATIONS '+status.upper()+':',int(data.get(status,0)))
            except (TypeError, ValueError):
                print('APPLICATION STATUS COUNTS: UNAVAILABLE')
    if exists('teyza.identity_links'):
        for provider in ('google.com','apple.com','facebook.com'):
            print('RECONCILED '+provider.upper()+' LINKS:',scalar(
                "SELECT count(*) FROM teyza.identity_links WHERE issuer='firebase:business-lift-3c19c:"+provider+"'"))
    else:
        print('IDENTITY LINK TABLE: UNAVAILABLE')
    if exists('teyza.app_registration_feed'):
        print('HISTORICAL FEED CONNECTED:',scalar(
            "SELECT CASE WHEN count(*)=1 AND bool_and(connected) THEN 'true' ELSE 'false' END FROM teyza.app_registration_feed"))
    else:
        print('HISTORICAL FEED CONNECTED: UNAVAILABLE')
    if exists('teyza.app_business_registrations'):
        print('HISTORICAL FEED REGISTRATIONS:',scalar('SELECT count(*) FROM teyza.app_business_registrations'))
    print('ADMIN QUEUE FUNCTION:',scalar("SELECT (to_regprocedure('teyza_registration.admin_queue(bytea,text,integer)') IS NOT NULL)::text"))
    print('ADMIN DETAIL FUNCTION:',scalar("SELECT (to_regprocedure('teyza_registration.admin_detail(bytea,text)') IS NOT NULL)::text"))
    for table in ('applications','private_evidence'):
        if table in present:
            print('STAFF DIRECT '+table.upper()+' READ:',scalar(
                "SELECT has_table_privilege('teyza_staff_app','teyza_registration."+table+"','SELECT')::text"))
    print('DEDICATED REGISTRATION READ ROLE:',scalar(
        "SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_registration_reader')::text"))
    print('LOOPBACK GATEWAY PORT 8789:', 'LISTENING' if get(['ss','-H','-ltn','sport = :8789']) else 'NOT OBSERVED')
    print('READ-ONLY PREFLIGHT COMPLETE. No production changes or provider sends.')

if __name__=='__main__':
    main()
