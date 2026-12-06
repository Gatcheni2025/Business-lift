#!/usr/bin/env python3
"""Add private business details to the accepted WhatsApp pilot.
No provider sends, credentials, approval, payment or public signup changes.
The additive migration survives rollback; previous pilot remains compatible.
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
MIGRATION=P+'010_pilot_business_details.sql'
SCRIPT=P+'deploy-business-pilot.py'
HELPERS=('deploy-twilio-ack-recovery.py','deploy-twilio-pilot.py','fix-pilot-csp.py')
MAPPING={
 'services/teyza-vps-registration/twilio-phone-service.cjs':'server/twilio-phone-service.cjs',
 'services/teyza-vps-registration/identity-pilot-gateway.cjs':'server/identity-pilot-gateway.cjs',
 'web/app-first/public/js/registration-identity-pilot-model.mjs':'site/js/registration-identity-pilot-model.mjs',
 'web/app-first/public/js/registration-identity-pilot.mjs':'site/js/registration-identity-pilot.mjs',
 'web/app-first/public/business-registration-pilot.html':'site/business-registration-pilot.html',
}
FILES={SCRIPT,MIGRATION,*[P+n for n in HELPERS],*MAPPING}
ACTIONS=('status','save')
def need(ok,message):
    if not ok:raise RuntimeError(message)
def load(path,digest,expected):
    need(path.is_file() and path.stat().st_size<1000000,'Invalid release archive')
    need(hashlib.sha256(path.read_bytes()).hexdigest()==digest,'Archive checksum mismatch')
    with zipfile.ZipFile(path) as z:
        entries=[i for i in z.infolist() if not i.is_dir()]
        need(len(entries)==len(expected) and {i.filename for i in entries}==expected,'Unexpected archive members')
        need(all(i.file_size<300000 for i in entries),'Unexpected member size')
        return {n:z.read(n) for n in expected}
def helper(source,folder,name):
    path=folder/name;path.write_bytes(source[P+name])
    spec=importlib.util.spec_from_file_location(name.replace('-','_'),path)
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def patch_config(config):
    # Clone only the already accepted exact private phone/status route.
    needle='location = '+PREFIX+'/phone/status { limit_except POST { deny all; } client_max_body_size 20k; access_log off; proxy_pass http://127.0.0.1:8790; proxy_http_version 1.1; proxy_set_header Connection close; proxy_set_header Host $host; proxy_set_header Cookie ""; proxy_set_header X-Forwarded-For ""; proxy_set_header Authorization $http_authorization; proxy_set_header Origin $http_origin; proxy_set_header X-Teyza-Pilot-Key $http_x_teyza_pilot_key; proxy_connect_timeout 3s; proxy_read_timeout 30s; }'
    need(config.count(needle)==1,'Existing exact phone/status route not found; no changes made')
    need(not any('location = '+PREFIX+'/business/'+n+' ' in config for n in ACTIONS),'Business routes already exist')
    return config.replace(needle,needle+'\n    '+'\n    '.join(needle.replace('/phone/status','/business/'+n) for n in ACTIONS),1)
def smoke(source,previous,folder,d,node='node'):
    for n,dest in MAPPING.items():
        f=folder/dest;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(source[n])
        if f.suffix in ('.cjs','.mjs'):d.run([node,'--check',f])
    d.run([node,'-e',"const m=require(process.argv[1]);if(typeof m.createTwilioPhone!=='function')process.exit(1)",folder/'server/twilio-phone-service.cjs'])
    need(b'businessPilotEnabled' in source[P+'identity-pilot-gateway.cjs'] and b'registration-identity-pilot.mjs?v=7' in source['web/app-first/public/business-registration-pilot.html'],'Candidate source missing business step')
    need(b'registration-identity-pilot.mjs?v=6' in previous['web/app-first/public/business-registration-pilot.html'] and b'businessPilotEnabled' not in previous[P+'identity-pilot-gateway.cjs'],'Unexpected previous release')
    print('BUSINESS PILOT ARCHIVE / PREVIOUS RELEASE: PASSED',flush=True)
def permissions(d):
    d.permissions()
    need(d.sql("""
