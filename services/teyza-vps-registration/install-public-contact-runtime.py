#!/usr/bin/env python3
"""Limited contact-only runtime. Default is preflight; --apply expressly opens
only sign-in and phone/contact verification, with a persistent notice.
No evidence, membership, checkout, Admin decisions, or listing publication.
"""
import argparse,hashlib,importlib.util,io,json,os,re,shutil,stat,subprocess,tempfile,time,zipfile
from pathlib import Path
P='services/teyza-vps-registration/'
NAMES=["fix-pilot-csp.py","public-contact-runtime.cjs","public-contact-gateway.cjs","identity-pilot-gateway.cjs","owner-auth-compat.cjs","owner-intake-service.cjs","twilio-phone-service.cjs"]
FILES={P+n for n in NAMES}
ROOT=Path('/opt/teyza-public-contact')
PAGE=Path('/opt/teyza-public-registration-site/business-registration-public.html')
SITE='/business-registration-public.html'
CONFIG=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
PILOT=Path('/opt/teyza-registration-pilot/pilot.env')
UNIT=Path('/etc/systemd/system/teyza-public-contact.service')
ZONE=Path('/etc/nginx/conf.d/teyza-public-contact-rate.conf')
SERVICE=UNIT.name
ROLE='teyza_public_contact'
PREFIX='/api/registration/v1/public-intake'
ACTIONS=['readiness','intake','phone/status','phone/send','phone/confirm','whatsapp/status','whatsapp/save','whatsapp/send','whatsapp/confirm']
BLOCK=r'location ~ ^/(?:admin(?:\.html)?|pay(?:\.html)?|ads(?:\.html)?|business-register(?:\.html)?|business-listing-pay(?:\.html)?|claim(?:\.html)?|work(?:\.html)?|agents(?:\.html)?|preview|staff|api|webhooks?)(?:/|$) { return 503; }'
REQUIRED={'TEYZA_FIREBASE_WEB_API_KEY':r'AIza[A-Za-z0-9_-]{30,80}','TEYZA_TWILIO_ACCOUNT_SID':r'AC[a-fA-F0-9]{32}','TEYZA_TWILIO_VERIFY_SERVICE_SID':r'VA[a-fA-F0-9]{32}','TEYZA_TWILIO_API_KEY_SID':r'SK[a-fA-F0-9]{32}','TEYZA_TWILIO_API_KEY_SECRET':r'[A-Za-z0-9_-]{20,128}'}
NOTICE='Contact verification only: full business applications, document uploads, membership and payments are not open. Continue only if you wish to save your contact verification for later.'
def need(x,msg):
    if not x:raise RuntimeError(msg)
