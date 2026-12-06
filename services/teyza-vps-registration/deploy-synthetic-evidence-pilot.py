#!/usr/bin/env python3
"""Private built-in-sample browser pilot. No real uploads/GPS/approval.
Separate role, loopback service and key; exact NGINX routes only. Rollback
restores browser files/config; additive schema is retained and role disabled.
"""
import argparse,grp,hashlib,importlib.util,json,os,pwd,re,secrets,shutil,stat,subprocess,tempfile,time,zipfile
from pathlib import Path
P='services/teyza-vps-registration/'
W='web/app-first/public/'
ROOT=Path('/opt/teyza-registration-pilot')
DEST=Path('/opt/teyza-evidence-pilot')
ROLE='teyza_evidence_pilot'
UNIT=Path('/etc/systemd/system/teyza-evidence-pilot.service')
CLEAN=Path('/etc/systemd/system/teyza-evidence-pilot-cleanup.service')
TIMER=Path('/etc/systemd/system/teyza-evidence-pilot-cleanup.timer')
PREFIX='/api/registration/v1/identity-pilot/evidence-location'
DBURL='postgresql://'+ROLE+'@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql'
MIGRATIONS=[P+'011_pilot_evidence_location.sql',P+'012_synthetic_evidence_pilot_role.sql']
OLD={W+'business-registration-pilot.html':'site/business-registration-pilot.html',
 W+'js/registration-identity-pilot.mjs':'site/js/registration-identity-pilot.mjs',
 W+'js/registration-identity-pilot-model.mjs':'site/js/registration-identity-pilot-model.mjs'}
NEW=W+'js/registration-evidence-location-pilot.mjs'
SERVER=[P+n for n in ['synthetic-evidence-pilot-gateway.cjs','pilot-evidence-location.cjs','pilot-evidence-crypto.cjs','directory-claim.cjs','registration-policy.cjs','owner-auth-compat.cjs','pilot-evidence-image.py']]+['services/teyza-mobile-v39/business-types.js']
HELPERS=[P+n for n in ['deploy-twilio-pilot.py','deploy-twilio-ack-recovery.py','fix-pilot-csp.py','deploy-business-pilot.py','run-evidence-location-vps-acceptance.py']]
FILES={P+'deploy-synthetic-evidence-pilot.py',*MIGRATIONS,*OLD,NEW,*SERVER,*HELPERS}
ACTIONS=('readiness','status','sample','upload','search','claim')
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def load(file,digest,expected):
    need(file.is_file() and file.stat().st_size<2000000,'Invalid archive')
    need(re.fullmatch('[a-f0-9]{64}',digest) is not None and hashlib.sha256(file.read_bytes()).hexdigest()==digest,'Archive hash mismatch')
    with zipfile.ZipFile(file) as z:
        entries=[x for x in z.infolist() if not x.is_dir()]
        need(len(entries)==len(expected) and {x.filename for x in entries}==set(expected),'Unexpected archive contents')
        need(all(x.file_size<300000 for x in entries),'Unexpected archive size')
        return {n:z.read(n) for n in expected}
def helper(src,folder,name):
    file=folder/name;file.parent.mkdir(parents=True,exist_ok=True);file.write_bytes(src[P+name])
    spec=importlib.util.spec_from_file_location(name.replace('-','_'),file);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def patch(config):
    needle='location = /api/registration/v1/identity-pilot/business/status { limit_except POST { deny all; } client_max_body_size 20k; access_log off; proxy_pass http://127.0.0.1:8790; proxy_http_version 1.1; proxy_set_header Connection close; proxy_set_header Host $host; proxy_set_header Cookie ""; proxy_set_header X-Forwarded-For ""; proxy_set_header Authorization $http_authorization; proxy_set_header Origin $http_origin; proxy_set_header X-Teyza-Pilot-Key $http_x_teyza_pilot_key; proxy_connect_timeout 3s; proxy_read_timeout 30s; }'
    need(config.count(needle)==1,'Accepted business status route not found')
    need(not any('location = '+PREFIX+'/'+x+' ' in config for x in ACTIONS) and 'location = /js/registration-evidence-location-pilot.mjs ' not in config,'Evidence routes already exist')
    routes=[]
    for action in ACTIONS:
        line=needle.replace('/identity-pilot/business/status','/identity-pilot/evidence-location/'+action).replace(':8790',':8791').replace('proxy_read_timeout 30s','proxy_read_timeout 45s')
        line=line.replace('client_max_body_size 20k;','client_max_body_size '+('64k' if action=='upload' else '4k')+'; client_body_buffer_size 64k; proxy_request_buffering off;')
        # Preserve the gateway's own denial, not an inherited error page.
        line=line.replace('proxy_connect_timeout 3s;', 'proxy_intercept_errors off; proxy_next_upstream off; proxy_connect_timeout 3s;')
        if action=='readiness':line=line.replace('limit_except POST','limit_except GET')
        routes.append(line)
    routes.append('location = /js/registration-evidence-location-pilot.mjs { limit_except GET { deny all; } types { } default_type application/javascript; alias '+str(ROOT/'site/js/registration-evidence-location-pilot.mjs')+'; }')
    return config.replace(needle,needle+'\n    '+'\n    '.join(routes),1)
