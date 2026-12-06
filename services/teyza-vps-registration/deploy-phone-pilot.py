#!/usr/bin/env python3
"""Upgrade only the existing private identity pilot to the SMS stage.
Preserve the public signup lock and other NGINX security headers. Scope
SMS to the one existing pending test identity. Never send SMS during
installation. Keep any committed additive proof schema on rollback.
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
import stat
import subprocess
import tempfile
import time
import zipfile

P='services/teyza-vps-registration/'
W='web/app-first/public/'
ROOT=Path('/opt/teyza-registration-pilot')
SERVICE='teyza-identity-pilot.service'
ROLE='teyza_registration_intake'
PREFIX='/api/registration/v1/identity-pilot'
SQL=P+'007_pilot_phone_verification.sql'
HELPER=P+'fix-pilot-csp.py'
SCRIPT=P+'deploy-phone-pilot.py'
MAPPING={
 P+'identity-pilot-gateway.cjs':'server/identity-pilot-gateway.cjs',
 P+'pilot-phone-service.cjs':'server/pilot-phone-service.cjs',
 W+'business-registration-pilot.html':'site/business-registration-pilot.html',
 W+'js/registration-identity-pilot.mjs':'site/js/registration-identity-pilot.mjs',
 W+'js/registration-identity-pilot-model.mjs':'site/js/registration-identity-pilot-model.mjs',
 W+'js/registration-pilot-firebase.mjs':'site/js/registration-pilot-firebase.mjs',
}
FILES={SCRIPT,HELPER,SQL,*MAPPING}
RECAPTCHA_SCRIPT=('https://www.google.com/recaptcha/','https://www.gstatic.com/recaptcha/')
RECAPTCHA_FRAME=('https://www.google.com/recaptcha/','https://recaptcha.google.com/recaptcha/')
RECAPTCHA_CONNECT=('https://www.google.com/recaptcha/',)
def need(ok,message):
    if not ok:raise RuntimeError(message)
def run(args,data=None,timeout=45):
    p=subprocess.run([str(a) for a in args],input=data,text=True,capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(str(args[0])+' failed (exit '+str(p.returncode)+')')
    return p.stdout.strip()
def sql(query):
    return run(['runuser','-u','postgres','--','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-c',query])
def load(path,digest):
    need(path.is_file() and path.stat().st_size<2_000_000,'Unexpected archive')
    need(hashlib.sha256(path.read_bytes()).hexdigest()==digest,'Archive checksum mismatch')
    with zipfile.ZipFile(path) as z:
        entries=[i for i in z.infolist() if not i.is_dir()]
        need(len(entries)==len(FILES) and {i.filename for i in entries}==FILES,'Unexpected archive members')
        need(all(i.file_size<300000 for i in entries),'Unexpected file size')
        return {name:z.read(name) for name in FILES}
def helper(source,folder):
    path=folder/'csp_helper.py';path.write_bytes(source[HELPER])
    spec=importlib.util.spec_from_file_location('csp_helper',path)
    h=importlib.util.module_from_spec(spec);spec.loader.exec_module(h);return h
def route(name):
    return 'location = '+PREFIX+'/'+name+' { limit_except POST { deny all; } client_max_body_size '+('1k' if name=='intake' else '20k')+'; access_log off; proxy_pass http://127.0.0.1:8790; proxy_http_version 1.1; proxy_set_header Connection close; proxy_set_header Host $host; proxy_set_header Cookie ""; proxy_set_header X-Forwarded-For ""; proxy_set_header Authorization $http_authorization; proxy_set_header Origin $http_origin; proxy_set_header X-Teyza-Pilot-Key $http_x_teyza_pilot_key; proxy_connect_timeout 3s; proxy_read_timeout 30s; }'
def patch(old,headers,h):
    needle=route('intake')
    need(old.count(needle)==1,'Installed intake route does not match expected source')
    need(all('location = '+PREFIX+'/phone/'+n+' ' not in old for n in ('send','confirm','status')),'SMS routes already present')
    need(len(headers.get(h.CSP,[]))==1,'Expected one pilot CSP')
    target=h.effective_headers(headers);current=target[h.CSP][0]
    d=h.parse_policy(current)
    need("'self'" in d.get('connect-src',[]) and h.AUTH in d.get('frame-src',[]),'Previous sign-in CSP correction required')
    h.extend(d,'script-src',RECAPTCHA_SCRIPT)
    if 'script-src-elem' in d:h.extend(d,'script-src-elem',RECAPTCHA_SCRIPT)
    h.extend(d,'frame-src',RECAPTCHA_FRAME)
    h.extend(d,'connect-src',RECAPTCHA_CONNECT)
    policy='; '.join(' '.join([n,*v]) for n,v in d.items())+';'
    previous='add_header '+h.CSP+' '+h.header_value(current)+' always;'
    need(old.count(previous)==1,'Exact pilot-only CSP declaration not found')
    need(old.index(previous)>old.index('location = '+h.PAGE+' {'),'Unexpected CSP location')
    target[h.CSP]=[policy]
    out=old.replace(previous,'add_header '+h.CSP+' '+h.header_value(policy)+' always;',1)
    out=out.replace(needle,needle+'\n    '+'\n    '.join(route('phone/'+n) for n in ('send','confirm','status')),1)
    return out,target
def put(path,data,mode=0o644):
    fd,tmp=tempfile.mkstemp(prefix='.phone-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        if path.exists():
            s=path.stat();os.chmod(tmp,stat.S_IMODE(s.st_mode));os.chown(tmp,s.st_uid,s.st_gid)
        else:os.chmod(tmp,mode)
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def request(path,method='GET',key=None):
    args=['curl','--disable','--noproxy','*','-sS','--max-time','12','--resolve','teyza.co.za:443:127.0.0.1',
          '-H','Cache-Control: no-cache','--write-out','\n%{http_code}']
    data=None
    if key:
        need(re.fullmatch(r'[a-f0-9]{64}',key) is not None,'Invalid stored invitation')
        args+=['--config','-'];data='header = "X-Teyza-Pilot-Key: '+key+'"\n'
    if method=='POST':args+=['-X','POST','-H','Origin: https://teyza.co.za','-H','Content-Type: application/json','--data','{}']
    # Preserve the leading write-out separator for empty bodies.
    result=subprocess.run(args+['https://teyza.co.za'+path],input=data,text=True,capture_output=True,timeout=20)
    need(result.returncode==0,'Website HTTP request failed')
    body,status=result.stdout.rsplit('\n',1);need(status.isdigit(),'Unexpected HTTP result')
    return int(status),body
def validate_assets(source):
    for name,dest in MAPPING.items():
        if not dest.startswith('site/'):continue
        url='/'+dest[5:]+'?v=3'
        status,body=request(url)
        need(status==200,'Website asset HTTP '+str(status)+': '+dest)
        # Compare actual served text, normalising line endings only.
        need(body.replace('\r\n','\n')==source[name].decode().replace('\r\n','\n'),'Website asset content mismatch: '+dest)
def validate_permissions():
    need(sql("""
