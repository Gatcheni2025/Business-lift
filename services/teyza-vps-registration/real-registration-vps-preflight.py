#!/usr/bin/env python3
"""Production readiness check; no actual owner data, secrets or configuration."""
import argparse,hashlib,io,json,os,re,subprocess,sys,zipfile
from pathlib import Path
P='services/teyza-vps-registration/'
def need(value,message):
    if not value:raise RuntimeError(message)
def run(args,data=None,timeout=45):
    result=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    if result.returncode:raise RuntimeError('Check failed: '+str(args[0]))
    return result.stdout.decode().strip()
def sql(query):
    return run(['runuser','-u','postgres','--','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],query.encode(),90)
def main():
    p=argparse.ArgumentParser()
    p.add_argument('archive',type=Path);p.add_argument('--sha256',required=True)
    a=p.parse_args()
    with a.archive.open('rb') as stream:raw=stream.read(1_000_001)
    need(len(raw)<=1_000_000 and hashlib.sha256(raw).hexdigest()==a.sha256,'Archive hash mismatch')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        files=[x for x in z.infolist() if not x.is_dir()]
        expected={P+'014_real_evidence_review.sql',P+'pilot-evidence-image.py'}
        need(len(files)==2 and {x.filename for x in files}==expected and all(x.file_size<100000 for x in files),'Unexpected release archive')
        migration=z.read(P+'014_real_evidence_review.sql').decode()
        worker=z.read(P+'pilot-evidence-image.py')
    for service in ('teyza-identity-pilot.service','teyza-evidence-pilot.service','teyza-evidence-pilot-cleanup.timer','nginx.service','clamav-daemon.service','clamav-freshclam.service'):
        need(run(['systemctl','is-active',service])=='active',service+' not active')
    print('EXISTING PRIVATE PILOT / SCANNER / RETENTION SERVICES: ACTIVE',flush=True)
    need(sql("SELECT (to_regclass('teyza_registration.real_capture_permits') IS NULL AND to_regclass('teyza_registration.real_evidence_assets') IS NULL)::text;")=='true','Real evidence schema already present; inspect before applying')
    print('REAL EVIDENCE SCHEMA: NOT INSTALLED',flush=True)
    # No migration grants and no COMMIT. Set a short lock timeout and roll
    # back the transactional DDL even on a normal success.
    sql("BEGIN;\nSET LOCAL lock_timeout='3s';\nSET LOCAL statement_timeout='20s';\n"+migration+"\nROLLBACK;")
    need(sql("SELECT (to_regclass('teyza_registration.real_capture_permits') IS NULL)::text;")=='true','Unexpected schema persistence')
    print('REAL EVIDENCE MIGRATION / LIVE SCHEMA DRY RUN: PASSED AND ROLLED BACK',flush=True)
    ns={'__name__':'preflight_image'};exec(compile(worker,'verified-image-worker','exec'),ns)
    from PIL import Image
    sample=io.BytesIO();Image.new('RGB',(640,480),'white').save(sample,format='PNG')
    normalized=ns['normalize'](sample.getvalue(),'image/png',lambda b:ns['scan_local']('/run/clamav/clamd.ctl',b))
    need(normalized.startswith(b'\xff\xd8\xff'),'Normalization failed')
    print('SCANNER SIGNATURE FRESHNESS / SYNTHETIC SCAN / NORMALIZATION: PASSED',flush=True)
    totals=sql("SELECT count(*) FROM teyza_registration.owner_intake WHERE state='pending_identity_review';")
    need(totals.isdigit(),'Unexpected identity inventory')
    print('PENDING IDENTITY INTAKE COUNT: '+totals)
    # Report only table/column names related to billing, never rows or secrets.
    print('VPS VOUCHER AND PAYMENT SCHEMA INVENTORY:')
    print(sql("SELECT table_schema||'.'||table_name FROM information_schema.tables WHERE table_schema IN ('teyza','teyza_registration') AND (table_name ILIKE '%voucher%' OR table_name ILIKE '%billing%' OR table_name ILIKE '%payment%' OR table_name ILIKE '%entitlement%') ORDER BY 1;") or '(none)')
    print('PREFLIGHT PASSED. No production records, services or billing settings changed.',flush=True)
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError,zipfile.BadZipFile) as exc:
        print('PREFLIGHT STOPPED: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True);sys.exit(1)
