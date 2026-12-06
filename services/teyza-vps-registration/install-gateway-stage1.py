#!/usr/bin/env python3
"""Install only the already-tested loopback registration read service.

The input is a SHA-256-checked archive from a pinned release commit.
No public proxy, staff service, historical data or provider billing changes.
Reuse the installed Node/pg runtime without changing its permissions.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import zipfile

ROLE='teyza_registration_reader'
SERVICE='teyza-registration-stage1.service'
ROOT=Path('/opt/teyza-registration-stage1')
UNIT=Path('/etc/systemd/system')/SERVICE
PREFIX='services/teyza-vps-registration/'
SOURCE_FILES=tuple(PREFIX+n for n in ('registration-gateway.cjs','registration-store.cjs','registration-policy.cjs','owner-auth-compat.cjs'))+('services/teyza-mobile-v39/business-types.js',)
GATEWAY_SOURCE=PREFIX+'registration-gateway.cjs'
FIREBASE_SOURCE='web/app-first/public/js/registration-firebase.mjs'
DB_URL='postgresql://'+ROLE+'@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql'

def run(args, *, data=None, cwd=None, timeout=30):
    result=subprocess.run([str(a) for a in args],input=data,text=True,cwd=cwd,
                          capture_output=True,timeout=timeout)
    if result.returncode:
        raise RuntimeError(str(args[0])+' command failed')
    return result.stdout.strip()

def sql(statement):
    return run(['runuser','-u','postgres','--','psql','-X','-qAt',
                '-v','ON_ERROR_STOP=1','-d','teyza_staff','-c',statement])

def absent(args):
    result=subprocess.run(args,capture_output=True,timeout=10)
    return result.returncode==2 if args[0]=='getent' else result.returncode!=0

def check(condition,message):
    if not condition:
        raise RuntimeError(message)

def load_bundle(path,digest):
    check(re.fullmatch(r'[0-9a-f]{64}',digest) is not None,'Invalid bundle digest')
    check(path.is_file() and path.stat().st_size<=2_000_000,'Invalid bundle size')
    check(hashlib.sha256(path.read_bytes()).hexdigest()==digest,'Bundle digest mismatch')
    with zipfile.ZipFile(path) as z:
        expected=set(SOURCE_FILES)|{FIREBASE_SOURCE,PREFIX+'install-gateway-stage1.py'}
        names=[i.filename for i in z.infolist() if not i.is_dir()]
        check(set(names)==expected and len(names)==len(expected),'Unexpected bundle files')
        check(all(i.file_size<=250_000 for i in z.infolist()),'Unexpected source size')
        source={n:z.read(n).decode('utf-8') for n in SOURCE_FILES}
        firebase=z.read(FIREBASE_SOURCE).decode('utf-8')
    key=re.search(r"apiKey:\s*['\"](AIza[A-Za-z0-9_-]{30,80})['\"]",firebase)
    check(key is not None,'Existing Firebase public web key not found')
    return source,key.group(1)

def write_sources(root,source):
    # Preserve the repository layout within the dedicated service directory.
    # registration-policy.cjs imports ../teyza-mobile-v39/business-types.
    for name,content in source.items():
        dest=root/name
        dest.parent.mkdir(parents=True,exist_ok=True,mode=0o755)
        dest.write_text(content)
        dest.chmod(0o644)

def check_bundle(source):
    # A syntax check alone does not resolve CommonJS dependencies. Verify
    # the exact extracted archive independently of the repository tree.
    with tempfile.TemporaryDirectory(prefix='teyza-gateway-bundle-') as folder:
        root=Path(folder)
        write_sources(root,source)
        for name in SOURCE_FILES:
            run(['node','--check',root/name])
        run(['node','-e',"const g=require(process.argv[1]);if(typeof g.createGateway!=='function'||g.readiness().enabled!==false)process.exit(2)",root/GATEWAY_SOURCE],cwd=root)
    print('ARCHIVE MODULE GRAPH: PASSED; public signup disabled',flush=True)

def runtime():
    check(run(['systemctl','is-active','teyza-staff.service'])=='active','Existing staff service is not active')
    check(run(['systemctl','is-active','nginx.service'])=='active','NGINX is not active')
    pid=run(['systemctl','show','teyza-staff.service','-p','MainPID','--value'])
    staff=Path(run(['systemctl','show','teyza-staff.service','-p','WorkingDirectory','--value']))
    node=Path(os.readlink('/proc/'+pid+'/exe'))
    check(pid.isdigit() and int(pid)>1 and node.is_file() and node.name in ('node','nodejs'),'Existing Node runtime not found')
    check(run(['systemctl','show','teyza-staff.service','-p','MainPID','--value'])==pid,'Staff runtime changed during inspection')
    version=run([node,'--version'])
    check(re.fullmatch(r'v(22|23|24|25|26)\.\d+\.\d+',version) is not None,'Node 22 or newer required')
    modules=staff/'node_modules'
    check(staff.is_absolute() and modules.is_dir() and (modules/'pg'/'package.json').is_file(),'Installed pg dependency not found; no changes made')
    check(all(re.fullmatch(r'/[A-Za-z0-9_./-]+',str(x)) for x in (node,modules)),'Unexpected runtime path')
    package=json.loads((modules/'pg'/'package.json').read_text())
    check(package.get('name')=='pg' and re.fullmatch(r'8\.\d+\.\d+',package.get('version','')) is not None,'Unrecognised installed pg dependency')
    print('RUNTIME:',version,'| pg',package['version'],flush=True)
    return node,modules

def public_status(host,path,post=False):
    args=['curl','--disable','--noproxy','*','--resolve',host+':443:127.0.0.1',
          '--silent','--show-error','--max-time','12','--output','/dev/null','--write-out','%{http_code}']
    if post: args+=['-X','POST','-H','Content-Type: application/json','--data','{}']
    return run(args+['https://'+host+path])

def baseline():
    values={
      'website':public_status('teyza.co.za','/business-register.html'),
      'public_readiness':public_status('teyza.co.za','/api/registration/v1/readiness'),
      'public_owner_status':public_status('api.teyza.co.za','/v1/owner-registration-status'),
      'directory':public_status('api.teyza.co.za','/health'),
      'admin':public_status('admin.teyza.co.za','/admin/'),
      'admin_ui':public_status('admin.teyza.co.za','/admin/staff-v72-verification.js'),
      'admin_list':public_status('admin.teyza.co.za','/admin/registrations/verification/list',True)}
    check(all(values[k]=='200' for k in ('website','directory','admin','admin_ui')),'Existing service acceptance failed')
    check(values['admin_list'] in ('401','403'),'Admin list is not protected')
    check(values['public_readiness']!='200' and values['public_owner_status']!='200','Public gateway already exists; review instead of installing')
    return values

def ensure_permissions():
    result=sql("""
