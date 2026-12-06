#!/usr/bin/env python3
"""Controlled deployment for the installed V7.2 staff portal. No website,
provider, approval-write or marketing route is enabled by this script."""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import time
import urllib.request
import urllib.error

EXPECTED_ROOT=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
SERVICE='teyza-staff.service'
ROLE='teyza_staff_app'

def one(source,old,new):
    if source.count(old)!=1:
        raise RuntimeError('Unexpected source anchor: '+old[:100])
    return source.replace(old,new,1)

def patch_sources(gateway,app,index,panel,ui):
    gateway=one(gateway,"const {makeRegistrations}=require('./registrations.cjs');",
      "const {makeRegistrations}=require('./registrations.cjs');\nconst {makeVerification}=require('./verification.cjs');")
    gateway=one(gateway," const searches=new Set();"," const verification=makeVerification(db);\n const searches=new Set();")
    gateway=one(gateway,"   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){",
      "    }else if(req.method==='POST'&&['/admin/registrations/verification/list','/admin/registrations/verification/detail'].includes(req.url)){\n"
      "      const id=await auth.session(token);requireAdmin(id);result=await verification(id,token,req.url.split('/').pop(),await jsonBody(req));if(!same(await auth.session(token),id))throw err(403,'Session changed.');\n"
      "   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){")
    app=one(app,"resetCrm();resetRegistrations();resetDashCrm();","resetCrm();resetRegistrations();resetDashCrm();resetVerification();")
    app=one(app,"for(const id of ['overview','roster','directory','restricted','nbc-management','operations','performance','email-centre','crm'])",
      "for(const id of ['overview','roster','directory','restricted','nbc-management','operations','performance','email-centre','crm','business-verification'])")
    app=one(app,"function show(panel,title){closeMail();closeContact();",
      "function show(panel,title){closeMail();closeContact();if(panel!=='business-verification')resetVerification();")
    app=one(app,"if(panel==='crm')loadCrm(0);}","if(panel==='crm')loadCrm(0);if(panel==='business-verification')loadVerification(0);}")
    app=one(app,"[['overview','Dashboard'],['roster','Staff accounts']",
      "[['overview','Dashboard'],['business-verification','Business Verification'],['roster','Staff accounts']")
    index=one(index,'<section class="card" id="roster" hidden>',panel+'\n<section class="card" id="roster" hidden>')
    # Preserve the old JS asset for tabs that loaded the previous HTML.
    gateway=one(gateway,"'/admin/staff-v72.js':['app.js','text/javascript; charset=utf-8']",
      "'/admin/staff-v72.js':['app.js','text/javascript; charset=utf-8'],'/admin/staff-v72-verification.js':['app-verification.js','text/javascript; charset=utf-8']")
    index=one(index,'src="/admin/staff-v72.js"','src="/admin/staff-v72-verification.js"')
    return {'gateway.cjs':gateway,'app-verification.js':app+'\n'+ui,'index.html':index}

def run(args, **kw):
    return subprocess.run(args,check=True,**kw)

def get(args):
    return subprocess.check_output(args,text=True,timeout=20).strip()

def service_node():
    # sudo can reset PATH. Resolve the actual executable of the running
    # systemd service, not an unrelated Node installation or guessed path.
    pid=get(['systemctl','show',SERVICE,'-p','MainPID','--value'])
    if not pid.isdecimal() or int(pid)<=1:
        raise RuntimeError('Staff service has no running main process.')
    executable=Path(os.readlink('/proc/'+pid+'/exe'))
    if (not executable.is_absolute() or executable.name not in ('node','nodejs')
            or not executable.is_file() or not os.access(executable,os.X_OK)):
        raise RuntimeError('Staff main process is not an accessible Node.js executable. No changes made.')
    if get(['systemctl','show',SERVICE,'-p','MainPID','--value'])!=pid:
        raise RuntimeError('Staff process changed during validation. Retry before modifying files.')
    version=get([str(executable),'--version'])
    if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?',version):
        raise RuntimeError('Staff runtime is not a recognised Node.js version.')
    print('STAFF NODE RUNTIME:',executable,version,flush=True)
    return str(executable)

def sql(text,query=False):
    cmd=['runuser','-u','postgres','--','psql','-X','-v','ON_ERROR_STOP=1','-d','teyza_staff']
    if query:return get(cmd+['-At','-c',text])
    run(cmd,input=text.encode(),timeout=30)

def curl_status(path,post=False):
    args=['curl','--disable','--noproxy','*','-sS','--max-time','8','--resolve','admin.teyza.co.za:443:127.0.0.1','-o','/dev/null','-w','%{http_code}']
    if post:args+=['-H','X-Teyza-Admin: 1','-H','Origin: https://admin.teyza.co.za','-H','Content-Type: application/json','--data','{"filter":"all","offset":0}']
    return int(get(args+['https://admin.teyza.co.za'+path]))

def wait_health():
    for _ in range(15):
        try:
            if get(['systemctl','is-active',SERVICE])=='active' and curl_status('/admin/')==200:return
        except Exception:pass
        time.sleep(1)
    raise RuntimeError('Admin gateway did not recover.')

def atom(path,data,original_stat):
    fd,tmp=tempfile.mkstemp(prefix='.'+path.name+'.',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(data);f.flush();os.fsync(f.fileno())
        os.chmod(tmp,stat.S_IMODE(original_stat.st_mode))
        os.chown(tmp,original_stat.st_uid,original_stat.st_gid)
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)

