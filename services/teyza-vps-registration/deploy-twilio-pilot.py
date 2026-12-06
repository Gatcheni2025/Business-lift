#!/usr/bin/env python3
"""Replace private Firebase SMS pilot with Twilio Verify.
Existing NGINX routes and CSP, social sign-in, staff and directory stay intact.
Credentials are entered on the SSH terminal without echo and stored root-only.
No SMS is sent by this installer. On rollback keep identity-only mode, never
reactivate Firebase SMS. Preserve old attempts and the additive proof schema.
"""
import argparse
import getpass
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
import warnings
import zipfile

P='services/teyza-vps-registration/'
W='web/app-first/public/'
ROOT=Path('/opt/teyza-registration-pilot')
SERVICE='teyza-identity-pilot.service'
ROLE='teyza_registration_intake'
PREFIX='/api/registration/v1/identity-pilot'
MIGRATION=P+'008_twilio_phone_verification.sql'
HELPER=P+'fix-pilot-csp.py'
MAPPING={
 P+'identity-pilot-gateway.cjs':'server/identity-pilot-gateway.cjs',
 P+'twilio-phone-service.cjs':'server/twilio-phone-service.cjs',
 W+'business-registration-pilot.html':'site/business-registration-pilot.html',
 W+'js/registration-identity-pilot.mjs':'site/js/registration-identity-pilot.mjs',
 W+'js/registration-identity-pilot-model.mjs':'site/js/registration-identity-pilot-model.mjs',
 W+'js/registration-pilot-firebase.mjs':'site/js/registration-pilot-firebase.mjs'}
FILES={P+'deploy-twilio-pilot.py',HELPER,MIGRATION,*MAPPING}
KEYS={
 'TEYZA_TWILIO_ACCOUNT_SID':('Twilio Account SID (AC...)',r'AC[a-fA-F0-9]{32}'),
 'TEYZA_TWILIO_VERIFY_SERVICE_SID':('Twilio Verify Service SID (VA...)',r'VA[a-fA-F0-9]{32}'),
 'TEYZA_TWILIO_API_KEY_SID':('Twilio API Key SID (SK...)',r'SK[a-fA-F0-9]{32}'),
 'TEYZA_TWILIO_API_KEY_SECRET':('Twilio API Key Secret',r'[A-Za-z0-9_-]{20,128}')}
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=45):
    result=subprocess.run([str(a) for a in args],input=data,text=True,capture_output=True,timeout=timeout)
    if result.returncode:raise RuntimeError(str(args[0])+' failed (exit '+str(result.returncode)+')')
    return result.stdout.strip()
def sql(query):
    return run(['runuser','-u','postgres','--','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-c',query])
def load(path,digest):
    need(path.is_file() and path.stat().st_size<2000000,'Unexpected release archive')
    need(hashlib.sha256(path.read_bytes()).hexdigest()==digest,'Archive checksum mismatch')
    with zipfile.ZipFile(path) as z:
        entries=[i for i in z.infolist() if not i.is_dir()]
        need(len(entries)==len(FILES) and {i.filename for i in entries}==FILES,'Unexpected archive contents')
        need(all(i.file_size<300000 for i in entries),'Unexpected archive member size')
        return {n:z.read(n) for n in FILES}
def module(source,folder):
    path=folder/'csp_helper.py';path.write_bytes(source[HELPER])
    spec=importlib.util.spec_from_file_location('csp_helper',path)
    h=importlib.util.module_from_spec(spec);spec.loader.exec_module(h);return h
def smoke(source,folder,node='node'):
    for n,d in MAPPING.items():
        f=folder/d;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(source[n])
        if f.suffix in ('.cjs','.mjs'):run([node,'--check',f])
    run([node,'-e',"const m=require(process.argv[1]);if(typeof m.createTwilioVerify!=='function'||typeof m.createTwilioPhone!=='function')process.exit(1)",folder/'server/twilio-phone-service.cjs'])
    html=source[W+'business-registration-pilot.html']
    auth=source[W+'js/registration-pilot-firebase.mjs']
    need(b'Twilio Verify' in html and b'Firebase Authentication for SMS' not in html and b'pilot-recaptcha' not in html and b'RecaptchaVerifier' not in auth,'Unexpected browser SMS configuration')
    print('TWILIO RELEASE ARCHIVE: PASSED',flush=True)
