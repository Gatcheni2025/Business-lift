#!/usr/bin/env python3
"""Install a private website identity pilot, not public registration.

No Google Cloud administration, SMS, payments, canonical owner creation,
staff restart or changes to the existing Stage 1 gateway. Only exact
invitation-gated pilot routes are added to the existing website.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tempfile
import time
import zipfile

P='services/teyza-vps-registration/'
W='web/app-first/public/'
SERVER_FILES=('identity-pilot-gateway.cjs','owner-auth-compat.cjs','owner-intake-service.cjs')
FILES=tuple(P+n for n in ('deploy-identity-pilot.py','deploy-registration-entry.py','006_identity_pilot_role.sql',*SERVER_FILES))+tuple(W+n for n in (
 'business-registration-pilot.html','business-registration-form.css','js/registration-identity-pilot.mjs','js/registration-identity-pilot-model.mjs','js/registration-pilot-firebase.mjs'))
ROOT=Path('/opt/teyza-registration-pilot')
ROLE='teyza_registration_intake'
SERVICE='teyza-identity-pilot.service'
UNIT=Path('/etc/systemd/system')/SERVICE
DB_URL='postgresql://'+ROLE+'@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql'
PREFIX='/api/registration/v1/identity-pilot'
ASSETS={
 '/business-registration-pilot.html':('business-registration-pilot.html','text/html'),
 '/business-registration-pilot.css':('business-registration-form.css','text/css'),
 '/js/registration-identity-pilot.mjs':('js/registration-identity-pilot.mjs','application/javascript'),
 '/js/registration-identity-pilot-model.mjs':('js/registration-identity-pilot-model.mjs','application/javascript'),
 '/js/registration-pilot-firebase.mjs':('js/registration-pilot-firebase.mjs','application/javascript'),
}

def require(condition,message):
    if not condition:raise RuntimeError(message)

def run(args,*,data=None,cwd=None,timeout=30):
    result=subprocess.run([str(a) for a in args],input=data,text=True,cwd=cwd,
                          capture_output=True,timeout=timeout)
    if result.returncode:raise RuntimeError(str(args[0])+' command failed')
    return result.stdout.strip()

def sql(statement):
    return run(['runuser','-u','postgres','--','psql','-X','-qAt',
                '-v','ON_ERROR_STOP=1','-d','teyza_staff','-c',statement])

def get_bundle(path,digest):
    require(re.fullmatch(r'[a-f0-9]{64}',digest) is not None,'Invalid archive digest')
    require(path.is_file() and path.stat().st_size<=2_000_000,'Unexpected archive size')
    require(hashlib.sha256(path.read_bytes()).hexdigest()==digest,'Archive checksum mismatch')
    with zipfile.ZipFile(path) as z:
        entries=[i for i in z.infolist() if not i.is_dir()]
        require(len(entries)==len(FILES) and {i.filename for i in entries}==set(FILES),'Unexpected archive contents')
        require(all(i.file_size<=250_000 for i in entries),'Unexpected source size')
        return {name:z.read(name).decode('utf-8') for name in FILES}

def helper_from_bundle(source,folder):
    path=folder/'deploy-registration-entry.py'
    path.write_text(source[P+'deploy-registration-entry.py'])
    spec=importlib.util.spec_from_file_location('entry_helper',path)
    h=importlib.util.module_from_spec(spec);spec.loader.exec_module(h)
    return h

def patch_config(old,h):
    require(old.count('root '+str(h.ROOT)+';')==1 and old.count(h.BLOCK)==1 and old.count(h.ENTRY)==1,
            'Unexpected public website route configuration')
    require(old.count('server_name teyza.co.za www.teyza.co.za;')==2,'Unexpected main domain virtual hosts')
    require(not any(('location = '+path+' ') in old for path in [*ASSETS,PREFIX+'/readiness',PREFIX+'/intake']),
            'Existing pilot routes found; inspect instead of overwriting')
    routes=[]
    for url,(name,mime) in ASSETS.items():
        # Exact static resources only, no directory or arbitrary file alias.
        dest=ROOT/'site'/name
        routes.append('location = '+url+' { limit_except GET { deny all; } types { } default_type '+mime+'; alias '+str(dest)+'; }')
    for name,method in [('readiness','GET'),('intake','POST')]:
        routes.append('location = '+PREFIX+'/'+name+' { limit_except '+method+' { deny all; } '
            'client_max_body_size 1k; access_log off; proxy_pass http://127.0.0.1:8790; '
            'proxy_http_version 1.1; proxy_set_header Connection close; proxy_set_header Host $host; '
            'proxy_set_header Cookie ""; proxy_set_header X-Forwarded-For ""; '
            'proxy_set_header Authorization $http_authorization; proxy_set_header Origin $http_origin; '
            'proxy_set_header X-Teyza-Pilot-Key $http_x_teyza_pilot_key; proxy_connect_timeout 3s; proxy_read_timeout 30s; }')
    return old.replace(h.BLOCK,'\n    '.join(routes)+'\n    '+h.BLOCK,1)

def write_server(folder,source):
    folder.mkdir(parents=True,exist_ok=True,mode=0o755)
    for name in SERVER_FILES:
        path=folder/name;path.write_text(source[P+name],encoding='utf-8');path.chmod(0o644)

def validate_modules(node,folder):
    for name in SERVER_FILES:run([node,'--check',folder/name])
    run([node,'-e',"const x=require(process.argv[1]);if(typeof x.createPilot!=='function')process.exit(1)",folder/SERVER_FILES[0]],cwd=folder)

def check_bundle(source,h,folder,node='node'):
    server=folder/'server';write_server(server,source);validate_modules(node,server)
    for _,(name,_) in ASSETS.items():
        if name.endswith('.mjs'):
            path=folder/Path(name).name;path.write_text(source[W+name]);run([node,'--check',path])
    fixture='server { server_name teyza.co.za www.teyza.co.za; }\nserver { server_name teyza.co.za www.teyza.co.za; root '+str(h.ROOT)+';\n'+h.ENTRY+'\n'+h.BLOCK+'\n}'
    patched=patch_config(fixture,h)
    require(patched.count(h.BLOCK)==1 and patched.count(h.ENTRY)==1 and patched.count('proxy_pass http://127.0.0.1:8790;')==2,'Pilot routing isolation failed')
    try:patch_config(patched,h)
    except RuntimeError:pass
    else:raise RuntimeError('Repeated proxy patch not rejected')
    print('IDENTITY PILOT ARCHIVE / MODULE GRAPH / EXACT ROUTES: PASSED',flush=True)

def web_status(host,path,method='GET',key=None,body=False):
    args=['curl','--disable','--noproxy','*','--resolve',host+':443:127.0.0.1',
          '--silent','--show-error','--max-time','12']
    data=None
    if key is not None:
        require(re.fullmatch(r'[a-f0-9]{64}',key) is not None,'Invalid pilot key')
        args+=['--config','-'];data='header = "X-Teyza-Pilot-Key: '+key+'"\n'
    if method=='POST':args+=['-X','POST','-H','Origin: https://teyza.co.za','-H','Content-Type: application/json','--data','{"intent":"new_business"}']
    if not body:args+=['--output','/dev/null','--write-out','%{http_code}']
    out=run(args+['https://'+host+path],data=data)
    return out if body else int(out)

def baseline():
    routes=[('teyza.co.za','/business-register.html','GET'),
            ('teyza.co.za','/api/registration/v1/readiness','GET'),
            ('api.teyza.co.za','/health','GET'),
            ('admin.teyza.co.za','/admin/','GET'),
            ('admin.teyza.co.za','/admin/staff-v72-owner-review.js','GET'),
            ('admin.teyza.co.za','/admin/registrations/identity/list','POST')]
    vals=[web_status(*r) for r in routes]
    require(vals[0]==200 and vals[1]==503 and vals[2:5]==[200,200,200] and vals[5] in (401,403),'Existing website / Admin baseline failed')
    require(run(['systemctl','is-active','teyza-registration-stage1.service'])=='active','Existing Stage 1 is inactive')
    health=json.loads(run(['curl','--disable','--noproxy','*','-fsS','--max-time','5','http://127.0.0.1:8789/health']))
    require(health.get('mode')=='read_only' and health.get('publicRegistrationEnabled') is False,'Existing Stage 1 acceptance failed')
    return vals

def check_role():
    result=sql("""
