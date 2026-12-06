#!/usr/bin/env python3
"""Verify the invitation service independently of all website assets.

The only change is a fresh, four-hour invitation to the existing pilot.
No database, Admin, NGINX, website asset or provider configuration changes.
The caller captures stdout and must not display the PRIVATE_CODE line.
"""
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

ROOT=Path('/opt/teyza-registration-pilot')
SERVICE='teyza-identity-pilot.service'
PATH='/api/registration/v1/identity-pilot/readiness'

def require(condition,message):
    if not condition:raise RuntimeError(message)

def run(args,data=None,timeout=20):
    p=subprocess.run(args,input=data,text=True,capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(args[0]+' exited '+str(p.returncode))
    return p.stdout

def atomic(path,data):
    fd,tmp=tempfile.mkstemp(prefix='.pilot-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(data);f.flush();os.fsync(f.fileno())
        os.chmod(tmp,0o600);os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)

def split_http(output):
    # Do not strip the full output: an empty HTTP response starts with the
    # write-out separator. Stripping first would destroy that separator.
    body,status=output.rsplit('\n',1)
    require(re.fullmatch(r'\d{3}',status) is not None,'Unexpected HTTP status')
    return int(status),body

def request(url,key=None,nginx=False):
    args=['curl','--disable','--noproxy','*','--silent','--show-error',
          '--max-time','10','-H','Cache-Control: no-cache',
          '-H','Accept: application/json']
    if nginx:args+=['--resolve','teyza.co.za:443:127.0.0.1']
    data=None
    if key is not None:
        require(re.fullmatch(r'[a-f0-9]{64}',key) is not None,'Invalid generated invitation')
        args+=['--config','-']
        data='header = "X-Teyza-Pilot-Key: '+key+'"\n'
    args+=['--write-out','\n%{http_code}',url]
    return split_http(run(args,data))

def verify(label,url,key,nginx=False):
    status,body=request(url,key,nginx)
    print(label+': HTTP '+str(status),flush=True)
    require(status==200,label+' rejected valid invitation (HTTP '+str(status)+')')
    try:r=json.loads(body)
    except (ValueError,TypeError):raise RuntimeError(label+' returned non-JSON readiness')
    require(isinstance(r,dict) and r.get('schema')==1 and r.get('enabled') is True
        and r.get('mode')=='identity_only' and r.get('publicRegistrationEnabled') is False
        and isinstance(r.get('expiresAt'),int) and r['expiresAt']>int(time.time()*1000),
        label+' returned unexpected readiness')
    print(label+' READINESS: VERIFIED',flush=True)

def start():
    run(['systemctl','restart',SERVICE],timeout=30)
    for _ in range(15):
        try:
            status,body=request('http://127.0.0.1:8790/health')
            if status==200 and json.loads(body).get('mode')=='identity_only':return
        except Exception:pass
        time.sleep(1)
    raise RuntimeError('Pilot service did not become healthy')

def main():
    require(os.geteuid()==0,'Run with sudo')
    require(ROOT.is_dir() and not ROOT.is_symlink(),'Pilot installation missing')
    require(run(['systemctl','is-active',SERVICE]).strip()=='active','Pilot service is inactive')
    env=ROOT/'pilot.env'
    secret=ROOT/'pilot-code.once'
    require(env.is_file() and not env.is_symlink(),'Pilot environment missing')
    require(env.stat().st_uid==0 and stat.S_IMODE(env.stat().st_mode)==0o600,'Unexpected pilot environment permissions')
    require(not secret.exists() or (secret.is_file() and not secret.is_symlink()),'Unexpected private invitation file')
    old=env.read_bytes()
    previous=secret.read_bytes() if secret.exists() else None
    print('PILOT SERVICE: ACTIVE',flush=True)
    key=secrets.token_hex(32)
    expire=int(time.time()*1000)+14400000
    lines=[x for x in old.decode().splitlines() if not x.startswith(('TEYZA_IDENTITY_PILOT_SHA256=','TEYZA_IDENTITY_PILOT_EXPIRES_AT='))]
    lines+=['TEYZA_IDENTITY_PILOT_SHA256='+hashlib.sha256(key.encode('ascii')).hexdigest(),
            'TEYZA_IDENTITY_PILOT_EXPIRES_AT='+str(expire)]
    changed=False
    stage='replace invitation'
    try:
        atomic(env,('\n'.join(lines)+'\n').encode());changed=True
        stage='restart existing pilot';start()
        stage='loopback readiness';verify('LOOPBACK','http://127.0.0.1:8790'+PATH,key)
        stage='local HTTPS readiness';verify('NGINX','https://teyza.co.za'+PATH,key,True)
        stage='uninvited request'
        status,_=request('https://teyza.co.za'+PATH,nginx=True)
        print('UNINVITED REQUEST: HTTP '+str(status),flush=True)
        require(status==404,'Uninvited route should be denied')
        stage='private invitation storage';atomic(secret,(key+'\n').encode('ascii'))
        print('SERVER CLOCK (UTC milliseconds): '+str(int(time.time()*1000)),flush=True)
        print('PRIVATE_CODE='+key,flush=True)
    except Exception as exc:
        print('FAILED STEP: '+stage,flush=True)
        print('FAILURE: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True)
        if changed:
            try:
                atomic(env,old)
                if previous is None:secret.unlink(missing_ok=True)
                else:atomic(secret,previous)
                start()
                print('PREVIOUS INVITATION CONFIGURATION RESTORED',flush=True)
            except Exception:print('ROLLBACK REQUIRES VPS REVIEW',flush=True)
        raise SystemExit(1)

if __name__=='__main__':
    try:main()
    except RuntimeError as exc:raise SystemExit(str(exc))