def main():
    ap=argparse.ArgumentParser();ap.add_argument('bundle');ap.add_argument('--apply',action='store_true');args=ap.parse_args()
    bundle=json.loads(base64.b64decode(args.bundle,validate=True))
    if set(bundle)!= {'sql','adapter','panel','ui'} or any(not isinstance(v,str) for v in bundle.values()):
        raise RuntimeError('Invalid release bundle.')
    root=Path(get(['systemctl','show',SERVICE,'-p','WorkingDirectory','--value']))
    if root!=EXPECTED_ROOT or get(['systemctl','is-active',SERVICE])!='active':
        raise RuntimeError('Installed permanent staff service does not match reviewed deployment.')
    node=service_node()
    paths=[root/n for n in ['gateway.cjs','app.js','index.html']]
    if any(p.is_symlink() or not p.is_file() for p in paths) or any((root/n).exists() for n in ['verification.cjs','app-verification.js']):
        raise RuntimeError('Unexpected deployed files or verification already installed.')
    original={p.name:p.read_bytes() for p in paths};meta={p.name:p.stat() for p in paths}
    updated=patch_sources(*(original[n].decode('utf-8') for n in ['gateway.cjs','app.js','index.html']),bundle['panel'],bundle['ui'])
    updated['verification.cjs']=bundle['adapter']
    with tempfile.TemporaryDirectory(prefix='teyza-verify-validate-') as td:
        for name,source in updated.items():
            p=Path(td)/name;p.write_text(source)
            if p.suffix in ('.js','.cjs'):run([node,'--check',str(p)],timeout=20)
    privilege=sql("""SELECT CASE WHEN
      NOT has_schema_privilege('teyza_staff_app','teyza_registration','USAGE')
      AND NOT has_function_privilege('teyza_staff_app','teyza_registration.admin_queue(bytea,text,integer)','EXECUTE')
      AND to_regprocedure('teyza_registration.admin_detail(bytea,text)') IS NULL
      AND NOT has_table_privilege('teyza_staff_app','teyza_registration.applications','SELECT')
      AND NOT has_table_privilege('teyza_staff_app','teyza_registration.private_evidence','SELECT')
      THEN 'ready' ELSE 'unsafe' END""",True)
    if privilege!='ready':
        raise RuntimeError('Unexpected registration grants or schema state: '+privilege)
    if curl_status('/admin/')!=200 or curl_status('/admin/registrations/list',True)!=401:
        raise RuntimeError('Existing public Admin baseline failed.')
    print('=== DRY RUN: SOURCE PATCH AND SQL PRIVILEGES ===',flush=True)
    sql('BEGIN;\n'+bundle['sql']+'\nROLLBACK;')
    if not args.apply:
        print('DRY RUN PASSED; NO CHANGES MADE.');return
    backup=Path(tempfile.mkdtemp(prefix='teyza-admin-verification-backup-',dir='/root'))
    os.chmod(backup,0o700)
    for p in paths:shutil.copy2(p,backup/p.name)
    print('Backup:',backup,flush=True)
    installed_sql=False;changed=False
    try:
        sql('BEGIN;\n'+bundle['sql']+'\nCOMMIT;');installed_sql=True
        changed=True
        for name,source in updated.items():
            atom(root/name,source.encode('utf-8'),meta.get(name,meta['app.js'] if name=='app-verification.js' else meta['gateway.cjs']))
        run(['systemctl','restart',SERVICE],timeout=40)
        wait_health()
        for route,want,post in [('/admin/',200,False),('/admin/staff-v72-verification.js',200,False),('/admin/registrations/list',401,True),('/admin/registrations/verification/list',401,True),('/admin/registrations/verification/detail',401,True)]:
            actual=curl_status(route,post);print(route,actual,flush=True)
            if actual!=want:raise RuntimeError('Admin route acceptance failed: '+route)
        direct=sql("""SELECT CASE WHEN
          NOT has_table_privilege('teyza_staff_app','teyza_registration.applications','SELECT')
          AND NOT has_table_privilege('teyza_staff_app','teyza_registration.private_evidence','SELECT')
          AND has_function_privilege('teyza_staff_app','teyza_registration.admin_queue(bytea,text,integer)','EXECUTE')
          AND has_function_privilege('teyza_staff_app','teyza_registration.admin_detail(bytea,text)','EXECUTE')
          THEN 'ready' ELSE 'unsafe' END""",True)
        if direct!='ready':raise RuntimeError('Unexpected final grants.')
        print('BUSINESS VERIFICATION QUEUE INSTALLED; REVIEW ACTIONS LOCKED',flush=True)
    except Exception:
        print('Deployment failed; restoring previous Admin files and grants.',flush=True)
        if changed:
            for name,data in original.items():atom(root/name,data,meta[name])
            (root/'verification.cjs').unlink(missing_ok=True)
            (root/'app-verification.js').unlink(missing_ok=True)
            run(['systemctl','restart',SERVICE],timeout=40)
            wait_health()
        if installed_sql:
            sql("""BEGIN;
            REVOKE EXECUTE ON FUNCTION teyza_registration.admin_queue(bytea,text,integer) FROM teyza_staff_app;
            DROP FUNCTION teyza_registration.admin_detail(bytea,text);
            REVOKE USAGE ON SCHEMA teyza_registration FROM teyza_staff_app;
            COMMIT;""")
        print('Original Admin restored.',flush=True)
        raise

if __name__=='__main__':main()