def run(args,timeout=35):
    p=subprocess.run([str(x) for x in args],capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(Path(str(args[0])).name+' check failed (exit '+str(p.returncode)+')')
    return p.stdout.decode().strip()
def sql(q):
    return run(['runuser','-u','postgres','--','/usr/bin/psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-c',q])
def archive(path,digest):
    with Path(path).open('rb') as f:b=f.read(2000001)
    need(len(b)<=2000000 and re.fullmatch('[a-f0-9]{64}',digest) and hashlib.sha256(b).hexdigest()==digest,'Bundle checksum mismatch')
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        entries=z.infolist();dirs={str(d)+'/' for p in FILES for d in Path(p).parents if str(d)!='.'}
        members=[x for x in entries if not x.is_dir()]
        need(len({x.filename for x in entries})==len(entries) and all(x.filename in dirs and x.file_size==0 for x in entries if x.is_dir()),'Unexpected archive directories')
        need(len(members)==len(FILES) and {x.filename for x in members}==FILES and all(x.file_size<250000 and stat.S_IFMT(x.external_attr>>16) in (0,stat.S_IFREG) for x in members),'Unexpected runtime files')
        return {p:z.read(p) for p in FILES}
def read_credentials(raw):
    text=raw.decode()
    values={}
    for key,pattern in REQUIRED.items():
        found=re.findall(r'^'+key+r'=([^\r\n]+)$',text,re.M)
        need(len(found)==1 and re.fullmatch(pattern,found[0]) is not None,'Existing verified provider configuration missing: '+key)
        values[key]=found[0]
    return values
def patch_page(page):
    anchor=b'<div class="notice" id="pilot-notice"'
    need(page.count(anchor)==1 and b'No invitation is required.' in page and b'id="pilot-key"' not in page,'Unexpected installed registration page')
    banner=('<p class="notice" role="note">'+NOTICE+'</p>\n').encode()
    return page.replace(anchor,banner+anchor,1)
def patch_config(old,h,headers,pilot_headers):
    need(old.count(BLOCK)==1 and old.count('server_name teyza.co.za www.teyza.co.za;')==2 and PREFIX not in old,'Unexpected main website routing')
    pattern=r'(?m)^[ \t]*location = '+re.escape(SITE)+r' \{[^\n]*\}[ \t]*$'
    found=list(re.finditer(pattern,old))
    need(len(found)==1 and str(PAGE) in found[0].group(0),'Expected installed public page route')
    need(len(headers.get(h.CSP,[]))==1 and len(pilot_headers.get(h.CSP,[]))==1,'Expected existing security policies')
    target=h.effective_headers(headers)
    d=h.parse_policy(headers[h.CSP][0]);p=h.parse_policy(pilot_headers[h.CSP][0])
    need(d.get('connect-src')==["'self'"] and all(v in p.get('connect-src',[]) for v in h.AUTH_CONNECT),'Expected previously accepted social sign-in policy')
    d['connect-src']=["'self'",*h.AUTH_CONNECT]
    h.extend(d,'script-src',("'self'",*h.AUTH_SCRIPT),('default-src',))
    if 'script-src-elem' in d:h.extend(d,'script-src-elem',("'self'",*h.AUTH_SCRIPT))
    h.extend(d,'frame-src',(h.AUTH,),('child-src','default-src'))
    target[h.CSP]=['; '.join(' '.join([k,*v]) for k,v in d.items())+';']
    if target.get(h.COOP)==['same-origin']:
        need(pilot_headers.get(h.COOP)==['same-origin-allow-popups'],'Popup policy has not been accepted')
        target[h.COOP]=['same-origin-allow-popups']
    target['cache-control']=['no-store, max-age=0']
    headers_text=[]
    for k,vals in target.items():
        need(re.fullmatch('[a-z0-9-]+',k) and k not in ('set-cookie','location','content-disposition','authorization','www-authenticate'),'Unexpected page header')
        for v in vals:headers_text.append('add_header '+k+' '+h.header_value(v)+' always;')
    line='    location = '+SITE+' { limit_except GET { deny all; } types { } default_type "text/html; charset=utf-8"; alias '+str(PAGE)+'; expires off; '+' '.join(headers_text)+' }'
    result=old[:found[0].start()]+line+old[found[0].end():]
    routes=[]
    for action in ACTIONS:
        route=PREFIX+'/'+action
        routes.append('location = '+route+' { client_max_body_size 2k; limit_req zone=teyza_public_contact burst=8 nodelay; limit_req_status 429; proxy_connect_timeout 3s; proxy_read_timeout 40s; proxy_request_buffering on; proxy_http_version 1.1; proxy_set_header Connection close; proxy_set_header Authorization $http_authorization; proxy_set_header Origin $http_origin; proxy_set_header X-Forwarded-For ""; proxy_pass http://127.0.0.1:8793; access_log off; }')
    return result.replace(BLOCK,'\n    '.join(routes)+'\n    '+BLOCK,1),target
def role_check(login=False):
    expected='true' if login else 'false'
    q="""SELECT (rolcanlogin=%s AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit
    AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid)
    AND has_function_privilege(rolname,'teyza_registration.public_contact_admitted(text,text,text,text)','EXECUTE')
    AND has_function_privilege(rolname,'teyza_registration.public_contact_admit(uuid,text,text,text,text,text,text,boolean)','EXECUTE')
    AND NOT has_function_privilege(rolname,'teyza_registration.real_capture_grant(bytea,uuid,uuid,boolean)','EXECUTE')
    AND NOT has_function_privilege(rolname,'teyza_registration.public_final_admin_review(bytea,uuid,integer,text,jsonb,text,boolean,text,integer)','EXECUTE')
    AND NOT has_function_privilege(rolname,'teyza_registration.card_begin(text,text,text,text,uuid,text,text,boolean,boolean,boolean)','EXECUTE')
    AND NOT EXISTS(SELECT 1 FROM information_schema.tables t WHERE t.table_schema IN ('teyza','teyza_registration') AND t.table_type='BASE TABLE' AND has_table_privilege(rolname,format('%%I.%%I',t.table_schema,t.table_name),'SELECT,INSERT,UPDATE,DELETE'))
    )::text FROM pg_roles r WHERE rolname='teyza_public_contact';"""%expected
    need(sql(q)=='true','Public contact database grants are not in expected state')
    need(sql("SELECT count(*) FROM pg_roles WHERE rolname IN ('teyza_public_evidence','teyza_registration_payment','teyza_approved_listing_reader','teyza_real_review') AND NOT rolcanlogin")=='4','Other registration roles must remain locked')
def curl(host,route,method='GET',origin=False):
    args=['curl','--disable','--noproxy','*','--resolve',host+':443:127.0.0.1','-sS','--max-time','10','-w','\n%{http_code}']
    if origin:args+=['-H','Origin: https://teyza.co.za']
    if method=='POST':args+=['-H','Content-Type: application/json','--data','{}']
    out=run(args+['https://'+host+route],15)
    body,status=out.rsplit('\n',1);return int(status),body
def closed(h):
    for route in ('/api/registration/v1/public-evidence/entry-readiness','/api/registration/v1/public-evidence/upload','/api/registration/v1/public-evidence/card-start','/api/registration/v1/public-evidence/final-submit'):
        need(h.headers('teyza.co.za',route,'GET')[0]==503,'Unexpected open downstream route')
def main():
    a=argparse.ArgumentParser();a.add_argument('archive');a.add_argument('--sha256',required=True);a.add_argument('--apply',action='store_true');args=a.parse_args()
    need(os.geteuid()==0,'Sudo required')
    src=archive(args.archive,args.sha256)
    with tempfile.TemporaryDirectory(prefix='teyza-contact-preflight-') as tmp:
        helper=Path(tmp)/'csp.py';helper.write_bytes(src[P+'fix-pilot-csp.py'])
        spec=importlib.util.spec_from_file_location('csp',helper);h=importlib.util.module_from_spec(spec);spec.loader.exec_module(h)
        need(all(not x.exists() and not x.is_symlink() for x in (ROOT,UNIT,ZONE)),'Existing contact deployment; inspect instead of overwriting')
        need(subprocess.run(['getent','passwd',ROLE],capture_output=True).returncode==2 and subprocess.run(['getent','group',ROLE],capture_output=True).returncode==2,'Existing OS role needs review')
        need(run(['ss','-H','-ltn','sport = :8793'])=='','Contact port already in use')
        need(PAGE.is_file() and not PAGE.is_symlink() and PAGE.stat().st_uid==0,'Published registration page not found')
        need(PILOT.is_file() and not PILOT.is_symlink() and PILOT.stat().st_uid==0 and stat.S_IMODE(PILOT.stat().st_mode)==0o600,'Existing provider file not protected')
        for name in ('teyza-staff.service','teyza-identity-pilot.service','teyza-real-registration.service','nginx.service'):need(run(['systemctl','is-active',name])=='active','Required service inactive: '+name)
        before=h.baseline();closed(h)
        for action in ACTIONS:need(h.headers('teyza.co.za',PREFIX+'/'+action,'GET')[0]==503,'Public contact route not locked')
        role_check()
        pilot_old=PILOT.read_bytes();creds=read_credentials(pilot_old)
        need(pilot_old.count(b'TEYZA_IDENTITY_PILOT_SMS_READY=true\n')==1 and b'TEYZA_IDENTITY_PILOT_SMS_PROVIDER=twilio\n' in pilot_old,'Expected active Twilio pilot configuration')
        page_old=PAGE.read_bytes();page_new=patch_page(page_old)
        config=CONFIG.resolve(strict=True);old=config.read_bytes()
        status,headers=h.headers('teyza.co.za',SITE);ps,ph=h.headers('teyza.co.za','/business-registration-pilot.html')
        need(status==200 and ps==200,'Existing page unavailable')
        patched,target=patch_config(old.decode(),h,headers,ph)
        pid=run(['systemctl','show','teyza-staff.service','-p','MainPID','--value'])
        need(pid.isdigit() and int(pid)>1,'Existing staff process not available')
        node=Path('/proc/'+pid+'/exe').resolve(strict=True)
        modules=Path(run(['systemctl','show','teyza-staff.service','-p','WorkingDirectory','--value']))/'node_modules'
        need(node.name in ('node','nodejs') and (modules/'pg/package.json').is_file() and all(re.fullmatch(r'/[A-Za-z0-9_./-]+',str(x)) for x in (node,modules)),'Expected existing Node/pg runtime')
        need(re.fullmatch(r'v(22|23|24|25|26)\.\d+\.\d+',run([node,'--version'])) is not None,'Node 22+ required')
        for name in NAMES:
            if name.endswith('.cjs'):
                file=Path(tmp)/name;file.write_bytes(src[P+name]);run([node,'--check',file])
        print('CONTACT RUNTIME PREFLIGHT: PASSED; SCHEMA, PROVIDER CONFIGURATION AND ROUTE ISOLATION VERIFIED',flush=True)
        if not args.apply:
            print('NO CHANGES MADE; FULL REGISTRATION REMAINS LOCKED',flush=True);return
        backup=Path(tempfile.mkdtemp(prefix='teyza-contact-backup-',dir='/root'));backup.chmod(0o700)
        for source,name in ((config,'nginx.conf'),(PAGE,'page.html'),(PILOT,'pilot.env')):shutil.copy2(source,backup/name)
        print('ROLLBACK BACKUP:',backup,flush=True)
        user=created=role=pilot_changed=unit=zone=web=False
        try:
            # Retire overlapping pilot sends before enabling the shared Twilio budget.
            h.atomic(PILOT,pilot_old.replace(b'TEYZA_IDENTITY_PILOT_SMS_READY=true\n',b'TEYZA_IDENTITY_PILOT_SMS_READY=false\n'));pilot_changed=True
            run(['systemctl','restart','teyza-identity-pilot.service'])
            run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',ROLE]);user=True
            ROOT.mkdir(mode=0o755);created=True
            for name in NAMES:
                if name.endswith('.cjs'):
                    f=ROOT/name;f.write_bytes(src[P+name]);f.chmod(0o644)
            env=ROOT/'contact.env'
            fd=os.open(env,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
            with os.fdopen(fd,'w') as f:f.write(''.join(k+'='+v+'\n' for k,v in creds.items())+'TEYZA_PUBLIC_CONTACT_ENABLED=true\n')
            sql('ALTER ROLE teyza_public_contact LOGIN');role=True;role_check(True)
            UNIT.write_text(f"""[Unit]
Description=Teyza limited public contact verification
After=postgresql.service network-online.target
Wants=network-online.target
[Service]
Type=simple
User={ROLE}
Group={ROLE}
WorkingDirectory={ROOT}
EnvironmentFile={env}
Environment=NODE_PATH={modules}
ExecStart={node} {ROOT}/public-contact-runtime.cjs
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
""");UNIT.chmod(0o644);unit=True
            run(['systemctl','daemon-reload']);run(['systemctl','start',SERVICE])
            for _ in range(20):
                try:
                    health=json.loads(run(['curl','--disable','--noproxy','*','-fsS','--max-time','4','http://127.0.0.1:8793/health']))
                    if health.get('contactReady') is True and health.get('publicRegistrationEnabled') is False:break
                except (RuntimeError,ValueError):pass
                time.sleep(1)
            else:raise RuntimeError('Contact service or provider preflight failed')
            listeners=run(['ss','-H','-ltn','sport = :8793'])
            need(len(listeners.splitlines())==1 and re.search(r'\b127\.0\.0\.1:8793\b',listeners),'Contact service must be loopback only')
            need(config.read_bytes()==old and PAGE.read_bytes()==page_old,'Website changed during installation')
            ZONE.write_text('limit_req_zone $binary_remote_addr zone=teyza_public_contact:10m rate=12r/m;\n');ZONE.chmod(0o644);zone=True
            web=True;h.atomic(PAGE,page_new);h.atomic(config,patched.encode());run(['nginx','-t']);run(['systemctl','reload','nginx'])
            for _ in range(12):
                try:
                    code,body=curl('teyza.co.za',PREFIX+'/readiness')
                    if code==200 and json.loads(body).get('publicContactEnabled') is True:break
                except (RuntimeError,ValueError):pass
                time.sleep(1)
            else:raise RuntimeError('Public contact readiness not accepted')
            ready=json.loads(body)
            need(ready.get('publicRegistrationEnabled') is False and ready.get('phoneProvider')=='twilio','Unexpected registration readiness')
            need(curl('teyza.co.za',PREFIX+'/intake','POST',True)[0]==401,'Unauthenticated intake not denied')
            s,actual=h.headers('teyza.co.za',SITE);need(s==200 and all(actual.get(k)==v for k,v in target.items()),'Registration page security headers differ')
            s,html=curl('teyza.co.za',SITE);need(s==200 and NOTICE in html,'Contact-only notice missing')
            closed(h);need(h.baseline()==before,'Existing website or Admin changed')
            role_check(True);run(['systemctl','enable',SERVICE])
            print('PUBLIC CONTACT VERIFICATION: OPEN (SIGN-IN AND TWILIO ONLY)',flush=True)
            print('FULL REGISTRATION / DOCUMENTS / PAYMENTS / APPROVAL: STILL LOCKED',flush=True)
        except Exception:
            errors=[]
            def restore(label,action):
                try:action()
                except Exception:errors.append(label)
            if web:
                restore('site config',lambda:h.atomic(config,old));restore('page',lambda:h.atomic(PAGE,page_old))
            if zone:restore('rate zone',lambda:ZONE.unlink())
            if web or zone:restore('nginx',lambda:(run(['nginx','-t']),run(['systemctl','reload','nginx'])))
            if unit:
                restore('service stop',lambda:run(['systemctl','stop',SERVICE]))
                subprocess.run(['systemctl','disable',SERVICE],capture_output=True,timeout=20)
                restore('unit removal',lambda:UNIT.unlink());restore('daemon reload',lambda:run(['systemctl','daemon-reload']))
            if role:restore('role lock',lambda:sql('ALTER ROLE teyza_public_contact NOLOGIN'))
            if created:restore('service files',lambda:shutil.rmtree(ROOT))
            if user:restore('OS role',lambda:run(['userdel',ROLE]))
            if pilot_changed:restore('pilot restoration',lambda:(h.atomic(PILOT,pilot_old),run(['systemctl','restart','teyza-identity-pilot.service'])))
            print('CONTACT ACTIVATION STOPPED; '+('CHECK ROLLBACK: '+', '.join(errors) if errors else 'ORIGINAL CONFIGURATION RESTORED'),flush=True)
            raise
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError,zipfile.BadZipFile) as e:raise SystemExit(str(e) if type(e) is RuntimeError else type(e).__name__)
