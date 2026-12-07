#!/usr/bin/env python3
"""Deploy locked private evidence storage and local gateway, not actual intake."""
import argparse,hashlib,io,json,os,pwd,re,secrets,shutil,socket,stat,subprocess,sys,time,zipfile
from pathlib import Path
P='services/teyza-vps-registration/'
ROOT=Path('/opt/teyza-real-registration')
UNITS=Path('/etc/systemd/system')
UNIT=UNITS/'teyza-real-registration.service'
CLEAN=UNITS/'teyza-real-registration-cleanup.service'
TIMER=UNITS/'teyza-real-registration-cleanup.timer'
SOCKET='/run/teyza-real-registration/gateway.sock'
ROLE='teyza_real_evidence'
ADMIN='teyza_real_review'
FILES=set(["services/teyza-vps-registration/014_real_evidence_review.sql","services/teyza-vps-registration/015_real_evidence_roles.sql","services/teyza-vps-registration/real-evidence-runtime.cjs","services/teyza-vps-registration/real-evidence-location.cjs","services/teyza-vps-registration/real-evidence-crypto.cjs","services/teyza-vps-registration/real-evidence-gateway.cjs","services/teyza-vps-registration/real-evidence-worker-client.cjs","services/teyza-vps-registration/real-evidence-admin.cjs","services/teyza-vps-registration/owner-auth-compat.cjs","services/teyza-vps-registration/directory-claim.cjs","services/teyza-vps-registration/registration-policy.cjs","services/teyza-mobile-v39/business-types.js"])
TABLES=['real_capture_permits','real_review_requests','real_evidence_access','real_evidence_assets','real_location_requests']
OWNER_FN=["real_evidence_context(text,text,text,text)","real_evidence_save(text,text,text,text,text,uuid,text,text,bytea,bytea,bytea,integer,boolean)","real_location_save(text,text,text,text,text,uuid[],jsonb,text,text)","real_review_submit(text,text,text,text,boolean)","real_review_status(text,text,text,text)","real_capture_withdraw(text,text,text,text,boolean)"]
ADMIN_FN=["real_capture_grant(bytea,uuid,uuid,boolean)","real_review_admin(bytea,text,uuid,integer,uuid,text,boolean,text)"]
PRIVATE_FN=OWNER_FN+ADMIN_FN+['real_review_snapshot(uuid)','real_capture_purge_expired()']
EXISTING=['teyza_staff_app','teyza_registration_intake','teyza_evidence_pilot']
def need(ok,message):
    if not ok:raise RuntimeError(message)
def run(cmd,data=None,timeout=60):
    r=subprocess.run([str(x) for x in cmd],input=data,capture_output=True,timeout=timeout)
    if r.returncode:
        # No stdout/stderr from processes with credentials or business records.
        raise RuntimeError('Command failed: '+Path(str(cmd[0])).name+' '+(str(cmd[1]) if len(cmd)>1 else ''))
    return r.stdout