def permissions(d):
    need(d.sql("""
SELECT (has_schema_privilege('teyza_evidence_pilot','teyza_registration','USAGE')
 AND has_function_privilege('teyza_evidence_pilot','teyza_registration.pilot_evidence_context(text,text,text,text)','EXECUTE')
 AND has_function_privilege('teyza_evidence_pilot','teyza_registration.pilot_evidence_save(text,text,text,text,text,uuid,text,text,bytea,bytea,bytea,integer,boolean)','EXECUTE')
 AND has_function_privilege('teyza_evidence_pilot','teyza_registration.pilot_location_save(text,text,text,text,text,uuid[],jsonb,text,text)','EXECUTE')
 AND NOT has_table_privilege('teyza_evidence_pilot','teyza_registration.pilot_evidence_assets','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('teyza_evidence_pilot','teyza_registration.owner_intake','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('teyza_evidence_pilot','teyza_registration.applications','SELECT,INSERT,UPDATE,DELETE')
 AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname IN ('teyza','teyza_registration') AND c.relkind IN ('r','p','v','m','f')
    AND has_table_privilege('teyza_evidence_pilot',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
 AND NOT EXISTS(SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace
  WHERE n.nspname IN ('teyza','teyza_registration') AND f.prosecdef
    AND NOT (n.nspname='teyza_registration' AND f.proname IN ('pilot_evidence_context','pilot_evidence_save','pilot_location_save'))
    AND has_function_privilege('teyza_evidence_pilot',f.oid,'EXECUTE'))
 AND NOT has_function_privilege('teyza_evidence_pilot','teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)','EXECUTE')
 AND NOT has_function_privilege('teyza_registration_intake','teyza_registration.pilot_evidence_context(text,text,text,text)','EXECUTE')
 AND NOT has_function_privilege('teyza_staff_app','teyza_registration.pilot_evidence_context(text,text,text,text)','EXECUTE')
)::text
""")=='true','Unexpected evidence role access')
def is_denial(result,expected):
    status,body=result
    if status!=expected:return False
    try:return json.loads(body)=={'schema':1,'status':'unavailable'}
    except (ValueError,TypeError):return False

def wait_gateway_denial(request,expected,action,attempts=16,pause=time.sleep):
    # nginx -s reload can complete before the new workers accept requests.
    # Only old-worker/unavailable responses may be retried; an unexpected
    # success, authorization result or quota denial is never accepted.
    for i in range(attempts):
        result=request()
        status=result[0]
        if is_denial(result,expected):return
        if i+1==attempts or status not in (502,503,404):break
        pause(1)
    raise RuntimeError(action+' expected gateway HTTP '+str(expected)+'; received HTTP '+str(status)+
                       (' (unexpected response body)' if status==expected else ''))

def direct_request(action,key=None):
    args=['curl','--disable','--noproxy','*','-sS','--max-time','10','--write-out','\n%{http_code}']
    config=None
    if key:
        need(re.fullmatch('[a-f0-9]{64}',key) is not None,'Invalid private invitation')
        args+=['--config','-'];config='header = "X-Teyza-Pilot-Key: '+key+'"\n'
    if action!='readiness':
        args+=['-X','POST','-H','Origin: https://teyza.co.za','-H','Content-Type: application/json','--data','{}']
    result=subprocess.run(args+['http://127.0.0.1:8791'+PREFIX+'/'+action],input=config,text=True,capture_output=True,timeout=15)
    need(result.returncode==0,'Loopback evidence request failed')
    body,status=result.stdout.rsplit('\n',1)
    need(status.isdigit(),'Invalid loopback response')
    return int(status),body

