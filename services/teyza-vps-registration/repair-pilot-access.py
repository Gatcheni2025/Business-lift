#!/usr/bin/env python3
"""Repair browser diagnostics and issue a verified private pilot invitation.
Only changes the three pilot static assets and the pilot environment. No
database, Admin, directory, public signup, NGINX or provider modifications.
The caller must capture stdout and must never display the secret line.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import tempfile
import time
import zipfile

ROOT=Path('/opt/teyza-registration-pilot')
SERVICE='teyza-identity-pilot.service'
PREFIX='/api/registration/v1/identity-pilot/readiness'
WEB='web/app-first/public/'
ASSETS={
 'business-registration-pilot.html':'STEP 1',
 'js/registration-identity-pilot.mjs':'PILOT-CLIENT-CLOCK',
 'js/registration-identity-pilot-model.mjs':'PILOT-CLIENT-CLOCK'
}
SCRIPT='services/teyza-vps-registration/repair-pilot-access.py'

def need(ok,message):
    if not ok:raise RuntimeError(message)

def run(args,data=None):
    p=subprocess.run(args,input=data,text=True,capture_output=True,timeout=25)
    if p.returncode:raise RuntimeError(args[0]+' failed')
    return p.stdout.strip()

def load_bundle(path,digest):
    need(path.is_file() and path.stat().st_size<500000,'Invalid archive')
    need(hashlib.sha256(path.read_bytes()).hexdigest()==digest,'Archive checksum mismatch')
    with zipfile.ZipFile(path) as z:
        entries=[i for i in z.infolist() if not i.is_dir()]
        need(len(entries)==4 and {i.filename for i in entries}=={SCRIPT,*[WEB+n for n in ASSETS]},'Unexpected archive files')
        need(all(i.file_size<100000 for i in entries),'Unexpected archive member size')
        source={n:z.read(WEB+n) for n in ASSETS}
    for n,marker in ASSETS.items():need(marker.encode() in source[n],'Unexpected candidate source')
    return source

def atomic(path,data,mode=None):
    fd,tmp=tempfile.mkstemp(prefix='.'+path.name+'.',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        if mode is not None:os.chmod(tmp,mode)
        else:
            old=path.stat();os.chmod(tmp,stat.S_IMODE(old.st_mode));os.chown(tmp,old.st_uid,old.st_gid)
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)

def http(url,key=None,local_https=False):
    args=['curl','--disable','--noproxy','*','--silent','--show-error','--max-time','10']
    if local_https:args+=['--resolve','teyza.co.za:443:127.0.0.1']
    data=None
    if key is not None:
        args+=['--config','-']
        data='header = "X-Teyza-Pilot-Key: '+key+'"\n'
    args+=['--write-out','\n%{http_code}',url]
    result=run(args,data)
    body,status=result.rsplit('\n',1)
    return int(status),body

def readiness(key,local_https):
    base='https://teyza.co.za' if local_https else 'http://127.0.0.1:8790'
    status,body=http(base+PREFIX,key,local_https)
    need(status==200,'Readiness HTTP '+str(status))
    value=json.loads(body)
    need(value.get('schema')==1 and value.get('enabled') is True and value.get('mode')=='identity_only'
         and value.get('publicRegistrationEnabled') is False and value.get('expiresAt',0)>int(time.time()*1000),
         'Unexpected readiness payload')

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('bundle',type=Path)
    parser.add_argument('--expected-sha256',required=True)
    parser.add_argument('--check-bundle',action='store_true')
    args=parser.parse_args()
    source=load_bundle(args.bundle,args.expected_sha256)
    if args.check_bundle:
        print('PILOT REPAIR ARCHIVE: PASSED');return
    need(os.geteuid()==0,'Run with sudo')
    need(ROOT.is_dir() and not ROOT.is_symlink(),'Pilot installation missing')
    need(run(['systemctl','is-active',SERVICE])=='active','Pilot service inactive')
    env=ROOT/'pilot.env'
    paths={n:ROOT/'site'/n for n in source}
    need(all(x.is_file() and not x.is_symlink() for x in [env,*paths.values()]),'Unexpected installed file')
    old={n:path.read_bytes() for n,path in paths.items()}
    oldenv=env.read_bytes()
    codefile=ROOT/'pilot-code.once'
    if codefile.exists():need(codefile.is_file() and not codefile.is_symlink(),'Unexpected invitation file')
    changed=False;env_changed=False
    try:
        changed=True
        for n,data in source.items():atomic(paths[n],data)
        # Check the exact publicly routed static source (no provider calls).
        for n,data in source.items():
            status,body=http('https://teyza.co.za/'+n,local_https=True)
            # run() strips outer whitespace, so compare the same normalization.
            need(status==200 and body.strip()==data.decode().strip(),'Website asset verification failed: '+n)
        print('BROWSER DIAGNOSTICS: UPDATED AND VERIFIED',flush=True)
        key=secrets.token_hex(32)
        lines=[x for x in oldenv.decode().splitlines() if not x.startswith(('TEYZA_IDENTITY_PILOT_SHA256=','TEYZA_IDENTITY_PILOT_EXPIRES_AT='))]
        lines+=['TEYZA_IDENTITY_PILOT_SHA256='+hashlib.sha256(key.encode()).hexdigest(),
                'TEYZA_IDENTITY_PILOT_EXPIRES_AT='+str(int(time.time()*1000)+14400000)]
        atomic(env,('\n'.join(lines)+'\n').encode(),0o600);env_changed=True
        run(['systemctl','restart',SERVICE])
        time.sleep(1)
        readiness(key,False);print('LOOPBACK INVITATION: PASSED',flush=True)
        readiness(key,True);print('NGINX INVITATION: PASSED',flush=True)
        status,_=http('https://teyza.co.za'+PREFIX,local_https=True)
        need(status==404,'Uninvited access not denied')
        atomic(codefile,(key+'\n').encode(),0o600)
        print('UNINVITED ACCESS: DENIED',flush=True)
        # Transport only: the calling PowerShell captures this line privately.
        print('PRIVATE_CODE='+key,flush=True)
    except Exception:
        if changed:
            for n,data in old.items():atomic(paths[n],data)
        if env_changed:
            atomic(env,oldenv,0o600)
            run(['systemctl','restart',SERVICE])
        print('PILOT REPAIR FAILED; PREVIOUS SITE AND CONFIGURATION RESTORED',flush=True)
        raise SystemExit(1)

if __name__=='__main__':
    try:main()
    except RuntimeError as e:raise SystemExit(str(e))