def prompt_credentials(read_value,notify):
    """Retry only the malformed field. Never echo submitted credentials."""
    values={}
    for name,(label,pattern) in KEYS.items():
        while True:
            value=read_value(label+': ').strip()
            if re.fullmatch(pattern,value) is not None:
                values[name]=value
                notify(label+' format accepted.')
                break
            if name.endswith('_SECRET'):
                notify('Invalid API Key Secret format. Copy only the secret generated with this API key, not the Primary Auth Token. Try again (Ctrl+C cancels).')
            else:
                prefix=pattern[:2]
                notify('Invalid '+label+'. Expected '+prefix+' followed by 32 hexadecimal characters (34 total). Copy only the SID, then paste into this prompt. Try again (Ctrl+C cancels).')
    return values

def private_config():
    # Refuse to read secrets if the terminal cannot suppress echo.
    fd=os.open('/dev/tty',os.O_RDWR|os.O_NOCTTY)
    try:need(os.isatty(fd),'A secure interactive SSH terminal is required')
    finally:os.close(fd)
    with warnings.catch_warnings():
        warnings.simplefilter('error',getpass.GetPassWarning)
        print('Enter the four values from your dedicated Twilio Verify service. Input is hidden.',flush=True)
        print('Paste only the requested value, not its label. Incorrect entries can be retried. Ctrl+C cancels.',flush=True)
        return prompt_credentials(getpass.getpass,lambda message:print(message,flush=True))
def preflight(node,folder,values):
    # Pass secrets over stdin, never a command-line argument or log.
    program="""const fs=require('node:fs');const m=require(process.argv[1]);const v=JSON.parse(fs.readFileSync(0,'utf8'));
m.createTwilioVerify({accountSid:v.TEYZA_TWILIO_ACCOUNT_SID,serviceSid:v.TEYZA_TWILIO_VERIFY_SERVICE_SID,
apiKey:v.TEYZA_TWILIO_API_KEY_SID,apiSecret:v.TEYZA_TWILIO_API_KEY_SECRET}).preflight()
.then(()=>process.stdout.write('OK')).catch(e=>{const x=e?.reference;process.stdout.write(typeof x==='string'&&/^SMS-TWILIO-[A-Z0-9_-]{3,48}$/.test(x)?x:'SMS-TWILIO-PREFLIGHT');});"""
    result=run([node,'-e',program,folder/'server/twilio-phone-service.cjs'],data=json.dumps(values))
    need(result=='OK','Twilio read-only service check failed: '+(result if re.fullmatch(r'SMS-TWILIO-[A-Z0-9_-]{3,48}',result) else 'UNAVAILABLE'))
    print('TWILIO ACCOUNT / VERIFY SERVICE / SIX-DIGIT CODE: VERIFIED (no SMS sent)',flush=True)