def empty_records(d):
    return d.sql("SELECT (SELECT count(*) FROM teyza_registration.pilot_evidence_assets)+(SELECT count(*) FROM teyza_registration.pilot_location_requests)")=='0'

def root_owned(path,mode=None,directory=False):
    need(not path.is_symlink() and (path.is_dir() if directory else path.is_file()),'Retained pilot path unavailable: '+path.name)
    st=path.stat()
    need(st.st_uid==0 and not stat.S_IMODE(st.st_mode)&0o022 and (mode is None or stat.S_IMODE(st.st_mode)==mode),
         'Unexpected retained pilot permissions: '+path.name)

def retained_preflight(src,d,uid,api):
    root_owned(DEST,directory=True)
    account=pwd.getpwnam(ROLE);group=grp.getgrnam(ROLE)
    need(account.pw_uid!=0 and account.pw_gid==group.gr_gid and account.pw_shell=='/usr/sbin/nologin','Unexpected retained OS role')
    need(d.sql("""
SELECT EXISTS(SELECT 1 FROM pg_authid r WHERE rolname='teyza_evidence_pilot'
 AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
 AND NOT rolinherit AND NOT rolreplication AND NOT rolbypassrls AND rolconnlimit=3 AND rolpassword IS NULL
 AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.roleid=r.oid OR m.member=r.oid)
 AND NOT EXISTS(SELECT 1 FROM pg_stat_activity a WHERE a.usename=r.rolname))::text
""")=='true','Retained database role must be disabled, unprivileged and idle')
    need(d.sql("""
SELECT (count(*)=2 AND bool_and(data_type='boolean' AND is_nullable='NO' AND column_default='true'))::text
FROM information_schema.columns WHERE table_schema='teyza_registration'
 AND table_name IN ('pilot_evidence_assets','pilot_location_requests') AND column_name='synthetic_only'
""")=='true','Retained synthetic-only labels missing')
    need(d.sql("""
SELECT (count(*)=2 AND bool_and(c.convalidated AND pg_get_constraintdef(c.oid)='CHECK (synthetic_only)'))::text
FROM pg_constraint c JOIN pg_class t ON c.conrelid=t.oid JOIN pg_namespace n ON t.relnamespace=n.oid
WHERE n.nspname='teyza_registration' AND t.relname IN ('pilot_evidence_assets','pilot_location_requests')
 AND c.contype='c' AND c.conname IN ('pilot_evidence_assets_synthetic_only_check','pilot_location_requests_synthetic_only_check')
""")=='true','Retained synthetic-only constraints missing')
    permissions(d)
    need(empty_records(d),'Retained synthetic records exist; no automatic recovery')
    # Verify the exact function bodies from migration 011. No replacement
    # of database objects and no blind acceptance of an unknown migration.
    migration=src[MIGRATIONS[0]].decode('utf-8')
    for name in ('pilot_evidence_context','pilot_evidence_save','pilot_location_save'):
        match=re.search(r'CREATE FUNCTION teyza_registration\.'+name+r'\(.*?AS \$fn\$(.*?)\$fn\$;',migration,re.S)
        need(match is not None,'Missing migration function '+name)
        digest=hashlib.md5(match.group(1).encode()).hexdigest()
        need(d.sql("SELECT md5(f.prosrc) FROM pg_proc f JOIN pg_namespace n ON f.pronamespace=n.oid WHERE n.nspname='teyza_registration' AND f.proname='"+name+"' AND f.prosecdef")==digest,'Retained function mismatch: '+name)
    for n in SERVER:
        path=DEST/n
        for parent in path.parents:
            if parent==DEST:break
            root_owned(parent,directory=True)
        root_owned(path,mode=0o644)
        need(path.read_bytes()==src[n],'Retained release source mismatch: '+n)
    secret=DEST/'evidence.env';root_owned(secret,mode=0o600)
    lines=secret.read_text().splitlines()
    expected={'TEYZA_EVIDENCE_DB_URL':DBURL,'TEYZA_EVIDENCE_UID_SHA256':uid,'TEYZA_FIREBASE_WEB_API_KEY':api}
    need(len(lines)==4 and all(lines.count(k+'='+v)==1 for k,v in expected.items()) and
         sum(bool(re.fullmatch('TEYZA_EVIDENCE_KEY=[a-f0-9]{64}',x)) for x in lines)==1,'Retained environment mismatch')
    print('RETAINED SYNTHETIC SCHEMA / DISABLED ROLE / ORIGINAL KEY: VERIFIED',flush=True)