SELECT (
 has_function_privilege('teyza_registration_intake','teyza_registration.pilot_whatsapp_status(text,text,text,text)','EXECUTE')
 AND has_function_privilege('teyza_registration_intake','teyza_registration.pilot_whatsapp_save(text,text,text,text,text,boolean)','EXECUTE')
 AND has_function_privilege('teyza_registration_intake','teyza_registration.twilio_whatsapp_reserve(uuid,text,text,text,text,text)','EXECUTE')
 AND has_function_privilege('teyza_registration_intake','teyza_registration.twilio_whatsapp_claim(uuid,text,text,text,text,text)','EXECUTE')
 AND has_function_privilege('teyza_registration_intake','teyza_registration.twilio_whatsapp_finish(uuid,text,text,text,text,text,boolean)','EXECUTE')
 AND NOT has_table_privilege('teyza_registration_intake','teyza_registration.pilot_whatsapp_preferences','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('teyza_staff_app','teyza_registration.pilot_whatsapp_preferences','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_function_privilege('teyza_staff_app','teyza_registration.pilot_whatsapp_save(text,text,text,text,text,boolean)','EXECUTE')
 AND NOT has_function_privilege('teyza_staff_app','teyza_registration.twilio_whatsapp_finish(uuid,text,text,text,text,text,boolean)','EXECUTE')
)::text
""")=='true','Unexpected WhatsApp SQL permissions')
def business_permissions(d):
    permissions(d)
    need(d.sql("""
SELECT (
 has_function_privilege('teyza_registration_intake','teyza_registration.pilot_business_status(text,text,text,text)','EXECUTE')
 AND has_function_privilege('teyza_registration_intake','teyza_registration.pilot_business_save(text,text,text,text,jsonb,boolean)','EXECUTE')
 AND NOT has_table_privilege('teyza_registration_intake','teyza_registration.pilot_business_details','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('teyza_staff_app','teyza_registration.pilot_business_details','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_function_privilege('teyza_staff_app','teyza_registration.pilot_business_save(text,text,text,text,jsonb,boolean)','EXECUTE')
)::text
""")=='true','Unexpected business SQL permissions')
def whatsapp_snapshot(d):
    return d.sql("""SELECT count(*)::text || ':' || md5(coalesce(string_agg(
     p.intake_id::text || ':' || p.choice || ':' || p.primary_proof_id::text || ':' ||
     coalesce(p.secondary_proof_id::text,'') || ':' || p.service_contact_consent::text || ':' || p.recorded_at::text,',' ORDER BY p.intake_id),''))
     FROM teyza_registration.pilot_whatsapp_preferences p
     JOIN teyza_registration.owner_intake o ON o.intake_id=p.intake_id
     WHERE o.state='pending_identity_review'""")
def primary_snapshot(d,installed):
    purpose=" AND c.verification_purpose='primary'" if installed else ''
    # Internal aggregate hash only; do not return personal values to the console.
    return d.sql("""SELECT count(*)::text || ':' ||
      md5(coalesce(string_agg(c.id::text || ':' || c.phone || ':' || c.verified_at::text,',' ORDER BY c.id),''))
      FROM teyza_registration.pilot_phone_challenges c
      JOIN teyza_registration.owner_intake o ON o.intake_id=c.intake_id
      WHERE c.state='verified' AND c.verification_provider='twilio' AND o.state='pending_identity_review'"""+purpose)
def deploy(source,previous,folder,d,h,a,apply):
    need(os.geteuid()==0,'Run with sudo')
    need(d.run(['systemctl','is-active',SERVICE])=='active','Private pilot inactive')
    pid=d.run(['systemctl','show',SERVICE,'-p','MainPID','--value'])
    need(pid.isdigit() and int(pid)>1,'Pilot process unavailable')
    node=Path(os.readlink('/proc/'+pid+'/exe'));need(node.is_file(),'Node runtime unavailable')
    smoke(source,previous,folder,d,node)
    env=ROOT/'pilot.env';stamp=ROOT/'business-migration.sha256'
    need(env.is_file() and not env.is_symlink() and env.stat().st_uid==0 and stat.S_IMODE(env.stat().st_mode)==0o600,'Unexpected pilot configuration')
    oldenv=env.read_bytes()
    need(b'TEYZA_IDENTITY_PILOT_SMS_PROVIDER=twilio\n' in oldenv and b'TEYZA_IDENTITY_PILOT_SMS_READY=true\n' in oldenv and b'TEYZA_IDENTITY_PILOT_WHATSAPP_READY=true\n' in oldenv and b'TEYZA_IDENTITY_PILOT_BUSINESS_READY=true' not in oldenv,'Accepted WhatsApp pilot required')
    uid=re.findall(rb'^TEYZA_IDENTITY_PILOT_SMS_UID_SHA256=([a-f0-9]{64})$',oldenv,re.M)
    rows=d.sql("SELECT auth_uid FROM teyza_registration.owner_intake WHERE state='pending_identity_review' AND auth_project='business-lift-3c19c' AND provider_id='google.com' AND declared_intent='new_business'").splitlines()
    need(len(uid)==1 and len(rows)==1 and hashlib.sha256(rows[0].encode()).hexdigest()==uid[0].decode(),'Original private test identity not matched')
    permissions(d);a.no_active(d)
    installed=d.sql("SELECT (to_regclass('teyza_registration.pilot_business_details') IS NOT NULL)::text")=='true'
    digest=hashlib.sha256(source[MIGRATION]).hexdigest()
    if installed:
        need(stamp.is_file() and not stamp.is_symlink() and stamp.stat().st_uid==0 and stamp.read_text().strip()==digest,'Existing business migration requires review')
        business_permissions(d)
    else:
        need(not stamp.exists(),'Unexpected migration stamp')
        d.sql('BEGIN;\n'+source[MIGRATION].decode()+'\nROLLBACK;')
    proof=primary_snapshot(d,True);wa=whatsapp_snapshot(d)
    need(proof.startswith('1:') and wa.startswith('1:'),'Expected accepted primary phone and saved WhatsApp preference')
    paths={n:ROOT/dest for n,dest in MAPPING.items()}
    originals={}
    for n,path in paths.items():
        need(path.is_file() and not path.is_symlink(),'Installed source missing: '+MAPPING[n])
        data=path.read_bytes();a.verify_previous(MAPPING[n],data,previous[n]);originals[n]=data
    config=h.CONFIG.resolve(strict=True);oldconfig=config.read_bytes();patched=patch_config(oldconfig.decode())
    baseline=h.baseline()
    page_status,page_headers=h.headers('teyza.co.za',h.PAGE);need(page_status==200,'Pilot page unavailable')
    key=a.invitation(d)
    need(key is not None,'Private invitation expired; use existing verified invitation renewal first')
    print('EXISTING PHONE / WHATSAPP / SQL / ROUTE PREFLIGHT: PASSED',flush=True)
    if not apply:print('DRY RUN COMPLETE. No changes made.');return
    backup=Path(tempfile.mkdtemp(prefix='teyza-business-pilot-backup-',dir='/root'));backup.chmod(0o700)
    shutil.copy2(config,backup/'nginx.conf');shutil.copy2(env,backup/'pilot.env')
    for n,path in paths.items():
        target=backup/MAPPING[n];target.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(path,target)
    print('PRIVATE PILOT BACKUP:',backup,flush=True)
    stage='stop private pilot';stopped=False;changed=False;env_changed=False;config_changed=False
    try:
        stopped=True;d.run(['systemctl','stop',SERVICE]);a.no_active(d)
        for n,path in paths.items():a.verify_previous(MAPPING[n],path.read_bytes(),previous[n])
        need(env.read_bytes()==oldenv and config.read_bytes()==oldconfig,'Configuration changed during preflight')
        stage='additive business migration'
        if not installed:
            d.sql('BEGIN;\n'+source[MIGRATION].decode()+'\nCOMMIT;')
            installed=True;d.put(stamp,(digest+'\n').encode(),0o600)
        business_permissions(d)
        need(primary_snapshot(d,True)==proof and whatsapp_snapshot(d)==wa,'Verified contact proof changed')
        stage='install business source';changed=True
        for n,path in paths.items():d.put(path,source[n])
        d.run(['runuser','-u',ROLE,'--',node,'-e',"if(typeof require(process.argv[1]).createPilot!=='function'||typeof require(process.argv[2]).createTwilioPhone!=='function')process.exit(1)",paths[P+'identity-pilot-gateway.cjs'],paths[P+'twilio-phone-service.cjs']])
        stage='mount exact private business routes'
        d.put(config,patched.encode());config_changed=True
        d.run(['nginx','-t']);d.run(['systemctl','reload','nginx'])
        stage='enable private business flag'
        lines=[x for x in oldenv.decode().splitlines() if not x.startswith('TEYZA_IDENTITY_PILOT_BUSINESS_READY=')]
        lines.append('TEYZA_IDENTITY_PILOT_BUSINESS_READY=true')
        d.put(env,('\n'.join(lines)+'\n').encode(),0o600);env_changed=True
        d.run(['systemctl','start',SERVICE]);d.healthy()
        stage='private readiness and route acceptance'
        for _ in range(12):
            status,body=d.request(PREFIX+'/readiness',key=key)
            ready=json.loads(body) if status==200 else {}
            if status==200 and ready.get('businessPilotEnabled') is True:break
            time.sleep(1)
        need(status==200 and ready.get('businessPilotEnabled') is True and ready.get('whatsappPilotEnabled') is True and ready.get('phoneProvider')=='twilio' and ready.get('publicRegistrationEnabled') is False,'Business readiness not confirmed')
        for n in ACTIONS:
            need(d.request(PREFIX+'/business/'+n,post=True)[0]==404,'Uninvited business route not denied: '+n)
            need(d.request(PREFIX+'/business/'+n,key=key,post=True)[0]==401,'Unauthenticated business route not denied: '+n)
        for n,dest in MAPPING.items():
            if not dest.startswith('site/'):continue
            status,body=d.request('/'+dest[5:]+'?v=7')
            need(status==200 and body.replace('\r\n','\n')==source[n].decode().replace('\r\n','\n'),'Served source mismatch: '+dest)
        need(h.baseline()==baseline,'Existing website, directory or Admin security changed')
        h.verify_page(h.effective_headers(page_headers));business_permissions(d)
        need(primary_snapshot(d,True)==proof and whatsapp_snapshot(d)==wa,'Verified contact proof changed')
        print('PRIMARY TWILIO PROOF AND WHATSAPP PREFERENCE: PRESERVED')
        print('BUSINESS DETAILS: PRIVATE PILOT ENABLED')
        print('PUBLIC REGISTRATION / PAYMENTS / APPROVAL: DISABLED')
        print('NO SMS OR WHATSAPP MESSAGES SENT DURING INSTALLATION')
        print('PRIVATE_CODE='+key,flush=True)
        print('BUSINESS PILOT INSTALLATION PASSED',flush=True)
    except Exception as exc:
        print('FAILED STEP: '+stage,flush=True)
        print('FAILURE: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True)
        errors=[]
        def restore(label,action):
            try:action()
            except Exception:errors.append(label)
        if stopped:restore('stop service',lambda:d.run(['systemctl','stop',SERVICE]))
        if config_changed:
            restore('NGINX configuration',lambda:d.put(config,oldconfig))
            restore('NGINX test',lambda:d.run(['nginx','-t']))
            restore('NGINX reload',lambda:d.run(['systemctl','reload','nginx']))
        if changed:
            for n,path in paths.items():restore(MAPPING[n],lambda n=n,path=path:d.put(path,originals[n]))
        if env_changed:restore('environment',lambda:d.put(env,oldenv,0o600))
        if stopped:
            restore('restart previous pilot',lambda:d.run(['systemctl','start',SERVICE]))
            restore('pilot health',d.healthy)
        if installed:print('ADDITIVE BUSINESS SCHEMA RETAINED; NO PROOFS DELETED')
        print('ROLLBACK: '+('REVIEW '+', '.join(errors) if errors else 'PREVIOUS WHATSAPP PILOT RESTORED'),flush=True)
        raise SystemExit(1)
def main():
    ap=argparse.ArgumentParser();ap.add_argument('bundle',type=Path);ap.add_argument('--expected-sha256',required=True)
    ap.add_argument('--previous-bundle',type=Path,required=True);ap.add_argument('--previous-sha256',required=True)
    mode=ap.add_mutually_exclusive_group();mode.add_argument('--check-bundle',action='store_true');mode.add_argument('--apply',action='store_true')
    args=ap.parse_args();source=load(args.bundle,args.expected_sha256,FILES);previous=load(args.previous_bundle,args.previous_sha256,set(MAPPING))
    with tempfile.TemporaryDirectory(prefix='teyza-business-release-') as td:
        folder=Path(td);a,d,h=[helper(source,folder,n) for n in HELPERS]
        if args.check_bundle:smoke(source,previous,folder,d);return
        deploy(source,previous,folder,d,h,a,args.apply)
if __name__=='__main__':
    try:main()
    except RuntimeError as exc:raise SystemExit(str(exc))