SELECT (
 has_function_privilege('teyza_registration_intake','teyza_registration.record_owner_intake(uuid,text,text,text,text,text)','EXECUTE')
 AND NOT has_function_privilege('teyza_registration_intake','teyza_registration.admin_owner_intake_queue(bytea,integer)','EXECUTE')
 AND NOT has_function_privilege('teyza_registration_intake','teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)','EXECUTE')
 AND NOT has_any_column_privilege('teyza_registration_intake','teyza_registration.owner_intake','SELECT,INSERT,UPDATE,REFERENCES')
 AND NOT has_any_column_privilege('teyza_registration_intake','teyza_registration.applications','SELECT,INSERT,UPDATE,REFERENCES')
 AND NOT has_any_column_privilege('teyza_registration_intake','teyza_registration.private_evidence','SELECT,INSERT,UPDATE,REFERENCES')
 AND NOT has_any_column_privilege('teyza_registration_intake','teyza.accounts','SELECT,INSERT,UPDATE,REFERENCES')
 AND NOT has_any_column_privilege('teyza_registration_intake','teyza.staff_sessions','SELECT,INSERT,UPDATE,REFERENCES')
 AND NOT has_schema_privilege('teyza_registration_intake','teyza_registration','CREATE')
 AND NOT has_schema_privilege('teyza_registration_intake','teyza','CREATE')
)::text
""")
    require(result=='true','Unexpected pilot database permissions')

def runtime():
    require(run(['systemctl','is-active','teyza-staff.service'])=='active','Staff service inactive')
    pid=run(['systemctl','show','teyza-staff.service','-p','MainPID','--value'])
    require(pid.isdigit() and int(pid)>1,'No running staff process')
    node=Path(os.readlink('/proc/'+pid+'/exe'))
    root=Path(run(['systemctl','show','teyza-staff.service','-p','WorkingDirectory','--value']))
    modules=root/'node_modules'
    require(node.is_file() and node.name in ('node','nodejs') and (modules/'pg/package.json').is_file(),'Existing Node/pg unavailable')
    require(all(re.fullmatch(r'/[A-Za-z0-9_./-]+',str(x)) for x in (node,modules)),'Unexpected runtime path')
    require(re.fullmatch(r'v(22|23|24|25|26)\.\d+\.\d+',run([node,'--version'])) is not None,'Node 22+ required')
    return node,modules

def install(source,h,node,modules,config,old,patched,before):
    created_user=created_role=created_root=created_unit=config_changed=False
    key=secrets.token_hex(32)
    expires=int(time.time()*1000)+4*60*60*1000
    firebase=re.search(r"apiKey:\s*['\"](AIza[A-Za-z0-9_-]{30,80})['\"]",source[W+'js/registration-pilot-firebase.mjs'])
    require(firebase is not None,'Existing public Auth configuration unavailable')
    backup=Path(tempfile.mkdtemp(prefix='teyza-identity-pilot-backup-',dir='/root'));backup.chmod(0o700)
    shutil.copy2(config,backup/'nginx.conf');meta=config.stat()
    stage='dedicated pilot account'
    try:
        run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',ROLE]);created_user=True
        ROOT.mkdir(mode=0o755);created_root=True
        server=ROOT/'server';write_server(server,source)
        for name in SERVER_FILES:run(['runuser','-u',ROLE,'--',node,'--check',server/name])
        run(['runuser','-u',ROLE,'--',node,'-e',"if(typeof require(process.argv[1]).createPilot!=='function')process.exit(1)",server/SERVER_FILES[0]])
        for _,(name,_) in ASSETS.items():
            dest=ROOT/'site'/name;dest.parent.mkdir(parents=True,exist_ok=True,mode=0o755)
            dest.write_text(source[W+name],encoding='utf-8');dest.chmod(0o644)
        stage='narrow PostgreSQL function role'
        sql('BEGIN;\n'+source[P+'006_identity_pilot_role.sql']+'\nCOMMIT;');created_role=True;check_role()
        probe="""const {Pool}=require('pg');const db=new Pool({connectionString:process.env.TEYZA_IDENTITY_PILOT_DB_URL,connectionTimeoutMillis:5000});