def smoke(src,prev,folder,d,node):
    for n in SERVER+list(OLD)+[NEW]:
        file=folder/n;file.parent.mkdir(parents=True,exist_ok=True);file.write_bytes(src[n])
        if file.suffix in ('.cjs','.js','.mjs'):d.run([node,'--check',file])
        if file.suffix=='.py':compile(file.read_bytes(),str(file),'exec')
    need(b'?v=7' in prev[W+'business-registration-pilot.html'] and b'pilot-evidence-location' not in prev[W+'business-registration-pilot.html'],'Unexpected accepted page')
    need(b'?v=8' in src[W+'business-registration-pilot.html'] and b'pilot-evidence-location' in src[W+'business-registration-pilot.html'],'Candidate stage missing')
    d.run([node,'-e',"const m=require(process.argv[1]);if(typeof m.createGateway!=='function')process.exit(1)",folder/P/'synthetic-evidence-pilot-gateway.cjs'])
    print('SYNTHETIC EVIDENCE RELEASE ARCHIVE / MODULE GRAPH: PASSED',flush=True)
def deploy(src,prev,folder,d,a,h,b,worker,recover=False):
    need(os.geteuid()==0,'Use sudo')
    need(all(not p.exists() and not p.is_symlink() for p in [UNIT,CLEAN,TIMER]),'Existing evidence systemd units require review')
    if recover:root_owned(DEST,directory=True)
    else:need(not DEST.exists() and not DEST.is_symlink(),'Existing evidence pilot installation requires explicit recovery')
    need(d.run(['systemctl','is-active','teyza-identity-pilot.service'])=='active','Identity pilot inactive')
    need(not d.run(['ss','-H','-ltn','sport = :8791']),'Evidence loopback port occupied')
    pid=d.run(['systemctl','show','teyza-identity-pilot.service','-p','MainPID','--value'])
    need(pid.isdigit() and int(pid)>1,'Identity service PID unavailable')
    node=Path(os.readlink('/proc/'+pid+'/exe'))
    staff=Path(d.run(['systemctl','show','teyza-staff.service','-p','WorkingDirectory','--value']))
    modules=staff/'node_modules';need(node.is_file() and (modules/'pg'/'package.json').is_file(),'Node / pg unavailable')
    smoke(src,prev,folder,d,node)
    b.business_permissions(d);a.no_active(d)
    env=ROOT/'pilot.env'
    need(env.is_file() and not env.is_symlink() and env.stat().st_uid==0 and stat.S_IMODE(env.stat().st_mode)==0o600,'Unexpected identity config')
    lines=env.read_text().splitlines()
    def value(name,pattern):
        vals=[x.split('=',1)[1] for x in lines if x.startswith(name+'=')]
        need(len(vals)==1 and re.fullmatch(pattern,vals[0]) is not None,'Identity configuration incomplete')
        return vals[0]
    uid=value('TEYZA_IDENTITY_PILOT_SMS_UID_SHA256','[a-f0-9]{64}')
    api=value('TEYZA_FIREBASE_WEB_API_KEY','AIza[A-Za-z0-9_-]{30,80}')
    value('TEYZA_IDENTITY_PILOT_BUSINESS_READY','true')
    key=a.invitation(d);need(key is not None,'Renew the existing private invitation first')
    records=d.sql("SELECT o.auth_uid FROM teyza_registration.owner_intake o JOIN teyza_registration.pilot_business_details b ON b.intake_id=o.intake_id WHERE o.state='pending_identity_review'").splitlines()
    need(len(records)==1 and hashlib.sha256(records[0].encode()).hexdigest()==uid,'Expected accepted original pilot identity')
    proof=b.primary_snapshot(d,True);wa=b.whatsapp_snapshot(d)
    details=d.sql("SELECT count(*)::text || ':' || md5(coalesce(string_agg(to_jsonb(b)::text,',' ORDER BY intake_id),'')) FROM teyza_registration.pilot_business_details b")
    need(proof.startswith('1:') and wa.startswith('1:') and details.startswith('1:'),'Accepted previous stages required')
    if recover:retained_preflight(src,d,uid,api)
    else:
        need(d.sql("SELECT (to_regclass('teyza_registration.pilot_evidence_assets') IS NULL AND to_regclass('teyza_registration.pilot_location_requests') IS NULL AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_evidence_pilot'))::text")=='true','Existing evidence schema requires review')
        need(subprocess.run(['getent','passwd',ROLE],stdout=subprocess.DEVNULL).returncode!=0,'Evidence OS account already exists')
    original={}
    for n,dest in OLD.items():
        path=ROOT/dest;need(path.is_file() and not path.is_symlink(),'Missing accepted browser source')
        original[n]=path.read_bytes();a.verify_previous(dest,original[n],prev[n])
    newPath=ROOT/'site/js/registration-evidence-location-pilot.mjs';need(not newPath.exists(),'Evidence browser module already exists')
    config=h.CONFIG.resolve(strict=True);oldconfig=config.read_bytes();patched=patch(oldconfig.decode())
    baseline=h.baseline();page_status,page_headers=h.headers('teyza.co.za',h.PAGE);need(page_status==200,'Pilot page unavailable')
    migration='\n'.join(src[n].decode() for n in MIGRATIONS)
    if not recover:d.sql('BEGIN;\n'+migration+'\nROLLBACK;')
    fixtures=worker.isolated_samples(folder)
    if recover:
        retained=DEST/P/'fixtures';root_owned(retained,directory=True)
        need({x.name for x in retained.iterdir()}=={x.name for x in fixtures.iterdir()},'Retained fixture set mismatch')
        for file in fixtures.iterdir():
            old=retained/file.name;root_owned(old,mode=0o644)
            need(old.read_bytes()==file.read_bytes(),'Retained synthetic fixture mismatch: '+file.name)
        print('RETAINED FIXTURES / FRESH ISOLATED SCANS: VERIFIED',flush=True)
    print('ACCEPTED BUSINESS / PRIVATE ROUTES / '+('RETAINED SQL' if recover else 'SQL DRY RUN')+': PASSED',flush=True)
    backup=Path(tempfile.mkdtemp(prefix='teyza-evidence-browser-backup-',dir='/root'));backup.chmod(0o700)
    shutil.copy2(config,backup/'nginx.conf')
    for n,dest in OLD.items():
        path=backup/dest;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(original[n])
    print('PRIVATE BROWSER BACKUP:',backup,flush=True)
    stage='isolated role and schema';created_role=False;created_os=False;created_root=False;config_changed=False;browser_changed=False;units=False
    try:
        need(config.read_bytes()==oldconfig,'NGINX config changed during preflight')
        for n,dest in OLD.items():need((ROOT/dest).read_bytes()==original[n],'Browser source changed during preflight')
        if recover:
            retained_preflight(src,d,uid,api)
            created_role=True
            d.sql('ALTER ROLE '+ROLE+' LOGIN')
            print('RETAINED ROLE: RE-ENABLED ONLY FOR RECOVERY',flush=True)
        else:
            d.run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',ROLE]);created_os=True
            d.sql('BEGIN;\n'+migration+'\nCOMMIT;');created_role=True
        permissions(d)
        need(d.run(['runuser','-u',ROLE,'--','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-h','/var/run/postgresql','-U',ROLE,'-d','teyza_staff','-c','SELECT current_user'])==ROLE,'Dedicated peer database login failed')
        stage='isolated service and fixture key'
        secret=DEST/'evidence.env'
        if not recover:
            DEST.mkdir(mode=0o755);created_root=True
            for n in SERVER:
                file=DEST/n;file.parent.mkdir(parents=True,exist_ok=True);file.write_bytes(src[n]);file.chmod(0o644)
            sampleDir=DEST/P/'fixtures';sampleDir.mkdir(mode=0o755)
            for file in fixtures.iterdir():shutil.copy2(file,sampleDir/file.name)
            fd=os.open(secret,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
            with os.fdopen(fd,'w') as stream:
                stream.write('TEYZA_EVIDENCE_DB_URL='+DBURL+'\nTEYZA_EVIDENCE_UID_SHA256='+uid+'\nTEYZA_FIREBASE_WEB_API_KEY='+api+'\nTEYZA_EVIDENCE_KEY='+secrets.token_hex(32)+'\n')
        units=True
        UNIT.write_text(f"""[Unit]
Description=Teyza private synthetic evidence pilot
After=postgresql.service teyza-identity-pilot.service network-online.target
[Service]
Type=simple
User={ROLE}
Group={ROLE}
WorkingDirectory={DEST/P}
EnvironmentFile={secret}
Environment=NODE_PATH={modules}
ExecStart={node} {DEST/P/'synthetic-evidence-pilot-gateway.cjs'}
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
TasksMax=32
[Install]
WantedBy=multi-user.target
""")
        # Only synthetic tables are cleaned. Delete the location first, then
        # image rows. No actual user images or GPS data can enter this pilot.
        cleanup="BEGIN; SELECT pg_advisory_xact_lock(7348627,1); DELETE FROM teyza_registration.pilot_location_requests l WHERE synthetic_only AND (recorded_at < now()-interval '24 hours' OR EXISTS(SELECT 1 FROM teyza_registration.pilot_evidence_assets e WHERE e.intake_id=l.intake_id AND e.synthetic_only AND e.recorded_at < now()-interval '24 hours')); DELETE FROM teyza_registration.pilot_evidence_assets WHERE synthetic_only AND recorded_at < now()-interval '24 hours'; COMMIT;"
        CLEAN.write_text('[Unit]\nDescription=Remove expired synthetic Teyza evidence\n[Service]\nType=oneshot\nUser=postgres\nExecStart=/usr/bin/psql -X -q -v ON_ERROR_STOP=1 -d teyza_staff -c "'+cleanup+'"\nNoNewPrivileges=true\nProtectSystem=strict\nProtectHome=true\nPrivateTmp=true\n')
        TIMER.write_text('[Unit]\nDescription=Teyza synthetic pilot retention\n[Timer]\nOnBootSec=5min\nOnUnitActiveSec=15min\nPersistent=true\n[Install]\nWantedBy=timers.target\n')
        units=True
        for path in [UNIT,CLEAN,TIMER]:path.chmod(0o644)
        d.run(['systemctl','daemon-reload']);d.run(['systemctl','start',UNIT.name])
        for _ in range(15):
            try:
                health=json.loads(d.run(['curl','--disable','-fsS','--max-time','3','http://127.0.0.1:8791/health']))
                if health.get('syntheticOnly') is True:break
            except Exception:pass
            time.sleep(1)
        else:raise RuntimeError('Synthetic loopback service did not start')
        need(re.fullmatch(r'.*\b127\.0\.0\.1:8791\b.*',d.run(['ss','-H','-ltn','sport = :8791'])) is not None,'Unexpected evidence listener')
        stage='loopback route security'
        for action in ACTIONS:
            wait_gateway_denial(lambda action=action:direct_request(action),404,'LOOPBACK UNINVITED '+action,attempts=1)
            wait_gateway_denial(lambda action=action:direct_request(action,key),401,'LOOPBACK UNAUTHENTICATED '+action,attempts=1)
        print('LOOPBACK ROUTES: ALL SIX UNINVITED HTTP 404 / UNAUTHENTICATED HTTP 401',flush=True)
        d.run(['systemctl','start',CLEAN.name]);d.run(['systemctl','enable','--now',TIMER.name])
        stage='install private browser and exact routes'
        browser_changed=True
        for n,dest in OLD.items():d.put(ROOT/dest,src[n])
        d.put(newPath,src[NEW])
        d.put(config,patched.encode());config_changed=True
        d.run(['nginx','-t']);d.run(['systemctl','reload','nginx'])
        stage='private route / previous service acceptance'
        # Wait for the new nginx workers before accepting the exact JSON
        # denial from each route. Never treat an old 503 as an accepted denial.
        for action in ACTIONS:
            post=action!='readiness'
            wait_gateway_denial(lambda:d.request(PREFIX+'/'+action,post=post),404,'NGINX UNINVITED '+action)
            wait_gateway_denial(lambda:d.request(PREFIX+'/'+action,key=key,post=post),401,'NGINX UNAUTHENTICATED '+action)
            print('NGINX '+action.upper()+': HTTP 404 / HTTP 401 VERIFIED',flush=True)
        for n,dest in {**OLD,NEW:'site/js/registration-evidence-location-pilot.mjs'}.items():
            status,body=d.request('/'+dest[5:]+'?v=8')
            need(status==200 and body.replace('\r\n','\n')==src[n].decode().replace('\r\n','\n'),'Served source mismatch: '+dest)
        need(h.baseline()==baseline,'Existing website, directory or Admin protection changed')
        h.verify_page(h.effective_headers(page_headers));permissions(d);b.business_permissions(d)
        need(b.primary_snapshot(d,True)==proof and b.whatsapp_snapshot(d)==wa,'Contact proof changed')
        need(d.sql("SELECT count(*)::text || ':' || md5(coalesce(string_agg(to_jsonb(b)::text,',' ORDER BY intake_id),'')) FROM teyza_registration.pilot_business_details b")==details,'Business details changed')
        need(empty_records(d),'Unexpected synthetic records during installation')
        d.run(['systemctl','enable',UNIT.name])
        print('SEPARATE EVIDENCE ROLE / LOOPBACK SERVICE: PASSED')
        print('UNINVITED / UNAUTHENTICATED ROUTES: DENIED')
        print('SYNTHETIC RETENTION TIMER: ACTIVE')
        print('ORIGINAL PHONE / WHATSAPP / BUSINESS DETAILS: PRESERVED')
        print('REAL DOCUMENTS / REAL GPS / PUBLIC SIGNUP / APPROVAL / PAYMENTS: DISABLED')
        print('PRIVATE_CODE='+key,flush=True)
        print('SYNTHETIC EVIDENCE AND CLAIM BROWSER PILOT: INSTALLED',flush=True)
    except Exception as exc:
        print('INSTALLATION STOPPED AT: '+stage,flush=True)
        print('FAILURE: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True)
        errors=[]
        def restore(label,fn):
            try:fn()
            except Exception:errors.append(label)
        if config_changed:
            restore('NGINX config',lambda:d.put(config,oldconfig));restore('NGINX check',lambda:d.run(['nginx','-t']));restore('NGINX reload',lambda:d.run(['systemctl','reload','nginx']))
        if browser_changed:
            for n,dest in OLD.items():restore(dest,lambda n=n,dest=dest:d.put(ROOT/dest,original[n]))
            restore('new browser module',lambda:newPath.unlink(missing_ok=True))
        if units:
            for unit in [TIMER,UNIT]:
                restore(unit.name,lambda unit=unit:d.run(['systemctl','disable','--now',unit.name]))
            for unit in [UNIT,CLEAN,TIMER]:restore(unit.name+' file',lambda unit=unit:unit.unlink(missing_ok=True))
            restore('systemd reload',lambda:d.run(['systemctl','daemon-reload']))
        if created_role:restore('disable evidence role',lambda:d.sql('ALTER ROLE '+ROLE+' NOLOGIN'))
        # Retain the root-only key and synthetic schema after a committed
        # migration, so no ciphertext is orphaned if a concurrent pilot ran.
        if created_root and not created_role:restore('candidate source',lambda:shutil.rmtree(DEST))
        if created_os and not created_role:restore('OS account',lambda:d.run(['userdel',ROLE]))
        if created_role:print('ADDITIVE SYNTHETIC SCHEMA / KEY RETAINED; EVIDENCE ROLE DISABLED; REVIEW BEFORE RETRY')
        print('ROLLBACK: '+('REVIEW '+', '.join(errors) if errors else 'PREVIOUS BROWSER RESTORED'),flush=True)
        raise SystemExit(1)
def main():
    ap=argparse.ArgumentParser();ap.add_argument('bundle',type=Path);ap.add_argument('--expected-sha256',required=True)
    ap.add_argument('--previous-bundle',type=Path,required=True);ap.add_argument('--previous-sha256',required=True)
    mode=ap.add_mutually_exclusive_group(required=True);mode.add_argument('--check-bundle',action='store_true');mode.add_argument('--apply',action='store_true')
    ap.add_argument('--recover',action='store_true')
    args=ap.parse_args()
    if args.recover and not args.apply:ap.error('--recover requires --apply')
    src=load(args.bundle,args.expected_sha256,FILES);prev=load(args.previous_bundle,args.previous_sha256,OLD)
    with tempfile.TemporaryDirectory(prefix='teyza-evidence-browser-',dir=None if args.check_bundle else '/run') as work:
        folder=Path(work);folder.chmod(0o755)
        d,a,h,b,worker=[helper(src,folder,Path(name).name) for name in HELPERS]
        if args.check_bundle:
            smoke(src,prev,folder,d,shutil.which('node') or 'node')
            return
        deploy(src,prev,folder,d,a,h,b,worker,recover=args.recover)
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,subprocess.TimeoutExpired) as exc:
        print('STOPPED: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True);raise SystemExit(1)