SELECT (
  has_column_privilege('teyza_registration_reader','teyza_registration.applications','record','SELECT')
  AND NOT has_any_column_privilege('teyza_registration_reader','teyza_registration.applications','INSERT,UPDATE,REFERENCES')
  AND NOT has_table_privilege('teyza_registration_reader','teyza_registration.applications','DELETE,TRUNCATE,TRIGGER')
  AND NOT has_any_column_privilege('teyza_registration_reader','teyza_registration.private_evidence','SELECT,INSERT,UPDATE,REFERENCES')
  AND NOT has_any_column_privilege('teyza_registration_reader','teyza.staff_credentials','SELECT,INSERT,UPDATE,REFERENCES')
  AND NOT has_any_column_privilege('teyza_registration_reader','teyza.staff_sessions','SELECT,INSERT,UPDATE,REFERENCES')
  AND NOT has_any_column_privilege('teyza_registration_reader','teyza_registration.outbox','SELECT,INSERT,UPDATE,REFERENCES')
  AND NOT has_schema_privilege('teyza_registration_reader','teyza_registration','CREATE')
  AND NOT has_schema_privilege('teyza_registration_reader','teyza','CREATE')
  AND NOT has_function_privilege('teyza_registration_reader','teyza_registration.admin_queue(bytea,text,integer)','EXECUTE')
  AND NOT has_function_privilege('teyza_registration_reader','teyza_registration.admin_detail(bytea,text)','EXECUTE')
)::text;
""")
    check(result=='true','Dedicated database role has unexpected privileges')

def local_request(path,method='GET'):
    import urllib.request
    import urllib.error
    req=urllib.request.Request('http://127.0.0.1:8789'+path,method=method)
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(req,timeout=5) as resp:
            return resp.status,json.loads(resp.read(16384))
    except urllib.error.HTTPError as e:
        return e.code,json.loads(e.read(16384))

def install(source,key,node,modules,before):
    created_user=created_role=created_root=created_unit=False
    stage='dedicated operating-system account'
    try:
        run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',ROLE])
        created_user=True
        stage='isolated source directory'
        ROOT.mkdir(mode=0o755);created_root=True
        write_sources(ROOT,source)
        for name in SOURCE_FILES:
            run(['runuser','-u',ROLE,'--',node,'--check',ROOT/name])
        stage='extracted archive module graph'
        run(['runuser','-u',ROLE,'--',node,'-e',
             "const g=require(process.argv[1]);if(typeof g.createGateway!=='function'||g.readiness().enabled!==false)process.exit(2)",ROOT/GATEWAY_SOURCE],cwd=ROOT)
        print('ARCHIVE MODULE GRAPH: PASSED',flush=True)
        # Do not change permissions of the staff runtime or its modules.
        run(['runuser','-u',ROLE,'--','env','NODE_PATH='+str(modules),node,'-e',
             "if(require('pg/package.json').name!=='pg')process.exit(2);"],cwd=ROOT)
        stage='read-only PostgreSQL role'
        sql("""
