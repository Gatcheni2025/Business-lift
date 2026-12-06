#!/usr/bin/env python3
"""Upgrade the already installed private Twilio pilot; no SMS or DB writes.
Only five existing source assets are replaced. Keep credentials, quotas,
NGINX, invitation and registration/approval locks unchanged.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import stat
import tempfile
import time
import zipfile
P='services/teyza-vps-registration/'
ROOT=Path('/opt/teyza-registration-pilot')
SERVICE='teyza-identity-pilot.service'
ROLE='teyza_registration_intake'
PREFIX='/api/registration/v1/identity-pilot'
MAPPING={
 'services/teyza-vps-registration/twilio-phone-service.cjs':('server/twilio-phone-service.cjs','6121ae28c763a3937c4d50f10ed33fe8c9e7ba7f'),
 'services/teyza-vps-registration/identity-pilot-gateway.cjs':('server/identity-pilot-gateway.cjs','b71d2d3610478a101c3f9acb64ad3cbd5aec7ac0'),
 'web/app-first/public/js/registration-identity-pilot-model.mjs':('site/js/registration-identity-pilot-model.mjs','d1e26ee8107610893809447a782317e6ea475197'),
 'web/app-first/public/js/registration-identity-pilot.mjs':('site/js/registration-identity-pilot.mjs','5ac2fc90acb553e3324e043b5e708985b78e0a48'),
 'web/app-first/public/business-registration-pilot.html':('site/business-registration-pilot.html','1ca588669404bdde2b13b48a429a2224f74891a3'),
}
FILES={P+'deploy-twilio-ack-recovery.py',P+'deploy-twilio-pilot.py',P+'fix-pilot-csp.py',*MAPPING}
def need(ok,message):
    if not ok:raise RuntimeError(message)
def load(path,digest):
    need(path.is_file() and path.stat().st_size<1000000,'Invalid archive')
    need(hashlib.sha256(path.read_bytes()).hexdigest()==digest,'Archive checksum mismatch')
    with zipfile.ZipFile(path) as z:
        entries=[i for i in z.infolist() if not i.is_dir()]
        need(len(entries)==len(FILES) and {i.filename for i in entries}==FILES,'Unexpected archive contents')
        need(all(i.file_size<300000 for i in entries),'Unexpected archive member size')
        return {n:z.read(n) for n in FILES}
def helper(source,folder,name):
    path=folder/name;path.write_bytes(source[P+name])
    spec=importlib.util.spec_from_file_location(name.replace('-','_'),path)
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def smoke(source,folder,d,node='node'):
    for n,(dest,_) in MAPPING.items():
        path=folder/dest;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(source[n])
        if path.suffix in ('.cjs','.mjs'):d.run([node,'--check',path])
    d.run([node,'-e',"const m=require(process.argv[1]);if(typeof m.createTwilioVerify!=='function'||typeof m.createTwilioPhone!=='function')process.exit(1)",folder/'server/twilio-phone-service.cjs'])
    need(b'sms_pending_confirmation' in (folder/'server/twilio-phone-service.cjs').read_bytes() and
         b'sms_pending_confirmation' in (folder/'site/js/registration-identity-pilot-model.mjs').read_bytes() and
         b'registration-identity-pilot.mjs?v=5' in (folder/'site/business-registration-pilot.html').read_bytes(),'Expected acknowledgement recovery source missing')
    print('SMS ACKNOWLEDGEMENT REPAIR ARCHIVE: PASSED',flush=True)
def git_blob(data):
    return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
def no_active(d):
    count=d.sql("SELECT count(*) FROM teyza_registration.pilot_phone_challenges WHERE state IN ('reserved','confirming') AND expires_at>clock_timestamp()")
    need(count=='0','An unexpired phone challenge exists; complete it or allow it to expire before restarting the pilot')
def invitation(d):
    secret=ROOT/'pilot-code.once'
    if not secret.is_file() or secret.is_symlink():return None
    need(secret.stat().st_uid==0 and stat.S_IMODE(secret.stat().st_mode)==0o600,'Unexpected invitation permissions')
    key=secret.read_text().strip()
    need(re.fullmatch(r'[a-f0-9]{64}',key) is not None,'Invalid invitation format')
    status,body=d.request(PREFIX+'/readiness',key=key)
    if status==404:return None
    need(status==200,'Existing invitation readiness HTTP '+str(status))
    ready=json.loads(body)
    need(ready.get('phoneProvider')=='twilio' and ready.get('phonePilotEnabled') is True and ready.get('publicRegistrationEnabled') is False,'Twilio readiness not accepted')
    return key
def deploy(source,folder,d,h,apply):
    need(os.geteuid()==0,'Run with sudo')
    need(d.run(['systemctl','is-active',SERVICE])=='active','Existing pilot inactive')
    pid=d.run(['systemctl','show',SERVICE,'-p','MainPID','--value'])
    need(pid.isdigit() and int(pid)>1,'Existing pilot process unavailable')
    node=Path(os.readlink('/proc/'+pid+'/exe'));need(node.is_file(),'Existing Node runtime missing')
    smoke(source,folder,d,node)
    env=ROOT/'pilot.env'
    need(env.is_file() and not env.is_symlink() and env.stat().st_uid==0 and stat.S_IMODE(env.stat().st_mode)==0o600,'Unexpected pilot configuration permissions')
    oldenv=env.read_bytes()
    need(b'TEYZA_IDENTITY_PILOT_SMS_PROVIDER=twilio\n' in oldenv and b'TEYZA_IDENTITY_PILOT_SMS_READY=true\n' in oldenv,'Existing enabled Twilio pilot required')
    before=h.baseline()
    page_status,page_headers=h.headers('teyza.co.za',h.PAGE);need(page_status==200,'Pilot page unavailable')
    d.permissions();no_active(d)
    paths={n:ROOT/dest for n,(dest,_) in MAPPING.items()}
    originals={}
    for n,path in paths.items():
        need(path.is_file() and not path.is_symlink(),'Unexpected installed source: '+MAPPING[n][0])
        data=path.read_bytes()
        need(git_blob(data)==MAPPING[n][1],'Installed source differs from expected previous release: '+MAPPING[n][0])
        originals[n]=data
    key=invitation(d)
    print('EXISTING TWILIO PILOT / SOURCE / QUOTA PREFLIGHT: PASSED',flush=True)
    if not apply:print('DRY RUN COMPLETE. No changes made.');return
    backup=Path(tempfile.mkdtemp(prefix='teyza-twilio-ack-backup-',dir='/root'));backup.chmod(0o700)
    for n,path in paths.items():
        dest=backup/MAPPING[n][0];dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(path,dest)
    print('SOURCE BACKUP:',backup,flush=True)
    stage='stop private pilot';changed=False;stopped=False
    try:
        stopped=True;d.run(['systemctl','stop',SERVICE])
        no_active(d)
        stage='install five recovery files';changed=True
        for n,path in paths.items():d.put(path,source[n])
        d.run(['runuser','-u',ROLE,'--',node,'-e',"if(typeof require(process.argv[1]).createPilot!=='function'||typeof require(process.argv[2]).createTwilioPhone!=='function')process.exit(1)",paths[P+'identity-pilot-gateway.cjs'],paths[P+'twilio-phone-service.cjs']])
        stage='start private pilot'
        d.run(['systemctl','start',SERVICE]);d.healthy()
        stage='website and security acceptance'
        for n,(dest,_) in MAPPING.items():
            if not dest.startswith('site/'):continue
            status,body=d.request('/'+dest[5:]+'?v=5')
            need(status==200 and body.replace('\r\n','\n')==source[n].decode().replace('\r\n','\n'),'Served source differs: '+dest)
        need(h.baseline()==before,'Existing website/Admin security or routes changed')
        h.verify_page(h.effective_headers(page_headers));d.permissions()
        need(env.read_bytes()==oldenv,'Pilot environment changed unexpectedly')
        for name in ('send','confirm','status'):
            need(d.request(PREFIX+'/phone/'+name,post=True)[0]==404,'Uninvited SMS request not denied')
        key=invitation(d)
        if key:
            for name in ('send','confirm','status'):
                need(d.request(PREFIX+'/phone/'+name,key=key,post=True)[0]==401,'Unauthenticated SMS request not denied')
        count=d.sql("SELECT count(*) FROM teyza_registration.pilot_phone_challenges WHERE created_at>now()-interval '24 hours'")
        need(count.isdigit(),'Unexpected SMS history result')
        print('OTP HANDOFF RECOVERY: INSTALLED')
        print('CURRENT PILOT-WIDE SMS RESERVATIONS (24H): '+count)
        print('CREDENTIALS / DATABASE / SMS LIMITS / NGINX: UNCHANGED')
        print('NO SMS SENT DURING INSTALLATION')
        if key:print('PRIVATE_CODE='+key)
        else:print('EXISTING INVITATION EXPIRED; USE THE VERIFIED INVITATION SCRIPT')
        print('TWILIO ACKNOWLEDGEMENT REPAIR PASSED',flush=True)
    except Exception as exc:
        print('FAILED STEP: '+stage,flush=True)
        print('FAILURE: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True)
        errors=[]
        def restore(label,action):
            try:action()
            except Exception:errors.append(label)
        if stopped:
            restore('stop pilot',lambda:d.run(['systemctl','stop',SERVICE]))
            if changed:
                for n,path in paths.items():restore(MAPPING[n][0],lambda n=n,path=path:d.put(path,originals[n]))
            restore('restart previous pilot',lambda:d.run(['systemctl','start',SERVICE]))
            restore('pilot health',d.healthy)
        print('ROLLBACK: '+('REVIEW '+', '.join(errors) if errors else 'PREVIOUS PILOT RESTORED'),flush=True)
        raise SystemExit(1)
def main():
    ap=argparse.ArgumentParser();ap.add_argument('bundle',type=Path);ap.add_argument('--expected-sha256',required=True)
    mode=ap.add_mutually_exclusive_group();mode.add_argument('--apply',action='store_true');mode.add_argument('--check-bundle',action='store_true')
    args=ap.parse_args();source=load(args.bundle,args.expected_sha256.lower())
    with tempfile.TemporaryDirectory(prefix='teyza-twilio-ack-release-') as td:
        folder=Path(td);d=helper(source,folder,'deploy-twilio-pilot.py');h=helper(source,folder,'fix-pilot-csp.py')
        if args.check_bundle:smoke(source,folder,d);return
        deploy(source,folder,d,h,args.apply)
if __name__=='__main__':
    try:main()
    except RuntimeError as exc:raise SystemExit(str(exc))