(async()=>{try{const r=(await db.query('SELECT current_user AS u,current_database() AS d')).rows[0];if(r.u!=='teyza_registration_intake'||r.d!=='teyza_staff')throw Error();}catch{process.exitCode=1;}finally{await db.end();}})();"""
        run(['runuser','-u',ROLE,'--','env','NODE_PATH='+str(modules),'TEYZA_IDENTITY_PILOT_DB_URL='+DB_URL,node,'-e',probe])
        stage='isolated loopback pilot service'
        env=ROOT/'pilot.env'
        env.write_text('TEYZA_IDENTITY_PILOT_DB_URL='+DB_URL+'\nTEYZA_FIREBASE_WEB_API_KEY='+firebase.group(1)+'\nTEYZA_IDENTITY_PILOT_SHA256='+hashlib.sha256(key.encode()).hexdigest()+'\nTEYZA_IDENTITY_PILOT_EXPIRES_AT='+str(expires)+'\n')
        env.chmod(0o600)
        UNIT.write_text(f"""[Unit]
Description=Teyza private registration identity pilot
After=postgresql.service network-online.target
Wants=network-online.target

[Service]
Type=simple
User={ROLE}
Group={ROLE}
WorkingDirectory={server}
EnvironmentFile={env}
Environment=NODE_PATH={modules}
ExecStart={node} {server/SERVER_FILES[0]}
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
        run(['systemctl','daemon-reload']);run(['systemctl','start',SERVICE])
        for _ in range(15):
            try:
                health=json.loads(run(['curl','--disable','--noproxy','*','-fsS','--max-time','4','http://127.0.0.1:8790/health']))
                if health.get('mode')=='identity_only' and health.get('publicRegistrationEnabled') is False:break
            except Exception:pass
            time.sleep(1)
        else:raise RuntimeError('Loopback identity pilot failed health check')
        listeners=run(['ss','-H','-ltn','sport = :8790'])
        require(len(listeners.splitlines())==1 and re.search(r'\b127\.0\.0\.1:8790\b',listeners) is not None,'Unexpected pilot listener')
        print('ISOLATED IDENTITY SERVICE: ACTIVE',flush=True)
        stage='exact website pilot routes'
        h.atomic(config,patched.encode('utf-8'),meta);config_changed=True
        run(['nginx','-t']);run(['systemctl','reload','nginx'])
        for _ in range(12):
            try:
                if web_status('teyza.co.za','/business-registration-pilot.html')==200:break
            except Exception:pass
            time.sleep(1)
        else:raise RuntimeError('Pilot website unavailable')
        stage='public route and security acceptance'
        require(all(web_status('teyza.co.za',path)==200 for path in ASSETS),'Pilot website assets unavailable')
        require(web_status('teyza.co.za',PREFIX+'/readiness')==404,'Uninvited readiness not denied')
        require(web_status('teyza.co.za',PREFIX+'/intake','POST')==404,'Uninvited intake not denied')
        ready=json.loads(web_status('teyza.co.za',PREFIX+'/readiness',key=key,body=True))
        require(ready.get('enabled') is True and ready.get('mode')=='identity_only' and ready.get('publicRegistrationEnabled') is False,'Pilot readiness failed')
        require(web_status('teyza.co.za',PREFIX+'/intake','POST',key=key)==401,'Unauthenticated intake not denied')
        require(web_status('teyza.co.za','/api/registration/v1/draft','POST')==503,'Full registration draft route unexpectedly enabled')
        require(baseline()==before,'Existing public endpoint or Admin status changed')
        check_role()
        run(['systemctl','enable',SERVICE])
        # Root-only invitation retrieval. Do not print the code in the
        # deployment transcript or pass it in a URL, shell arg or log.
        secret=ROOT/'pilot-code.once'
        fd=os.open(secret,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'w') as f:f.write(key+'\n')
        print('PRIVATE WEBSITE PILOT: INSTALLED')
        print('UNINVITED / UNAUTHENTICATED INTAKE: DENIED')
        print('DEDICATED DATABASE FUNCTION ROLE: PASSED')
        print('PUBLIC REGISTRATION / SMS / PAYMENTS: DISABLED')
        print('EXISTING ADMIN / WEBSITE / DIRECTORY / STAGE 1: UNCHANGED')
        print('PRIVATE INVITATION: GENERATED (4 hours; retrieve separately, never share)')
        print('IDENTITY PILOT INSTALLATION PASSED',flush=True)
    except Exception:
        print('PILOT INSTALLATION STOPPED AT:',stage,flush=True)
        failures=[]
        def cleanup(label,action):
            try:action()
            except Exception:failures.append(label)
        if config_changed:
            cleanup('restore NGINX configuration',lambda:h.atomic(config,old,meta))
            cleanup('validate restored configuration',lambda:run(['nginx','-t']))
            cleanup('reload restored configuration',lambda:run(['systemctl','reload','nginx']))
        if created_unit:
            cleanup('stop pilot',lambda:run(['systemctl','stop',SERVICE]))
            subprocess.run(['systemctl','disable',SERVICE],capture_output=True,timeout=20)
            cleanup('remove pilot unit',lambda:UNIT.unlink(missing_ok=True))
            cleanup('daemon reload',lambda:run(['systemctl','daemon-reload']))
        if created_role:cleanup('pilot role',lambda:sql('BEGIN; DROP OWNED BY teyza_registration_intake; DROP ROLE teyza_registration_intake; COMMIT;'))
        if created_root:cleanup('pilot files',lambda:shutil.rmtree(ROOT))
        if created_user:cleanup('pilot user',lambda:run(['userdel',ROLE]))
        print('ROLLBACK:', 'CHECK '+', '.join(failures) if failures else 'COMPLETE',flush=True)
        raise SystemExit('Pilot deployment stopped. No existing registration or staff records changed.')

