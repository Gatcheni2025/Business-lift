#!/usr/bin/env python3
"""Read-only final integration inventory, no owner records or secret values.
Candidate DDL is verified by a single rolled-back transaction.
"""
import argparse, hashlib, io, json, os, re, stat, subprocess, sys, zipfile
from pathlib import Path

P='services/teyza-vps-registration/'
MIGRATIONS=[P+'016_real_business_attestation.sql',P+'017_public_contact_admission.sql',P+'018_public_evidence_integration.sql']
SOCKET='/run/teyza-real-registration/gateway.sock'
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=45):
    p=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(Path(str(args[0])).name+' check failed (exit '+str(p.returncode)+')')
    return p.stdout.decode().strip()
def sql(q,readonly=True):
    query=("BEGIN READ ONLY;\n"+q+"\nROLLBACK;\n") if readonly else q
    return run(['runuser','-u','postgres','--','psql','-X','-qAt','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],query.encode(),90)
def load(path,digest):
    with Path(path).open('rb') as f:b=f.read(2_000_001)
    need(len(b)<=2_000_000 and re.fullmatch('[0-9a-f]{64}',digest) and hashlib.sha256(b).hexdigest()==digest,'Migration archive checksum mismatch')
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        entries=z.infolist();allowed={str(x)+'/' for p in MIGRATIONS for x in Path(p).parents if str(x)!='.'}
        files=[x for x in entries if not x.is_dir()]
        need(len({x.filename for x in entries})==len(entries) and all(x.filename in allowed and x.file_size==0 for x in entries if x.is_dir()),'Unexpected archive directories')
        need(len(files)==len(MIGRATIONS) and {x.filename for x in files}==set(MIGRATIONS) and all(x.file_size<250000 and stat.S_IFMT(x.external_attr>>16) in (0,stat.S_IFREG) for x in files),'Unexpected migration files')
        return [z.read(p).decode() for p in MIGRATIONS]
def schema_state():
    raw=sql("""SELECT json_build_object(
    'attestation',to_regclass('teyza_registration.real_business_attestations') IS NOT NULL,
    'publicContact',to_regclass('teyza_registration.public_contact_admissions') IS NOT NULL,
    'publicEvidence',to_regprocedure('teyza_registration.public_real_evidence_context(text,text,text,text)') IS NOT NULL,
    'contactRole',EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_public_contact'),
    'evidenceRole',EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_public_evidence'))::text;""")
    return json.loads(raw)
def status(host,route,method='GET'):
    args=['curl','--disable','--noproxy','*','--resolve',host+':443:127.0.0.1','-sS','--max-time','8','-o','/dev/null','-w','%{http_code}']
    if method=='POST':args+=['-X','POST','-H','Content-Type: application/json','--data','{}']
    return int(run(args+['https://'+host+route],timeout=12))
def inventory():
    # Only metadata names, types, constraints (types and column names only),
    # not defaults, SQL definitions, service environments, records or secrets.
    base="""table_schema IN ('teyza','teyza_registration') AND
      table_name ~* '(voucher|bill|pay|entitlement|subscription|membership|credit|registration|business|directory|publication|listing|merchant|outbox|account|identity)'"""
    print('=== VPS TABLE / COLUMN CONTRACTS (METADATA ONLY) ===',flush=True)
    print(sql("SELECT table_schema||'.'||table_name||' | '||string_agg(column_name||':'||data_type||CASE WHEN is_nullable='NO' THEN ' NOT NULL' ELSE '' END,', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE "+base+" GROUP BY table_schema,table_name ORDER BY 1;") or '(none)',flush=True)
    print('=== VPS PRIMARY / UNIQUE / FOREIGN KEY COLUMN CONTRACTS ===',flush=True)
    print(sql("SELECT tc.table_schema||'.'||tc.table_name||' | '||tc.constraint_type||' | '||coalesce(string_agg(k.column_name,', ' ORDER BY k.ordinal_position),'') FROM information_schema.table_constraints tc LEFT JOIN information_schema.key_column_usage k ON (k.constraint_catalog,k.constraint_schema,k.constraint_name,k.table_schema,k.table_name)=(tc.constraint_catalog,tc.constraint_schema,tc.constraint_name,tc.table_schema,tc.table_name) WHERE tc.table_schema IN ('teyza','teyza_registration') AND tc.table_name ~* '(voucher|bill|pay|entitlement|subscription|membership|credit|registration|business|directory|publication|listing|merchant)' AND tc.constraint_type IN ('PRIMARY KEY','UNIQUE','FOREIGN KEY') GROUP BY tc.table_schema,tc.table_name,tc.constraint_type,tc.constraint_name ORDER BY 1;") or '(none)',flush=True)
    print('=== VPS FUNCTION SIGNATURES (NO IMPLEMENTATION OR DATA) ===',flush=True)
    print(sql("""SELECT n.nspname||'.'||p.proname||'('||pg_catalog.oidvectortypes(p.proargtypes)||')' FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('teyza','teyza_registration') AND p.proname ~* '(voucher|bill|pay|entitlement|subscription|membership|credit|registration|publication|listing|merchant|owner_status)' ORDER BY 1;""") or '(none)',flush=True)
    print('=== VPS PROVIDER / PUBLICATION SERVICE UNITS (NAMES ONLY) ===',flush=True)
    units=run(['systemctl','list-unit-files','--type=service','--no-legend','--no-pager'])
    for line in units.splitlines():
        fields=line.split()
        if fields and re.search(r'teyza.*(pay|bill|voucher|registration|directory|mobile|publication|staff)',fields[0],re.I):
            print(fields[0],fields[1] if len(fields)>1 else '',flush=True)
def main():
    ap=argparse.ArgumentParser();ap.add_argument('archive');ap.add_argument('--sha256',required=True);a=ap.parse_args()
    need(os.geteuid()==0,'Sudo required')
    sources=load(a.archive,a.sha256)
    for name in ('teyza-real-registration.service','teyza-real-evidence-worker.socket','teyza-identity-pilot.service','teyza-staff.service','nginx.service'):
        need(run(['systemctl','is-active',name])=='active','Required service inactive: '+name)
    health=json.loads(run(['curl','--disable','--noproxy','*','--unix-socket',SOCKET,'-fsS','--max-time','6','http://localhost/health']))
    need(health.get('storageReady') is True and all(health.get(x) is False for x in ('privateCaptureEnabled','adminReviewEnabled','publicRegistrationEnabled','paymentsEnabled')),'Expected locked real gateway not verified')
    print('LOCKED VPS STORAGE / SCANNER / STAFF SERVICES: VERIFIED',flush=True)
    for host,route,method,expected in (
      ('teyza.co.za','/business-registration-real.html','GET',200),
      ('teyza.co.za','/api/registration/v1/public-intake/readiness','GET',503),
      ('teyza.co.za','/api/registration/v1/public-evidence/entry-readiness','GET',503),
      ('teyza.co.za','/api/registration/v1/draft','POST',503),
      ('admin.teyza.co.za','/admin/','GET',200),
      ('api.teyza.co.za','/health','GET',200)):
        need(status(host,route,method)==expected,'Unexpected route status: '+host+route)
    print('EXISTING WEBSITE / ADMIN / DIRECTORY / CLOSED PUBLIC ROUTES: VERIFIED',flush=True)
    before=schema_state()
    need(before=={'attestation':False,'publicContact':False,'publicEvidence':False,'contactRole':False,'evidenceRole':False},'Migration state differs from staged installation; inspect before proceeding')
    sql("BEGIN;\nSET LOCAL lock_timeout='3s';\nSET LOCAL statement_timeout='30s';\n"+'\n'.join(sources)+"\nROLLBACK;\n",False)
    need(schema_state()==before,'Unexpected migration persistence')
    print('COMBINED MIGRATIONS 016 / 017 / 018: DRY RUN PASSED AND ROLLED BACK',flush=True)
    inventory()
    print('COMBINED RELEASE PREFLIGHT: COMPLETE; NO DATA, BILLING, ROUTES OR SERVICE SETTINGS CHANGED',flush=True)
    print('FINAL APPROVAL / VOUCHER / PAYSTACK / PUBLICATION: NOT ACTIVATED',flush=True)
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError,zipfile.BadZipFile) as e:
        raise SystemExit(str(e) if type(e) is RuntimeError else type(e).__name__)