SELECT (
 has_function_privilege('teyza_registration_intake','teyza_registration.pilot_phone_reserve(uuid,text,text,text,text,text)','EXECUTE')
 AND has_function_privilege('teyza_registration_intake','teyza_registration.pilot_phone_claim(uuid,text,text,text,text,text)','EXECUTE')
 AND has_function_privilege('teyza_registration_intake','teyza_registration.pilot_phone_finish(uuid,text,text,text,text,text,boolean)','EXECUTE')
 AND has_function_privilege('teyza_registration_intake','teyza_registration.pilot_phone_status(text,text,text,text)','EXECUTE')
 AND NOT has_table_privilege('teyza_registration_intake','teyza_registration.pilot_phone_challenges','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('teyza_staff_app','teyza_registration.pilot_phone_challenges','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_function_privilege('teyza_staff_app','teyza_registration.pilot_phone_finish(uuid,text,text,text,text,text,boolean)','EXECUTE')
 AND NOT has_function_privilege('teyza_registration_intake','teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)','EXECUTE')
)::text
""")=='true','Unexpected SMS database permissions')
def healthy():
    for _ in range(15):
        try:
            x=json.loads(run(['curl','--disable','--noproxy','*','-fsS','--max-time','4','http://127.0.0.1:8790/health']))
            if x.get('mode')=='identity_only' and x.get('publicRegistrationEnabled') is False:return
        except Exception:pass
        time.sleep(1)
    raise RuntimeError('Pilot failed health check')
def smoke(source,h,folder,node='node'):
    for name,dest in MAPPING.items():
        f=folder/dest;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(source[name])
        if f.suffix in ('.js','.mjs','.cjs'):run([node,'--check',f])
    run([node,'-e',"if(typeof require(process.argv[1]).createPilotPhone!=='function')process.exit(1)",folder/'server/pilot-phone-service.cjs'])
    # Test exact route insertion and preservation of the prior document CSP.
    baseline="default-src 'none'; script-src 'self' https://www.gstatic.com; connect-src 'self' https://identitytoolkit.googleapis.com; frame-src "+h.AUTH+"; object-src 'none'; frame-ancestors 'none';"
    conf='location = '+h.PAGE+' { add_header '+h.CSP+' '+h.header_value(baseline)+' always; }\n'+route('intake')
    result,target=patch(conf,{h.CSP:[baseline],'x-frame-options':['DENY']},h)
    need(result.count('proxy_pass http://127.0.0.1:8790;')==4,'Exact route count incorrect')
    d=h.parse_policy(target[h.CSP][0]);need(d['object-src']==["'none'"] and d['frame-ancestors']==["'none'"] and d['connect-src']==["'self'",'https://identitytoolkit.googleapis.com',*RECAPTCHA_CONNECT] and target['x-frame-options']==['DENY'],'CSP preservation failed')
    print('SMS RELEASE ARCHIVE / ROUTE / CSP CHECK: PASSED',flush=True)
def deploy(source,h,folder,apply):
    need(os.geteuid()==0,'Run with sudo')
    need(run(['systemctl','is-active',SERVICE])=='active','Existing pilot service inactive')
    pid=run(['systemctl','show',SERVICE,'-p','MainPID','--value'])
    need(pid.isdigit() and int(pid)>1,'Pilot process unavailable')
    node=Path(os.readlink('/proc/'+pid+'/exe'));need(node.is_file(),'Existing Node runtime unavailable')
    smoke(source,h,folder,node)
    config=h.CONFIG.resolve(strict=True);oldconfig=config.read_bytes()
    status,oldheaders=h.headers('teyza.co.za',h.PAGE);need(status==200,'Pilot page unavailable')
    patched,target=patch(oldconfig.decode(),oldheaders,h)
    before=h.baseline()
    env=ROOT/'pilot.env';secret=ROOT/'pilot-code.once';stamp=ROOT/'phone-migration.sha256'
    need(env.is_file() and not env.is_symlink() and env.stat().st_uid==0 and stat.S_IMODE(env.stat().st_mode)==0o600,'Unexpected pilot environment')
    need(not secret.exists() or (secret.is_file() and not secret.is_symlink() and secret.stat().st_uid==0 and stat.S_IMODE(secret.stat().st_mode)==0o600),'Unexpected invitation file')
    oldenv=env.read_bytes();oldsecret=secret.read_bytes() if secret.exists() else None
    need(b'TEYZA_IDENTITY_PILOT_SMS_READY=true' not in oldenv,'SMS pilot already enabled')
    # One existing live Google identity was accepted in the Admin queue.
    # Require exactly one pending record; do not choose silently among multiple.
    rows=sql("SELECT auth_uid FROM teyza_registration.owner_intake WHERE state='pending_identity_review' ORDER BY intake_id").splitlines()
    need(len(rows)==1 and re.fullmatch(r'[A-Za-z0-9_.:-]{1,128}',rows[0]) is not None,'Expected exactly one pending pilot identity; no account selected')
    eligible=sql("SELECT count(*) FROM teyza_registration.owner_intake WHERE state='pending_identity_review' AND auth_project='business-lift-3c19c' AND provider_id='google.com' AND declared_intent='new_business'")
    need(eligible=='1','Pending identity does not match the accepted Google test')
    uid_hash=hashlib.sha256(rows[0].encode()).hexdigest()
    migration_hash=hashlib.sha256(source[SQL]).hexdigest()
    installed=sql("SELECT (to_regclass('teyza_registration.pilot_phone_challenges') IS NOT NULL)::text")=='true'
    if installed:
        need(stamp.is_file() and not stamp.is_symlink() and stamp.stat().st_uid==0 and stamp.read_text().strip()==migration_hash,'Existing SMS schema requires independent review')
        validate_permissions()
    else:
        need(not stamp.exists(),'Unexpected migration stamp')
        sql('BEGIN;\n'+source[SQL].decode()+'\nROLLBACK;')
    paths={name:ROOT/dest for name,dest in MAPPING.items()}
    for name,path in paths.items():
        need(not path.is_symlink() and (path.is_file() or (name==P+'pilot-phone-service.cjs' and not path.exists())),'Unexpected installed pilot file')
    originals={name:path.read_bytes() if path.exists() else None for name,path in paths.items()}
    print('EXISTING IDENTITY / SQL / ROUTE PREFLIGHT: PASSED',flush=True)
    if not apply:print('DRY RUN COMPLETE. No changes made.',flush=True);return
    backup=Path(tempfile.mkdtemp(prefix='teyza-phone-pilot-backup-',dir='/root'));backup.chmod(0o700)
    shutil.copy2(config,backup/'nginx.conf');shutil.copy2(env,backup/'pilot.env')
    if oldsecret is not None:shutil.copy2(secret,backup/'pilot-code.once')
    for name,data in originals.items():
        if data is not None:
            dest=backup/MAPPING[name];dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(data)
    print('PILOT BACKUP:',backup,flush=True)
    # Reuse a valid invitation if enough time remains, otherwise rotate once.
    key=oldsecret.decode().strip() if oldsecret else ''
    expiry_match=re.search(rb'^TEYZA_IDENTITY_PILOT_EXPIRES_AT=(\d+)$',oldenv,re.M)
    expiry=int(expiry_match.group(1)) if expiry_match else 0
    hash_match=re.search(rb'^TEYZA_IDENTITY_PILOT_SHA256=([a-f0-9]{64})$',oldenv,re.M)
    if not (re.fullmatch(r'[a-f0-9]{64}',key) and hash_match and hashlib.sha256(key.encode()).hexdigest()==hash_match.group(1).decode() and expiry>int(time.time()*1000)+600000):
        key=secrets.token_hex(32);expiry=int(time.time()*1000)+14400000
    lines=[x for x in oldenv.decode().splitlines() if not x.startswith(('TEYZA_IDENTITY_PILOT_SMS_READY=','TEYZA_IDENTITY_PILOT_SMS_UID_SHA256=','TEYZA_IDENTITY_PILOT_SHA256=','TEYZA_IDENTITY_PILOT_EXPIRES_AT='))]
    lines+=['TEYZA_IDENTITY_PILOT_SMS_READY=true','TEYZA_IDENTITY_PILOT_SMS_UID_SHA256='+uid_hash,'TEYZA_IDENTITY_PILOT_SHA256='+hashlib.sha256(key.encode()).hexdigest(),'TEYZA_IDENTITY_PILOT_EXPIRES_AT='+str(expiry)]
    stage='private database migration';changed=False;config_changed=False;env_changed=False
    try:
        if not installed:
            sql('BEGIN;\n'+source[SQL].decode()+'\nCOMMIT;')
            put(stamp,(migration_hash+'\n').encode(),0o600);installed=True
        validate_permissions()
        stage='pilot files';changed=True
        for name,path in paths.items():put(path,source[name])
        for name in (P+'identity-pilot-gateway.cjs',P+'pilot-phone-service.cjs'):
            run(['runuser','-u',ROLE,'--',node,'--check',paths[name]])
        run(['runuser','-u',ROLE,'--',node,'-e',"if(typeof require(process.argv[1]).createPilotPhone!=='function'||typeof require(process.argv[2]).createPilot!=='function')process.exit(1)",paths[P+'pilot-phone-service.cjs'],paths[P+'identity-pilot-gateway.cjs']])
        stage='pilot-only NGINX routes and CAPTCHA policy'
        put(config,patched.encode());config_changed=True
        run(['nginx','-t']);run(['systemctl','reload','nginx'])
        for _ in range(12):
            try:h.verify_page(target);break
            except RuntimeError:time.sleep(1)
        else:h.verify_page(target)
        stage='served website assets';validate_assets(source)
        stage='start SMS pilot'
        put(env,('\n'.join(lines)+'\n').encode(),0o600);env_changed=True
        run(['systemctl','restart',SERVICE]);healthy()
        stage='private route acceptance'
        status,body=request(PREFIX+'/readiness',key=key);ready=json.loads(body) if status==200 else {}
        need(status==200 and ready.get('phonePilotEnabled') is True and ready.get('publicRegistrationEnabled') is False,'Private SMS readiness failed')
        for n in ('status','send','confirm'):
            need(request(PREFIX+'/phone/'+n,'POST')[0]==404,'Uninvited SMS route not denied: '+n)
            need(request(PREFIX+'/phone/'+n,'POST',key)[0]==401,'Unauthenticated SMS route not denied: '+n)
        need(h.baseline()==before,'Unrelated service status or security headers changed')
        validate_permissions()
        put(secret,(key+'\n').encode(),0o600)
        print('SMS PILOT: ENABLED FOR ONE VERIFIED IDENTITY',flush=True)
        print('PUBLIC SIGNUP / PAYMENTS / ADMIN APPROVAL: DISABLED',flush=True)
        print('UNINVITED AND UNAUTHENTICATED SMS REQUESTS: DENIED',flush=True)
        print('NO SMS SENT DURING INSTALLATION',flush=True)
        print('PRIVATE_CODE='+key,flush=True)
        print('SMS PILOT INSTALLATION PASSED',flush=True)
    except Exception as exc:
        print('FAILED STEP: '+stage,flush=True)
        print('FAILURE: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True)
        errors=[]
        def restore(label,action):
            try:action()
            except Exception:errors.append(label)
        if config_changed:
            restore('NGINX configuration',lambda:put(config,oldconfig))
            restore('NGINX test',lambda:run(['nginx','-t']))
            restore('NGINX reload',lambda:run(['systemctl','reload','nginx']))
        if changed:
            for name,data in originals.items():
                path=paths[name]
                restore(MAPPING[name],lambda path=path,data=data:put(path,data) if data is not None else path.unlink(missing_ok=True))
        if env_changed:restore('pilot environment',lambda:put(env,oldenv,0o600))
        if oldsecret is None:restore('invitation file',lambda:secret.unlink(missing_ok=True))
        else:restore('invitation file',lambda:put(secret,oldsecret,0o600))
        if changed or env_changed:
            restore('pilot restart',lambda:run(['systemctl','restart',SERVICE]))
            restore('pilot health',healthy)
        if installed:print('PRIVATE ADDITIVE SMS SCHEMA RETAINED; NO DATA DROPPED',flush=True)
        print('ROLLBACK: '+('REVIEW '+', '.join(errors) if errors else 'PREVIOUS PILOT RESTORED'),flush=True)
        raise SystemExit(1)
def main():
    ap=argparse.ArgumentParser();ap.add_argument('bundle',type=Path);ap.add_argument('--expected-sha256',required=True)
    mode=ap.add_mutually_exclusive_group();mode.add_argument('--apply',action='store_true');mode.add_argument('--check-bundle',action='store_true');args=ap.parse_args()
    source=load(args.bundle,args.expected_sha256.lower())
    with tempfile.TemporaryDirectory(prefix='teyza-phone-release-') as td:
        folder=Path(td);h=helper(source,folder)
        if args.check_bundle:smoke(source,h,folder);return
        deploy(source,h,folder,args.apply)
if __name__=='__main__':
    try:main()
    except RuntimeError as exc:raise SystemExit(str(exc))