BEGIN;
CREATE ROLE teyza_registration_reader LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
ALTER ROLE teyza_registration_reader SET default_transaction_read_only=on;
ALTER ROLE teyza_registration_reader SET statement_timeout='5s';
GRANT CONNECT ON DATABASE teyza_staff TO teyza_registration_reader;
GRANT USAGE ON SCHEMA teyza,teyza_registration TO teyza_registration_reader;
GRANT SELECT (id,email,email_verified,status) ON teyza.accounts TO teyza_registration_reader;
GRANT SELECT (issuer,subject,account_id) ON teyza.identity_links TO teyza_registration_reader;
GRANT SELECT (owner_id,created_at,record) ON teyza_registration.applications TO teyza_registration_reader;
COMMIT;
""")
        created_role=True
        ensure_permissions()
        stage='local peer authentication and PostgreSQL driver'
        probe="""const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.TEYZA_REGISTRATION_READ_DB_URL,connectionTimeoutMillis:5000});
(async()=>{try{const result=await pool.query("SELECT current_user AS u,current_database() AS d,current_setting('transaction_read_only') AS ro");
const r=result.rows[0];if(r.u!=='teyza_registration_reader'||r.d!=='teyza_staff'||r.ro!=='on')throw Error();
await pool.query('SELECT record FROM teyza_registration.applications WHERE false');
await pool.query('SELECT a.id,l.subject FROM teyza.accounts a JOIN teyza.identity_links l ON a.id=l.account_id WHERE false');
}catch(_){process.exitCode=1;}finally{await pool.end();}})();"""
        run(['runuser','-u',ROLE,'--','env','NODE_PATH='+str(modules),
             'TEYZA_REGISTRATION_READ_DB_URL='+DB_URL,node,'-e',probe],cwd=ROOT)
        stage='isolated systemd service'
        envfile=ROOT/'gateway.env'
        envfile.write_text('TEYZA_REGISTRATION_READ_DB_URL='+DB_URL+'\nTEYZA_FIREBASE_WEB_API_KEY='+key+'\n')
        envfile.chmod(0o600)
        UNIT.write_text(f"""[Unit]
Description=Teyza registration gateway (loopback read-only stage 1)
After=postgresql.service network-online.target
Wants=network-online.target

[Service]
Type=simple
User={ROLE}
Group={ROLE}
WorkingDirectory={ROOT}
EnvironmentFile={envfile}
Environment=NODE_PATH={modules}
Environment=TEYZA_REGISTRATION_PORT=8789
ExecStart={node} {ROOT/GATEWAY_SOURCE}
Restart=on-failure
RestartSec=3s
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
CapabilityBoundingSet=
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0077
MemoryMax=256M
TasksMax=64

