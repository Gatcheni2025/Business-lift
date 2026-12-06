#!/usr/bin/env python3
"""One-off synthetic acceptance: no live routes, data, credentials or services
are changed. Read the live database schema only; restore it into an empty,
restricted disposable database, test there, then drop that database.
"""
import argparse
import hashlib
import io
import os
from pathlib import Path
import re
import secrets
import shutil
import stat
import subprocess
import tempfile
import zipfile

P='services/teyza-vps-registration/'
MIGRATION=P+'011_pilot_evidence_location.sql'
SELF=P+'run-evidence-location-vps-acceptance.py'
FILES={SELF,MIGRATION,P+'evidence-location-vps-acceptance.cjs',
 P+'pilot-evidence-image.py',P+'pilot-evidence-location.cjs',P+'pilot-evidence-crypto.cjs',
 P+'directory-claim.cjs',P+'registration-policy.cjs','services/teyza-mobile-v39/business-types.js'}
BASE_ENV={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LC_ALL':'C','TZ':'UTC'}
SOCKET='/run/clamav/clamd.ctl'
PGSOCKET='/var/run/postgresql'

def need(ok,message):
    if not ok:raise RuntimeError(message)

def load(bundle,digest):
    need(bundle.is_file() and bundle.stat().st_size<1_000_000,'Invalid acceptance archive')
    need(re.fullmatch(r'[a-f0-9]{64}',digest) is not None and hashlib.sha256(bundle.read_bytes()).hexdigest()==digest,'Archive checksum mismatch')
    with zipfile.ZipFile(bundle) as z:
        entries=[x for x in z.infolist() if not x.is_dir()]
        need(len(entries)==len(FILES) and {x.filename for x in entries}==FILES,'Unexpected archive contents')
        need(all(x.file_size<300_000 for x in entries),'Unexpected archive member size')
        return {n:z.read(n) for n in FILES}

def run(args,stage,data=None,timeout=60,env=None):
    result=subprocess.run([str(a) for a in args],input=data,stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE,env=env or BASE_ENV,timeout=timeout)
    if result.returncode:
        if stage=='Evidence and directory acceptance':
            for line in result.stdout.decode('utf-8','replace').splitlines():
                if re.fullmatch(r'[A-Z0-9 /:;_().-]{1,160}',line):
                    print(line,flush=True)
            for line in result.stderr.decode('utf-8','replace').splitlines():
                if re.fullmatch(r'(?:ACCEPTANCE FAILED AT: [A-Z0-9 /:;_().-]{1,110}|DIRECTORY HTTP STATUS: [0-9]{3} CATEGORY (?:SPAZA|VARIETY|WHOLESALE)|SERVICE ERROR STATUS: [0-9]{3}|DATABASE ERROR CODE: [0-9A-Z]{5}|ASSERTION FAILED: [A-Z0-9 /:;_().-]{1,110})',line):
                    print(line,flush=True)
        elif stage.startswith('Isolated scanner for '):
            for line in result.stderr.decode('utf-8','replace').splitlines():
                if line in ('SCANNER_UNAVAILABLE','SCANNER_SIGNATURES_UNAVAILABLE','FILE_REJECTED','IMAGE_INVALID','EVIDENCE_WORKER_UNAVAILABLE'):
                    print('WORKER: '+line,flush=True)
        raise RuntimeError(stage+' failed (exit '+str(result.returncode)+')')
    return result.stdout

def postgres(args,stage,data=None,timeout=60):
    return run(['runuser','-u','postgres','--','env','-i','PATH=/usr/sbin:/usr/bin:/sbin:/bin',
                'LC_ALL=C','TZ=UTC',*args],stage,data,timeout)

def psql(database,sql,stage):
    return postgres(['psql','-X','-qAt','-v','ON_ERROR_STOP=1','-h',PGSOCKET,'-U','postgres','-d',database,'-f','-'],
                    stage,sql.encode(),90).decode().strip()

def migration_for_sandbox(source,database):
    # Change ONLY the deployment database guard for the disposable clone.
    # The actual migration remains byte-for-byte unchanged in GitHub.
    need(re.fullmatch(r'teyza_evidence_accept_[0-9a-f]{16}',database) is not None,'Invalid sandbox database')
    text=source.decode('utf-8')
    old="current_database()<>'teyza_staff'"
    need(text.count(old)==1,'Unexpected migration guard')
    return text.replace(old,"current_database()<>'"+database+"'",1)

def unpack(source,folder):
    for name,data in source.items():
        target=folder/name;target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(data);target.chmod(0o644)
    for root,dirs,files in os.walk(folder):
        Path(root).chmod(0o755)

def smoke(source,folder,node=None):
    # CI installs Node in a tool-cache outside the deliberately restricted
    # subprocess PATH. Resolve the executable before sanitizing the child env.
    node=Path(node or shutil.which('node') or '/nonexistent/node').resolve()
    need(node.is_file() and os.access(node,os.X_OK),'Node runtime not found')
    for name in FILES:
        f=folder/name
        if f.suffix in ('.cjs','.js'):run([node,'--check',f],'Node source check')
        if f.suffix=='.py':compile(f.read_bytes(),str(f),'exec')
    migration_for_sandbox(source[MIGRATION],'teyza_evidence_accept_'+'0'*16)
    run([node,'-e',"if(typeof require(process.argv[1]).createEvidenceLocation!=='function')process.exit(1)",folder/P/'pilot-evidence-location.cjs'],'Candidate module graph')
    print('ACCEPTANCE ARCHIVE / MODULE GRAPH: PASSED',flush=True)

def isolated_samples(folder):
    from PIL import Image,ImageDraw
    need(stat.S_ISSOCK(Path(SOCKET).stat().st_mode),'Local scanner socket missing')
    config=Path('/etc/clamav/clamd.conf').read_text()
    need(not any(x.strip().split()[:1]==['TCPSocket'] for x in config.splitlines()),'Unexpected TCP scanner configuration')
    fixtures=folder/'fixtures';fixtures.mkdir(mode=0o755)
    worker=folder/P/'pilot-evidence-image.py'
    for slot,color in [('selfie','#b9dace'),('frontage','#e2d6b6'),('legal','#c4d8e7')]:
        image=Image.new('RGB',(640,480),color)
        ImageDraw.Draw(image).text((35,40),'TEYZA SYNTHETIC TEST - '+slot.upper(),fill='black')
        buffer=io.BytesIO();image.save(buffer,format='PNG');raw=buffer.getvalue()
        (fixtures/(slot+'.png')).write_bytes(raw)
        cmd=['systemd-run','--quiet','--wait','--pipe','--collect',
             '--property=DynamicUser=yes','--property=SupplementaryGroups=clamav',
             '--property=NoNewPrivileges=yes','--property=PrivateNetwork=yes',
             '--property=RestrictAddressFamilies=AF_UNIX','--property=ProtectSystem=strict',
             '--property=ProtectHome=yes','--property=PrivateTmp=yes',
             '--property=ProtectKernelTunables=yes','--property=ProtectKernelModules=yes',
             '--property=ProtectControlGroups=yes','--property=CapabilityBoundingSet=',
             '--property=MemoryMax=768M','--property=TasksMax=32','--property=RuntimeMaxSec=75',
             '--property=UMask=0077','/usr/bin/python3','-I',worker,'--mime','image/png','--clamd-socket',SOCKET]
        normalized=run(cmd,'Isolated scanner for '+slot,raw,90)
        need(0<len(normalized)<=10*1024*1024,'Unexpected normalized image size')
        with Image.open(io.BytesIO(normalized)) as out:
            out.load()
            need(out.format=='JPEG' and out.size==(640,480) and len(out.getexif())==0,'Unexpected normalized image')
        (fixtures/(slot+'.jpg')).write_bytes(normalized)
        print('ISOLATED '+slot.upper()+' SCAN / NORMALIZATION: PASSED',flush=True)
    for file in fixtures.iterdir():file.chmod(0o644)
    return fixtures

def acceptance(source,folder):
    need(os.geteuid()==0,'Run acceptance with sudo')
    for service in ('teyza-identity-pilot.service','teyza-staff.service','nginx.service','clamav-daemon.service','clamav-freshclam.service'):
        need(run(['systemctl','is-active',service],'Service readiness').strip()==b'active','Required service not active: '+service)
    pid=run(['systemctl','show','teyza-identity-pilot.service','-p','MainPID','--value'],'Pilot PID').decode().strip()
    need(pid.isdigit() and int(pid)>1,'Pilot PID unavailable')
    node=Path(os.readlink('/proc/'+pid+'/exe'));need(node.is_file(),'Existing Node runtime unavailable')
    staff=Path(run(['systemctl','show','teyza-staff.service','-p','WorkingDirectory','--value'],'Staff runtime path').decode().strip())
    modules=staff/'node_modules'
    need(staff.is_absolute() and (modules/'pg'/'package.json').is_file(),'Existing PostgreSQL Node adapter unavailable')
    smoke(source,folder,node)
    fixtures=isolated_samples(folder)
    # Only schema definitions are copied. No application, phone, identity or
    # business rows are exported. No live migration is attempted.
    database='teyza_evidence_accept_'+secrets.token_hex(8)
    created=False
    try:
        postgres(['createdb','-h',PGSOCKET,'-U','postgres','-T','template0',database],'Create disposable database')
        created=True
        psql('postgres','REVOKE ALL ON DATABASE '+database+' FROM PUBLIC;','Restrict disposable database')
        dump=postgres(['pg_dump','-h',PGSOCKET,'-U','postgres','--schema-only','--no-owner',
                       '--schema=teyza','--schema=teyza_registration','--no-publications','--no-subscriptions','--no-security-labels','--lock-wait-timeout=3s','teyza_staff'],
                      'Read production schema only',timeout=90)
        need(0<len(dump)<20_000_000,'Unexpected schema dump size')
        postgres(['psql','-X','-q','-v','ON_ERROR_STOP=1','-h',PGSOCKET,'-U','postgres','-d',database,'-f','-'],
                 'Restore schema in disposable database',dump,120)
        psql(database,'BEGIN;\n'+migration_for_sandbox(source[MIGRATION],database)+'\nCOMMIT;','Apply candidate migration only in disposable database')
        print('SCHEMA-ONLY DISPOSABLE DATABASE: READY (NO LIVE ROWS COPIED)',flush=True)
        output=run(['runuser','-u','postgres','--','env','-i','PATH=/usr/bin:/bin','LC_ALL=C','TZ=UTC',
                    'NODE_PATH='+str(modules),'TEYZA_ACCEPTANCE_DB='+database,'TEYZA_ACCEPTANCE_FIXTURES='+str(fixtures),
                    node,folder/P/'evidence-location-vps-acceptance.cjs'],'Evidence and directory acceptance',timeout=100)
        print(output.decode().strip(),flush=True)
    finally:
        if created:
            postgres(['dropdb','-h',PGSOCKET,'-U','postgres','--force',database],'Remove disposable database',timeout=45)
            print('DISPOSABLE DATABASE: REMOVED',flush=True)
    for service in ('teyza-identity-pilot.service','teyza-staff.service','nginx.service'):
        need(run(['systemctl','is-active',service],'Service postcheck').strip()==b'active','Existing service not active: '+service)
    print('LIVE REGISTRATION / ADMIN / NGINX: UNCHANGED',flush=True)
    print('COMBINED SYNTHETIC EVIDENCE AND LOCATION ACCEPTANCE: PASSED',flush=True)

def main():
    parser=argparse.ArgumentParser();parser.add_argument('bundle',type=Path)
    parser.add_argument('--expected-sha256',required=True);parser.add_argument('--check-bundle',action='store_true')
    args=parser.parse_args();source=load(args.bundle,args.expected_sha256.lower())
    parent=None if args.check_bundle else '/run'
    with tempfile.TemporaryDirectory(prefix='teyza-evidence-accept-',dir=parent) as work:
        folder=Path(work);unpack(source,folder)
        if args.check_bundle:smoke(source,folder)
        else:acceptance(source,folder)

if __name__=='__main__':
    try:main()
    except (RuntimeError,subprocess.TimeoutExpired,OSError) as exc:
        print('ACCEPTANCE STOPPED: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True)
        raise SystemExit(1)
