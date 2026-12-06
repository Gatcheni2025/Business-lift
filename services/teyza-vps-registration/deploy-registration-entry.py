#!/usr/bin/env python3
"""Publish only the safe public registration entry; no signup backend changes."""
import argparse
import base64
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import time

CONFIG=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
ROOT=Path('/var/www/teyza-launch-82f91ae4871a4ae38c119ae42f5e0dfa')
BLOCK=r'location ~ ^/(?:admin(?:\.html)?|pay(?:\.html)?|ads(?:\.html)?|business-register(?:\.html)?|business-listing-pay(?:\.html)?|claim(?:\.html)?|work(?:\.html)?|agents(?:\.html)?|preview|staff|api|webhooks?)(?:/|$) { return 503; }'
ENTRY='location = /business-register.html { limit_except GET { deny all; } try_files /business-register.html =404; }'
MARKER='Online registration is not yet open.'

def patch_config(source):
    if source.count('root '+str(ROOT)+';')!=1 or source.count(BLOCK)!=1 or ENTRY in source:
        raise RuntimeError('Unexpected website route configuration; no changes made.')
    if 'location = /business-register.html' in source:
        raise RuntimeError('Registration route already configured.')
    if source.count('server_name teyza.co.za www.teyza.co.za;')!=2:
        raise RuntimeError('Unexpected main domain virtual hosts.')
    return source.replace(BLOCK,ENTRY+'\n    '+BLOCK,1)

def run(args,**kw):
    return subprocess.run(args,check=True,timeout=40,**kw)
def curl(path,host='teyza.co.za',method='GET',body=False):
    args=['curl','--disable','--noproxy','*','--resolve',host+':443:127.0.0.1','-sS','--max-time','8']
    if method!='GET':args+=['-X',method]
    if not body:args+=['-o','/dev/null','-w','%{http_code}']
    output=subprocess.check_output(args+['https://'+host+path],text=True,timeout=10)
    return output if body else int(output)
def wait_entry(expected):
    consecutive=0
    for _ in range(20):
        if curl('/business-register.html?utm_source=chatgpt.com')==expected:
            consecutive+=1
            if consecutive>=3:return
        else:consecutive=0
        time.sleep(1)
    raise RuntimeError('Public registration route did not reach expected status.')
def atomic(path,data,metadata=None):
    fd,tmp=tempfile.mkstemp(prefix='.'+path.name+'.',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(data);f.flush();os.fsync(f.fileno())
        if metadata is None:os.chmod(tmp,0o644)
        else:
            os.chmod(tmp,stat.S_IMODE(metadata.st_mode));os.chown(tmp,metadata.st_uid,metadata.st_gid)
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def main():
    parser=argparse.ArgumentParser();parser.add_argument('bundle');parser.add_argument('--apply',action='store_true');args=parser.parse_args()
    bundle=json.loads(base64.b64decode(args.bundle,validate=True))
    if set(bundle)!= {'html','css'} or MARKER not in bundle['html'] or '<form' in bundle['html'].lower() or '<script' in bundle['html'].lower():
        raise RuntimeError('Only the non-collecting registration entry is permitted.')
    config=CONFIG.resolve(strict=True)
    if not ROOT.is_dir() or ROOT.is_symlink() or not config.is_file():
        raise RuntimeError('Unexpected public website root or configuration.')
    old=config.read_bytes();updated=patch_config(old.decode('utf-8'))
    files={ROOT/'business-register.html':bundle['html'].encode(),ROOT/'business-registration-entry.css':bundle['css'].encode()}
    if any(p.is_symlink() or (p.exists() and not p.is_file()) for p in files):raise RuntimeError('Unexpected registration file type.')
    for path in ['/business-register.html','/admin/','/pay.html','/business-listing-pay.html','/api/registration']:
        if curl(path)!=503:raise RuntimeError('Public baseline differs for '+path)
    if curl('/admin/',host='admin.teyza.co.za')!=200 or curl('/admin/staff-v72-verification.js',host='admin.teyza.co.za')!=200:
        raise RuntimeError('Existing Admin verification baseline failed.')
    print('PUBLIC ROUTE BASELINE PASSED; ADMIN UNCHANGED',flush=True)
    if not args.apply:
        print('DRY RUN PASSED; NO CHANGES MADE');return
    backup=Path(tempfile.mkdtemp(prefix='teyza-registration-entry-backup-',dir='/root'))
    os.chmod(backup,0o700)
    old_files={p:(p.read_bytes(),p.stat()) if p.exists() else None for p in files}
    config_stat=config.stat();shutil.copy2(config,backup/'nginx.conf')
    for p in files:
        if p.exists():shutil.copy2(p,backup/p.name)
    print('Backup:',backup,flush=True)
    try:
        for p,data in files.items():atomic(p,data)
        atomic(config,updated.encode(),config_stat)
        run(['nginx','-t']);run(['systemctl','reload','nginx'])
        wait_entry(200)
        if MARKER not in curl('/business-register.html?utm_source=chatgpt.com',body=True):
            raise RuntimeError('Unexpected registration page content.')
        if curl('/business-registration-entry.css')!=200 or curl('/business-register.html',method='POST') not in (403,405):
            raise RuntimeError('Registration asset or POST protection failed.')
        for path in ['/admin/','/pay.html','/business-listing-pay.html','/api/registration']:
            if curl(path)!=503:raise RuntimeError('Protected route changed: '+path)
        if curl('/admin/',host='admin.teyza.co.za')!=200 or curl('/admin/staff-v72-verification.js',host='admin.teyza.co.za')!=200:
            raise RuntimeError('Admin route acceptance failed.')
        for link in ['/a.html','/i.html']:
            print('App download link',link,curl(link),flush=True)
        print('PUBLIC REGISTRATION ENTRY: HTTP 200',flush=True)
        print('SIGNUP AND DOCUMENT COLLECTION REMAIN DISABLED',flush=True)
        print('ADMIN, PAYMENT AND PRIVATE API ROUTES PRESERVED',flush=True)
    except Exception:
        atomic(config,old,config_stat)
        for p,prior in old_files.items():
            if prior is None:p.unlink(missing_ok=True)
            else:atomic(p,prior[0],prior[1])
        run(['nginx','-t']);run(['systemctl','reload','nginx']);wait_entry(503)
        print('ORIGINAL PUBLIC ROUTES RESTORED',flush=True)
        raise
if __name__=='__main__':main()