def main():
    parser=argparse.ArgumentParser();parser.add_argument('bundle',type=Path);parser.add_argument('--expected-sha256',required=True)
    mode=parser.add_mutually_exclusive_group();mode.add_argument('--apply',action='store_true');mode.add_argument('--check-bundle',action='store_true')
    args=parser.parse_args()
    source=get_bundle(args.bundle,args.expected_sha256.lower())
    with tempfile.TemporaryDirectory(prefix='teyza-pilot-bundle-') as td:
        folder=Path(td);h=helper_from_bundle(source,folder)
        if args.check_bundle:check_bundle(source,h,folder);return
        require(os.geteuid()==0,'Run with sudo')
        require(not ROOT.exists() and not UNIT.exists(),'Existing pilot installation found; inspect instead of overwriting')
        for kind in ('passwd','group'):
            require(subprocess.run(['getent',kind,ROLE],capture_output=True).returncode==2,'Existing pilot OS account/group found')
        require(sql("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='teyza_registration_intake')::text")=='false','Existing pilot DB role found')
        require(run(['ss','-H','-ltn','sport = :8790'])=='','Port 8790 already in use')
        node,modules=runtime()
        config=h.CONFIG.resolve(strict=True);old=config.read_bytes();patched=patch_config(old.decode('utf-8'),h)
        before=baseline()
        check_bundle(source,h,folder,node)
        # Database schema and new permissions are dry-run before any install.
        sql('BEGIN;\n'+source[P+'006_identity_pilot_role.sql']+'\nROLLBACK;')
        print('PILOT PRECHECK: PASSED',flush=True)
        if args.apply:install(source,h,node,modules,config,old,patched,before)
        else:print('DRY RUN COMPLETE. No changes made.',flush=True)
if __name__=='__main__':
    try:main()
    except RuntimeError as e:raise SystemExit(str(e))