def put(path,data,mode=0o644):
    fd,tmp=tempfile.mkstemp(prefix='.twilio-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        if path.exists():
            s=path.stat();os.chmod(tmp,stat.S_IMODE(s.st_mode));os.chown(tmp,s.st_uid,s.st_gid)
        else:os.chmod(tmp,mode)
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def request(path,key=None,post=False):
    args=['curl','--disable','--noproxy','*','-sS','--max-time','12','--resolve','teyza.co.za:443:127.0.0.1','-H','Cache-Control: no-cache','--write-out','\n%{http_code}']
    data=None
    if key:
        need(re.fullmatch(r'[a-f0-9]{64}',key) is not None,'Invalid private invitation')
        args+=['--config','-'];data='header = "X-Teyza-Pilot-Key: '+key+'"\n'
    if post:args+=['-X','POST','-H','Origin: https://teyza.co.za','-H','Content-Type: application/json','--data','{}']
    result=subprocess.run(args+['https://teyza.co.za'+path],input=data,text=True,capture_output=True,timeout=20)
    need(result.returncode==0,'Website request failed')
    body,status=result.stdout.rsplit('\n',1);need(status.isdigit(),'Unexpected HTTP response')
    return int(status),body
def healthy():
    for _ in range(15):
        try:
            x=json.loads(run(['curl','--disable','--noproxy','*','-fsS','--max-time','4','http://127.0.0.1:8790/health']))
            if x.get('mode')=='identity_only' and x.get('publicRegistrationEnabled') is False:return
        except Exception:pass
        time.sleep(1)
    raise RuntimeError('Pilot service failed health check')
def permissions():
    need(sql("""
SELECT (
 has_function_privilege('teyza_registration_intake','teyza_registration.twilio_phone_reserve(uuid,text,text,text,text,text)','EXECUTE')
 AND has_function_privilege('teyza_registration_intake','teyza_registration.twilio_phone_claim(uuid,text,text,text,text,text)','EXECUTE')
 AND has_function_privilege('teyza_registration_intake','teyza_registration.twilio_phone_finish(uuid,text,text,text,text,text,boolean)','EXECUTE')
 AND NOT has_function_privilege('teyza_registration_intake','teyza_registration.pilot_phone_reserve(uuid,text,text,text,text,text)','EXECUTE')
 AND NOT has_function_privilege('teyza_registration_intake','teyza_registration.pilot_phone_claim(uuid,text,text,text,text,text)','EXECUTE')
 AND NOT has_function_privilege('teyza_registration_intake','teyza_registration.pilot_phone_finish(uuid,text,text,text,text,text,boolean)','EXECUTE')
 AND NOT has_table_privilege('teyza_registration_intake','teyza_registration.pilot_phone_challenges','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_function_privilege('teyza_staff_app','teyza_registration.twilio_phone_finish(uuid,text,text,text,text,text,boolean)','EXECUTE')
 AND NOT has_function_privilege('teyza_registration_intake','teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)','EXECUTE')
)::text
""")=='true','Unexpected Twilio database permissions')
def deploy(source,h,folder,apply):
    need(os.geteuid()==0,'Run with sudo')
    need(run(['systemctl','is-active',SERVICE])=='active','Existing identity pilot is inactive')
    pid=run(['systemctl','show',SERVICE,'-p','MainPID','--value'])
    need(pid.isdigit() and int(pid)>1,'Existing pilot process unavailable')
    node=Path(os.readlink('/proc/'+pid+'/exe'));need(node.is_file(),'Existing Node runtime unavailable')
    smoke(source,folder,node)
    before=h.baseline()
    page_status,page_headers=h.headers('teyza.co.za',h.PAGE)
    need(page_status==200 and len(page_headers.get(h.CSP,[]))==1 and "'self'" in h.parse_policy(page_headers[h.CSP][0]).get('connect-src',[]),'Pilot page security policy not ready')
    env=ROOT/'pilot.env';secret=ROOT/'pilot-code.once';stamp=ROOT/'twilio-migration.sha256'
    need(env.is_file() and not env.is_symlink() and env.stat().st_uid==0 and stat.S_IMODE(env.stat().st_mode)==0o600,'Unexpected pilot configuration permissions')
    need(not secret.exists() or (secret.is_file() and not secret.is_symlink() and secret.stat().st_uid==0 and stat.S_IMODE(secret.stat().st_mode)==0o600),'Unexpected invitation storage')
    oldenv=env.read_bytes();oldsecret=secret.read_bytes() if secret.exists() else None
    need(b'TEYZA_IDENTITY_PILOT_SMS_PROVIDER=twilio' not in oldenv,'Twilio pilot already configured; do not overwrite')
    uid=re.findall(rb'^TEYZA_IDENTITY_PILOT_SMS_UID_SHA256=([a-f0-9]{64})$',oldenv,re.M)
    need(len(uid)==1,'Existing authorised SMS pilot identity required')
    eligible=sql("SELECT auth_uid FROM teyza_registration.owner_intake WHERE state='pending_identity_review' AND auth_project='business-lift-3c19c' AND provider_id='google.com' AND declared_intent='new_business'").splitlines()
    need(len(eligible)==1 and hashlib.sha256(eligible[0].encode()).hexdigest()==uid[0].decode(),'Existing test identity no longer matches')
    migration_hash=hashlib.sha256(source[MIGRATION]).hexdigest()
    installed=sql("SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='teyza_registration' AND table_name='pilot_phone_challenges' AND column_name='verification_provider')::text")=='true'
    if installed:
        need(stamp.is_file() and not stamp.is_symlink() and stamp.stat().st_uid==0 and stamp.read_text().strip()==migration_hash,'Existing Twilio schema requires review')
        permissions()
    else:
        need(not stamp.exists(),'Unexpected migration stamp')
        sql('BEGIN;\n'+source[MIGRATION].decode()+'\nROLLBACK;')
    paths={n:ROOT/d for n,d in MAPPING.items()}
    for n,path in paths.items():
        need(not path.is_symlink() and (path.is_file() or (n==P+'twilio-phone-service.cjs' and not path.exists())),'Unexpected installed pilot file')
    originals={n:path.read_bytes() if path.exists() else None for n,path in paths.items()}
    print('EXISTING PILOT / SQL / WEBSITE SECURITY: PREFLIGHT PASSED',flush=True)
    if not apply:return
    values=private_config();preflight(node,folder,values)
    backup=Path(tempfile.mkdtemp(prefix='teyza-twilio-pilot-backup-',dir='/root'));backup.chmod(0o700)
    shutil.copy2(env,backup/'pilot.env')
    if oldsecret is not None:shutil.copy2(secret,backup/'pilot-code.once')
    for n,data in originals.items():
        if data is not None:
            d=backup/MAPPING[n];d.parent.mkdir(parents=True,exist_ok=True);d.write_bytes(data)
    print('PRIVATE PILOT BACKUP:',backup,flush=True)
    stage='stop former SMS pilot';changed=False
    # Retire the former provider on a failed switch instead of restoring it.
    def env_lines(data):
        return [x for x in data.decode().splitlines() if not x.startswith(('TEYZA_TWILIO_','TEYZA_IDENTITY_PILOT_SMS_PROVIDER=','TEYZA_IDENTITY_PILOT_SMS_READY='))]
    rollback_env=('\n'.join(env_lines(oldenv)+['TEYZA_IDENTITY_PILOT_SMS_READY=false'])+'\n').encode()
    key=secrets.token_hex(32);expiry=int(time.time()*1000)+14400000
    new_lines=[x for x in env_lines(oldenv) if not x.startswith(('TEYZA_IDENTITY_PILOT_SHA256=','TEYZA_IDENTITY_PILOT_EXPIRES_AT='))]
    new_lines+=['TEYZA_IDENTITY_PILOT_SMS_READY=true','TEYZA_IDENTITY_PILOT_SMS_PROVIDER=twilio',
                'TEYZA_IDENTITY_PILOT_SHA256='+hashlib.sha256(key.encode()).hexdigest(),'TEYZA_IDENTITY_PILOT_EXPIRES_AT='+str(expiry)]
    new_lines += [n+'='+v for n,v in values.items()]
    try:
        changed=True;run(['systemctl','stop',SERVICE])
        stage='Twilio migration'
        if not installed:
            sql('BEGIN;\n'+source[MIGRATION].decode()+'\nCOMMIT;')
            put(stamp,(migration_hash+'\n').encode(),0o600);installed=True
        permissions()
        stage='pilot files and credentials'
        for n,path in paths.items():put(path,source[n])
        put(env,('\n'.join(new_lines)+'\n').encode(),0o600)
        run(['runuser','-u',ROLE,'--',node,'-e',"if(typeof require(process.argv[1]).createPilot!=='function'||typeof require(process.argv[2]).createTwilioPhone!=='function')process.exit(1)",paths[P+'identity-pilot-gateway.cjs'],paths[P+'twilio-phone-service.cjs']])
        stage='restart private Twilio service'
        run(['systemctl','start',SERVICE]);healthy()
        stage='private route acceptance'
        status,body=request(PREFIX+'/readiness',key=key);ready=json.loads(body) if status==200 else {}
        need(status==200 and ready.get('phoneProvider')=='twilio' and ready.get('phonePilotEnabled') is True and ready.get('publicRegistrationEnabled') is False,'Twilio readiness failed')
        for n in ('status','send','confirm'):
            need(request(PREFIX+'/phone/'+n,post=True)[0]==404,'Uninvited route not denied')
            need(request(PREFIX+'/phone/'+n,key=key,post=True)[0]==401,'Unauthenticated route not denied')
        for n,d in MAPPING.items():
            if not d.startswith('site/'):continue
            status,body=request('/'+d[5:]+'?v=4')
            need(status==200 and body.replace('\r\n','\n')==source[n].decode().replace('\r\n','\n'),'Served asset mismatch: '+d)
        need(h.baseline()==before,'Unrelated website or Admin security/status changed')
        h.verify_page(h.effective_headers(page_headers))
        permissions()
        put(secret,(key+'\n').encode(),0o600)
        print('TWILIO VERIFY: PRIVATE PILOT ENABLED',flush=True)
        print('FIREBASE SMS: DISABLED; GOOGLE CLOUD BILLING UNCHANGED')
        print('UNAUTHORISED SMS REQUESTS: DENIED')
        print('PUBLIC SIGNUP / PAYMENTS / APPROVAL: DISABLED')
        print('NO SMS SENT DURING INSTALLATION')
        print('TWILIO PILOT INSTALLATION PASSED',flush=True)
    except Exception as exc:
        print('FAILED STEP: '+stage,flush=True)
        print('FAILURE: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True)
        errors=[]
        def restore(label,action):
            try:action()
            except Exception:errors.append(label)
        if changed:
            restore('stop candidate',lambda:run(['systemctl','stop',SERVICE]))
            for n,data in originals.items():
                path=paths[n]
                restore(MAPPING[n],lambda path=path,data=data:put(path,data) if data is not None else path.unlink(missing_ok=True))
            restore('identity-only environment',lambda:put(env,rollback_env,0o600))
            restore('invitation',lambda:put(secret,oldsecret,0o600) if oldsecret is not None else secret.unlink(missing_ok=True))
            restore('restart original identity service',lambda:run(['systemctl','start',SERVICE]))
            restore('identity health',healthy)
        if installed:print('ADDITIVE TWILIO PROOF SCHEMA RETAINED; NO DATA DROPPED',flush=True)
        print('ROLLBACK: '+('REVIEW '+', '.join(errors) if errors else 'IDENTITY-ONLY PILOT RESTORED; FIREBASE SMS OFF'),flush=True)
        raise SystemExit(1)
def main():
    ap=argparse.ArgumentParser();ap.add_argument('bundle',type=Path);ap.add_argument('--expected-sha256',required=True)
    mode=ap.add_mutually_exclusive_group();mode.add_argument('--check-bundle',action='store_true');mode.add_argument('--apply',action='store_true')
    args=ap.parse_args();source=load(args.bundle,args.expected_sha256.lower())
    with tempfile.TemporaryDirectory(prefix='teyza-twilio-release-') as td:
        folder=Path(td);h=module(source,folder)
        if args.check_bundle:smoke(source,folder);return
        deploy(source,h,folder,args.apply)
if __name__=='__main__':
    try:main()
    except (RuntimeError,getpass.GetPassWarning) as exc:raise SystemExit(str(exc))