def sql(query,timeout=90):
    return run(['runuser','-u','postgres','--','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],query.encode(),timeout).decode().strip()
def check_sql(query,msg):
    need(sql('SELECT ('+query+')::text;')=='true',msg)
def empty():
    check_sql(' AND '.join('NOT EXISTS(SELECT 1 FROM teyza_registration.'+x+')' for x in TABLES),'Unexpected real evidence rows')
def permissions():
    # Existing roles must not have any rights to new private tables or functions.
    checks=[]
    for role in EXISTING+[ROLE,ADMIN]:
        for table in TABLES:
            checks.append("NOT has_table_privilege('%s','teyza_registration.%s','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')"%(role,table))
        for fn in PRIVATE_FN:
            allow=role==ROLE and fn in OWNER_FN
            checks.append(("" if allow else "NOT ")+"has_function_privilege('%s','teyza_registration.%s','EXECUTE')"%(role,fn))
    checks+=["NOT has_table_privilege('"+ROLE+"','teyza.accounts','SELECT,INSERT,UPDATE,DELETE')",
             "NOT has_table_privilege('"+ROLE+"','teyza.staff_sessions','SELECT,INSERT,UPDATE,DELETE')",
             "NOT has_table_privilege('"+ROLE+"','teyza_registration.private_evidence','SELECT,INSERT,UPDATE,DELETE')",
             "NOT has_function_privilege('"+ROLE+"','teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)','EXECUTE')",
             "(SELECT count(*)=2 AND bool_and(NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolinherit AND NOT rolreplication AND NOT rolbypassrls AND rolcanlogin=(rolname='"+ROLE+"')) FROM pg_roles WHERE rolname IN ('"+ROLE+"','"+ADMIN+"'))",
             "NOT EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member OR r.oid=m.roleid WHERE r.rolname IN ('"+ROLE+"','"+ADMIN+"'))"]
    check_sql(' AND '.join(checks),'Dedicated role isolation failed')
def http(path):
    return run(['curl','--disable','--noproxy','*','--unix-socket',SOCKET,'--max-time','6','-sS','-w','\n%{http_code}','http://localhost'+path],timeout=10).decode()
def verify_local():
    for _ in range(20):
        try:
            raw=http('/health')
            body,code=raw.rsplit('\n',1)
            if code=='200':
                d=json.loads(body)
                need(d=={'schema':1,'storageReady':True,'privateCaptureEnabled':False,'adminReviewEnabled':False,'publicRegistrationEnabled':False,'paymentsEnabled':False},'Unsafe private gateway readiness')
                break
        except (RuntimeError,OSError,ValueError,subprocess.SubprocessError):
            pass
        time.sleep(.5)
    else:raise RuntimeError('Private gateway health not verified')
    for action in ('readiness','status','upload','search','claim','submit','withdraw','review-status'):
        body,code=http('/api/registration/v1/private-evidence/'+action).rsplit('\n',1)
        need(code=='404','Locked owner route unexpectedly available')
    s=Path(SOCKET).stat()
    need(stat.S_ISSOCK(s.st_mode) and stat.S_IMODE(s.st_mode)==0o600 and s.st_uid==pwd.getpwnam(ROLE).pw_uid,'Unexpected gateway socket permissions')
def rootfile(q,b,mode):
    with q.open('xb') as out:out.write(b)
    q.chmod(mode)
def main():
    a=argparse.ArgumentParser();a.add_argument('archive',type=Path);a.add_argument('--sha256',required=True);args=a.parse_args()
    need(os.geteuid()==0,'Sudo required')
    os.umask(0o077)
    with args.archive.open('rb') as stream:raw=stream.read(2000001)
    need(len(raw)<=2000000 and re.fullmatch('[a-f0-9]{64}',args.sha256) and hashlib.sha256(raw).hexdigest()==args.sha256,'Archive digest mismatch')
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        items=[x for x in z.infolist() if not x.is_dir()]
        need(len(items)==len(FILES) and {x.filename for x in items}==FILES and all(x.file_size<250000 for x in items),'Unexpected archive contents')
        sources={n:z.read(n) for n in FILES}
    need(all(not x.exists() and not x.is_symlink() for x in (ROOT,UNIT,CLEAN,TIMER,Path(SOCKET).parent)),'Existing real storage installation requires review')
    for unit in ('teyza-identity-pilot.service','teyza-evidence-pilot.service','teyza-evidence-pilot-cleanup.timer','teyza-real-evidence-worker.socket','teyza-staff.service','nginx.service','clamav-daemon.service','clamav-freshclam.service'):
        need(run(['systemctl','is-active',unit]).strip()==b'active','Required service inactive: '+unit)
    acct=pwd.getpwnam(ROLE);need(acct.pw_uid!=0 and acct.pw_shell=='/usr/sbin/nologin','Unexpected scanner service account')
    scanner=Path('/run/teyza-real-evidence/image.sock').stat()
    need(stat.S_ISSOCK(scanner.st_mode) and stat.S_IMODE(scanner.st_mode)==0o660 and scanner.st_gid==acct.pw_gid,'Scanner socket access changed')
    check_sql("NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('"+ROLE+"','"+ADMIN+"')) AND "+" AND ".join("to_regclass('teyza_registration."+x+"') IS NULL" for x in TABLES),'Existing database role or schema requires review')
    pid=run(['systemctl','show','teyza-identity-pilot.service','-p','MainPID','--value']).decode().strip()
    need(pid.isdigit() and int(pid)>1,'Existing Node runtime unavailable')
    node=Path(os.readlink('/proc/'+pid+'/exe'))
    staff=Path(run(['systemctl','show','teyza-staff.service','-p','WorkingDirectory','--value']).decode().strip())
    modules=staff/'node_modules'
    need(node.is_absolute() and node.is_file() and staff.is_absolute() and (modules/'pg'/'package.json').is_file(),'Node/pg runtime unavailable')
    envpath=Path('/opt/teyza-registration-pilot/pilot.env')
    es=envpath.stat();need(envpath.is_file() and not envpath.is_symlink() and es.st_uid==0 and stat.S_IMODE(es.st_mode)==0o600,'Unexpected identity configuration permissions')
    lines=envpath.read_text().splitlines()
    def setting(name,pattern):
        vals=[x.split('=',1)[1] for x in lines if x.startswith(name+'=')]
        need(len(vals)==1 and re.fullmatch(pattern,vals[0]),'Required identity configuration unavailable: '+name)
        return vals[0]
    uid=setting('TEYZA_IDENTITY_PILOT_SMS_UID_SHA256','[a-f0-9]{64}')
    api=setting('TEYZA_FIREBASE_WEB_API_KEY','AIza[A-Za-z0-9_-]{30,80}')
    # Check exact absence of NGINX routes to the new service.
    nginx=run(['nginx','-T']).decode()
    need('/api/registration/v1/private-evidence' not in nginx and SOCKET not in nginx,'Existing public real-evidence route detected')
    existing={u:run(['systemctl','show',u,'-p','MainPID','--value']).strip() for u in ('teyza-identity-pilot.service','teyza-evidence-pilot.service','teyza-staff.service','nginx.service')}
    migrations=sources[P+'014_real_evidence_review.sql'].decode()+'\n'+sources[P+'015_real_evidence_roles.sql'].decode()
    sql("BEGIN;\nSET LOCAL lock_timeout='3s';\nSET LOCAL statement_timeout='30s';\n"+migrations+"\nROLLBACK;")
    print('LOCKED STORAGE / ROLE MIGRATION DRY RUN: PASSED',flush=True)
    committed=False;created=False
    try:
        ROOT.mkdir(mode=0o755);created=True
        for name,b in sources.items():
            q=ROOT/name;q.parent.mkdir(parents=True,exist_ok=True,mode=0o755)
            # Ensure the service can traverse the trusted source directories.
            for parent in q.parents:
                if parent==ROOT:break
                parent.chmod(0o755)
            rootfile(q,b,0o644)
            if q.suffix in ('.cjs','.js'):run([node,'--check',q])
        run([node,'-e',"require(process.argv[1]);require(process.argv[2]);require(process.argv[3]);",ROOT/P/'real-evidence-location.cjs',ROOT/P/'real-evidence-admin.cjs',ROOT/P/'real-evidence-gateway.cjs'])
        print('SOURCE / MODULE GRAPH: PASSED',flush=True)
        secret=ROOT/'private';secret.mkdir(mode=0o700)
        rootfile(secret/'key.v1',secrets.token_bytes(32),0o600)
        rootfile(secret/'runtime.env',('TEYZA_REAL_UID_SHA256='+uid+'\nTEYZA_FIREBASE_WEB_API_KEY='+api+'\n').encode(),0o600)
        # Commit schema and roles together only after checked dry-run/source.
        sql("BEGIN;\nSET LOCAL lock_timeout='3s';\nSET LOCAL statement_timeout='30s';\n"+migrations+"\nCOMMIT;")
        committed=True
        permissions();empty()
        print('PRIVATE REAL EVIDENCE SCHEMA: INSTALLED (EMPTY)',flush=True)
        print('DEDICATED OWNER ROLE / ADMIN ROLE LOCKED / EXISTING STAFF DENIED: PASSED',flush=True)
        from PIL import Image
        b=io.BytesIO();Image.new('RGB',(640,480),'white').save(b,format='PNG')
        runtime=ROOT/P/'real-evidence-runtime.cjs'
        output=run(['runuser','-u',ROLE,'--','env','-i','PATH=/usr/bin:/bin','NODE_PATH='+str(modules),node,runtime,'--scanner-test'],b.getvalue(),90).decode().strip()
        need(output=='NODE SCANNER / AUTHENTICATED ENCRYPTION / DEDICATED DB ROLE: PASSED','Runtime smoke test failed')
        print(output,flush=True)
        unit='''[Unit]
Description=Teyza locked private real registration storage
After=postgresql.service teyza-real-evidence-worker.socket
Requires=teyza-real-evidence-worker.socket
[Service]
Type=simple
User={role}
Group={role}
WorkingDirectory={root}
EnvironmentFile={secret}/runtime.env
Environment=NODE_PATH={modules}
LoadCredential=evidence-key:{secret}/key.v1
ExecStart={node} {runtime}
RuntimeDirectory=teyza-real-registration
RuntimeDirectoryMode=0700
Restart=on-failure
RestartSec=5s
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
CapabilityBoundingSet=
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0077
MemoryMax=384M
TasksMax=32
[Install]
WantedBy=multi-user.target
'''.format(role=ROLE,root=ROOT,secret=secret,modules=modules,node=node,runtime=runtime)
        rootfile(UNIT,unit.encode(),0o644)
        # Retention service is prepared but not enabled: retention policy
        # and backup/restore have not yet been accepted for real documents.
        rootfile(CLEAN,('[Unit]\nDescription=Teyza real evidence expiry purge (not yet enabled)\n[Service]\nType=oneshot\nUser=postgres\nExecStart=/usr/bin/psql -X -q -v ON_ERROR_STOP=1 -d teyza_staff -c "SELECT teyza_registration.real_capture_purge_expired()"\nNoNewPrivileges=true\nProtectSystem=strict\nProtectHome=true\nPrivateTmp=true\n').encode(),0o644)
        rootfile(TIMER,b'[Unit]\nDescription=Private real evidence expiry schedule (disabled)\n[Timer]\nOnBootSec=5min\nOnUnitActiveSec=15min\nPersistent=true\n[Install]\nWantedBy=timers.target\n',0o644)
        run(['systemd-analyze','verify',UNIT,CLEAN,TIMER])
        run(['systemctl','daemon-reload']);run(['systemctl','start',UNIT.name])
        verify_local()
        print('PRIVATE UNIX GATEWAY HEALTH: PASSED; ALL CAPTURE ROUTES LOCKED',flush=True)
        permissions();empty()
        for u,old in existing.items():
            need(run(['systemctl','show',u,'-p','MainPID','--value']).strip()==old,'Existing service changed: '+u)
        need('/api/registration/v1/private-evidence' not in run(['nginx','-T']).decode(),'Unexpected public routing change')
        run(['systemctl','enable',UNIT.name])
        print('EXISTING WEBSITE / ADMIN / SYNTHETIC PILOT: UNCHANGED',flush=True)
        print('REAL EVIDENCE STORAGE STAGE: PASSED',flush=True)
        print('REAL CAPTURE, ADMIN REVIEW, RETENTION ACTIVATION AND PUBLIC SIGNUP: LOCKED',flush=True)
        print('NO REAL DOCUMENTS, VOUCHERS, SMS OR PAYMENTS PROCESSED',flush=True)
    except Exception:
        if created:
            subprocess.run(['systemctl','disable','--now',UNIT.name],capture_output=True)
            for q in (UNIT,CLEAN,TIMER):q.unlink(missing_ok=True)
            subprocess.run(['systemctl','daemon-reload'],capture_output=True)
        if committed:
            try:
                sql("ALTER ROLE "+ROLE+" NOLOGIN; ALTER ROLE "+ADMIN+" NOLOGIN;")
                empty()
                print('ADDITIVE EMPTY SCHEMA AND ROOT-ONLY KEY RETAINED; BOTH DATABASE ROLES DISABLED. REVIEW BEFORE RETRY.',flush=True)
            except Exception:
                print('MANUAL DATABASE ROLE / EMPTY STORAGE VERIFICATION REQUIRED',flush=True)
        elif created:shutil.rmtree(ROOT)
        print('PRIVATE GATEWAY STOPPED; EXISTING SERVICES NOT RECONFIGURED',flush=True)
        raise
if __name__=='__main__':
    try:main()
    except Exception as exc:
        print('STORAGE INSTALL STOPPED: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True);sys.exit(1)