[Install]
WantedBy=multi-user.target
""")
        UNIT.chmod(0o644);created_unit=True
        run(['systemctl','daemon-reload'])
        run(['systemctl','start',SERVICE])
        stage='loopback health'
        for attempt in range(15):
            try:
                status,health=local_request('/health')
                if status==200 and health.get('mode')=='read_only':break
            except Exception:pass
            time.sleep(1)
        else:raise RuntimeError('Loopback gateway health check failed')
        print('LOOPBACK HEALTH: HTTP 200',flush=True)
        stage='loopback readiness gate'
        status,ready=local_request('/api/registration/v1/readiness')
        check(status==200 and ready.get('enabled') is False and all(v is False for v in ready.get('capabilities',{}).values()),'Public signup gate is not disabled')
        stage='unauthenticated route rejection'
        check(local_request('/v1/owner-registration-status')[0]==401,'Owner status accepts unauthenticated requests')
        check(local_request('/api/registration/v1/progress')[0]==401,'Progress accepts unauthenticated requests')
        check(local_request('/api/registration/v1/draft','POST')[0]==404,'Draft creation is not blocked')
        check(local_request('/api/registration/v1/submit','POST')[0]==404,'Submission is not blocked')
        stage='loopback listener binding'
        listeners=run(['ss','-H','-ltn','sport = :8789'])
        check(len(listeners.splitlines())==1 and re.search(r'\b127\.0\.0\.1:8789\b',listeners) is not None,'Gateway is not exclusively loopback bound')
        stage='final read-only privilege acceptance'
        ensure_permissions()
        stage='existing service preservation'
        check(baseline()==before,'Existing public endpoints changed')
        run(['systemctl','enable',SERVICE])
        print('LOOPBACK GATEWAY: ACTIVE (127.0.0.1:8789)')
        print('POSTGRESQL ROLE: READ ONLY; NO STAFF/PRIVATE EVIDENCE ACCESS')
        print('UNAUTHENTICATED OWNER STATUS / PROGRESS: DENIED')
        print('DRAFT AND SUBMISSION ROUTES: DISABLED')
        print('PUBLIC REGISTRATION: DISABLED')
        print('EXISTING WEBSITE / DIRECTORY / ADMIN: UNCHANGED')
        print('STAGE 1 INSTALLATION PASSED. No SMS, payments or historical records changed.',flush=True)
    except Exception as exc:
        print('INSTALLATION STOPPED AT:',stage,flush=True)
        # Only emit our controlled diagnostic messages, never raw provider
        # responses, environment values, stack traces or credential material.
        print('FAILURE:',str(exc) if type(exc) is RuntimeError else type(exc).__name__,flush=True)
        if created_unit:
            try:
                print('SERVICE STATE:',run(['systemctl','show',SERVICE,'-p','ActiveState','-p','SubState','-p','Result','-p','ExecMainStatus']).replace('\n',' | '),flush=True)
                journal=run(['journalctl','-u',SERVICE,'-n','60','--no-pager','-o','cat'])
                markers={'MODULE_NOT_FOUND':'MODULE_NOT_FOUND','Cannot find module':'MODULE_LOAD_FAILED','Permission denied':'PERMISSION_DENIED','EACCES':'EACCES','203/EXEC':'EXEC_FAILED','EADDRINUSE':'PORT_IN_USE','Registration staging credentials required':'ENVIRONMENT_MISSING','Existing Teyza web authentication key required':'FIREBASE_CONFIG_INVALID','status=203/EXEC':'EXEC_FAILED'}
                print('STARTUP DIAGNOSTIC:',', '.join(sorted({v for k,v in markers.items() if k in journal})) or 'No recognised startup error marker',flush=True)
            except Exception:
                print('STARTUP DIAGNOSTIC: unavailable',flush=True)
        failures=[]
        def cleanup(label,action):
            try:action()
            except Exception:failures.append(label)
        if created_unit:
            # Only the new unit may be disabled/stopped.
            cleanup('stop new service',lambda:run(['systemctl','stop',SERVICE]))
            subprocess.run(['systemctl','disable',SERVICE],capture_output=True,timeout=20)
            cleanup('remove new unit',lambda:UNIT.unlink(missing_ok=True))
            cleanup('daemon reload',lambda:run(['systemctl','daemon-reload']))
        if created_role:
            cleanup('new role grants',lambda:sql('BEGIN; DROP OWNED BY teyza_registration_reader; DROP ROLE teyza_registration_reader; COMMIT;'))
        if created_root:cleanup('new source directory',lambda:shutil.rmtree(ROOT))
        if created_user:cleanup('new system user',lambda:run(['userdel',ROLE]))
        print('ROLLBACK:', 'CHECK '+', '.join(failures) if failures else 'COMPLETE',flush=True)
        raise SystemExit('Stage 1 not installed. Existing service was not restarted or reconfigured.')

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('bundle',type=Path)
    parser.add_argument('--expected-sha256',required=True)
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--apply',action='store_true')
    mode.add_argument('--check-bundle',action='store_true')
    args=parser.parse_args()
    source,key=load_bundle(args.bundle,args.expected_sha256.lower())
    if args.check_bundle:
        check_bundle(source)
        return
    check(os.geteuid()==0,'Run the installer with sudo')
    check(not ROOT.exists() and not UNIT.exists(),'Existing stage 1 installation found; review instead of overwriting')
    check(absent(['getent','passwd',ROLE]) and absent(['getent','group',ROLE]),'Existing OS role or group found')
    check(sql("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_registration_reader')::text")=='false','Existing database role found')
    check(run(['ss','-H','-ltn','sport = :8789'])=='','Port 8789 already in use')
    check(sql("SELECT (to_regclass('teyza_registration.applications') IS NOT NULL AND to_regclass('teyza.identity_links') IS NOT NULL AND to_regclass('teyza_registration.private_evidence') IS NOT NULL)::text")=='true','Expected registration storage not found')
    node,modules=runtime()
    before=baseline()
    print('PRECHECK: PASSED; public signup remains disabled',flush=True)
    if args.apply:install(source,key,node,modules,before)
    else:print('DRY CHECK COMPLETE. No changes made.',flush=True)

if __name__=='__main__':
    try:main()
    except RuntimeError as error:raise SystemExit(str(error))
