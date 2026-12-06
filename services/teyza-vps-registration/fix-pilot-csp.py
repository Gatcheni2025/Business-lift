#!/usr/bin/env python3
"""Repair the exact pilot document's Content-Security-Policy.

The original public site deliberately uses connect-src 'none'. Preserve
that policy on every other route. Retain effective inherited security
headers when overriding NGINX add_header at this exact location.
No database, provider, payment, public signup or invitation changes.
"""
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import time

CONFIG=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
PAGE='/business-registration-pilot.html'
LOCATION="location = /business-registration-pilot.html { limit_except GET { deny all; } types { } default_type text/html; alias /opt/teyza-registration-pilot/site/business-registration-pilot.html; }"
AUTH='https://business-lift-3c19c.firebaseapp.com'
AUTH_SCRIPT=('https://www.gstatic.com','https://apis.google.com')
AUTH_CONNECT=('https://identitytoolkit.googleapis.com','https://securetoken.googleapis.com',AUTH,'https://apis.google.com')
ROOT=Path('/opt/teyza-registration-pilot')
READINESS='/api/registration/v1/identity-pilot/readiness'
# Response headers set by the static HTTP transport itself, not by
# add_header. All other existing effective headers must be preserved.
TRANSPORT={'server','date','content-type','content-length','last-modified','etag',
           'accept-ranges','connection','transfer-encoding','content-encoding',
           'keep-alive','alt-svc','vary','expires'}
CSP='content-security-policy'
COOP='cross-origin-opener-policy'

def require(ok,message):
    if not ok:raise RuntimeError(message)

def run(args,data=None,timeout=30):
    p=subprocess.run([str(a) for a in args],input=data,text=True,capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(str(args[0])+' command failed (exit '+str(p.returncode)+')')
    return p.stdout

def parse_policy(value):
    require(',' not in value,'Multiple or unexpected CSP policies; inspect before changing')
    d={}
    for entry in value.split(';'):
        fields=entry.split()
        if not fields:continue
        name=fields[0].lower()
        require(re.fullmatch(r'[a-z][a-z0-9-]*',name) is not None and name not in d,'Unexpected or duplicate CSP directive')
        d[name]=fields[1:]
    return d

def extend(d,name,add,fallback=()):
    old=d.get(name)
    if old is None:
        for k in fallback:
            if k in d:old=d[k];break
    old=[] if old is None else list(old)
    # Remove 'none' only in the three explicitly scoped directives.
    old=[x for x in old if x!="'none'"]
    d[name]=list(dict.fromkeys([*old,*add]))

def pilot_policy(value):
    d=parse_policy(value)
    require(d.get('connect-src')==["'none'"],'Expected connect-src none on pilot; inspect before changing')
    # Existing base-uri, object-src, form-action, frame-ancestors,
    # img-src, style-src, etc. are not relaxed.
    d['connect-src']=["'self'",*AUTH_CONNECT]
    extend(d,'script-src',("'self'",*AUTH_SCRIPT),('default-src',))
    if 'script-src-elem' in d:
        extend(d,'script-src-elem',("'self'",*AUTH_SCRIPT))
    extend(d,'frame-src',(AUTH,),('child-src','default-src'))
    return '; '.join(' '.join([name,*values]) for name,values in d.items())+';'

def parse_headers(raw):
    # curl without redirects may return more than one header block
    # (e.g. an informational response). Only the final HTTP response is used.
    blocks=re.split(r'\r?\n\r?\n',raw.strip())
    blocks=[b for b in blocks if b.startswith('HTTP/')]
    require(bool(blocks),'No HTTP response headers')
    lines=blocks[-1].splitlines()
    match=re.match(r'HTTP/\S+ (\d{3})(?: |$)',lines[0])
    require(match is not None,'Unexpected HTTP status line')
    headers={}
    for line in lines[1:]:
        require(':' in line,'Malformed response header')
        name,value=line.split(':',1)
        name=name.strip().lower()
        require(re.fullmatch(r'[a-z0-9-]+',name) is not None,'Unexpected response header name')
        headers.setdefault(name,[]).append(value.strip())
    return int(match.group(1)),headers

def effective_headers(headers):
    return {k:v[:] for k,v in headers.items() if k not in TRANSPORT}

def header_value(value):
    # We intentionally accept only literal header values. NGINX expands
    # variables in add_header; unexpected dynamic values must be reviewed.
    require(not any(c in value for c in ('\r','\n','"','\\','$')),'Unsupported inherited header value')
    return '"'+value+'"'

def build_patch(old,headers):
    require(old.count(LOCATION)==1,'Exact installed pilot location not found; no changes made')
    require(len(headers.get(CSP,[]))==1,'Expected one enforced CSP header')
    target=effective_headers(headers)
    target[CSP]=[pilot_policy(headers[CSP][0])]
    if target.get(COOP)==['same-origin']:
        target[COOP]=['same-origin-allow-popups']
    # Require no second CSP and do not allow caching of the pilot document.
    target['cache-control']=['no-store, max-age=0']
    declarations=[]
    for name,values in target.items():
        for value in values:
            require(re.fullmatch(r'[a-z0-9-]+',name) is not None,'Unexpected inherited header name')
            require(name not in ('set-cookie','location','content-disposition','authorization','www-authenticate'),
                    'Unexpected sensitive or stateful header on static pilot')
            declarations.append('add_header '+name+' '+header_value(value)+' always;')
    updated=LOCATION[:-1]+'\n        expires off;\n        '+'\n        '.join(declarations)+'\n    }'
    return old.replace(LOCATION,updated,1),target

def atomic(path,data):
    original=path.stat()
    fd,tmp=tempfile.mkstemp(prefix='.'+path.name+'.',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.chmod(tmp,stat.S_IMODE(original.st_mode));os.chown(tmp,original.st_uid,original.st_gid)
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)

def headers(host,path,method='GET'):
    args=['curl','--disable','--noproxy','*','--silent','--show-error',
          '--max-time','10','--resolve',host+':443:127.0.0.1','--dump-header','-','--output','/dev/null']
    if method=='POST':args+=['-X','POST','-H','Content-Type: application/json','--data','{}']
    return parse_headers(run(args+['https://'+host+path]))

PROTECTED=(
 ('teyza.co.za','/','GET'),
 ('teyza.co.za','/business-register.html','GET'),
 ('teyza.co.za','/api/registration/v1/readiness','GET'),
 ('teyza.co.za',READINESS,'GET'),
 ('teyza.co.za','/api/registration/v1/draft','POST'),
 ('teyza.co.za','/js/registration-identity-pilot-model.mjs','GET'),
 ('admin.teyza.co.za','/admin/','GET'),
 ('api.teyza.co.za','/health','GET')
)
def baseline():
    result={}
    for host,path,method in PROTECTED:
        status,h=headers(host,path,method)
        # Compare protection-related headers; transport/date may vary.
        protection={name:values for name,values in h.items() if name in (
            CSP,'content-security-policy-report-only','strict-transport-security',
            'x-frame-options','x-content-type-options','referrer-policy',
            'permissions-policy','cross-origin-opener-policy',
            'cross-origin-embedder-policy','cross-origin-resource-policy',
            'cache-control','x-xss-protection','x-permitted-cross-domain-policies')}
        result[(host,path,method)]=(status,protection)
    require(result[('teyza.co.za','/api/registration/v1/readiness','GET')][0]==503 and
            result[('teyza.co.za',READINESS,'GET')][0]==404 and
            result[('teyza.co.za','/api/registration/v1/draft','POST')][0]==503,
            'Existing public registration protection failed')
    require(result[('admin.teyza.co.za','/admin/','GET')][0]==200 and
            result[('api.teyza.co.za','/health','GET')][0]==200,
            'Existing Admin or directory unavailable')
    return result

def verify_page(target):
    status,h=headers('teyza.co.za',PAGE)
    require(status==200,'Pilot document unavailable')
    actual=effective_headers(h)
    # NGINX header inheritance can change when a location defines its own
    # add_header. Require all original effective protections (and no
    # duplicate enforced CSP) in the response after the change.
    require(actual.get(CSP)==target[CSP],'Pilot CSP is missing, duplicated or unchanged')
    for name,values in target.items():
        require(actual.get(name)==values,'Pilot header acceptance failed: '+name)

def existing_invitation():
    # Use existing invitation only; never print the actual code in normal logs.
    secret=ROOT/'pilot-code.once'
    if not secret.is_file() or secret.is_symlink():return None
    require(secret.stat().st_uid==0 and stat.S_IMODE(secret.stat().st_mode)==0o600,'Unexpected private invitation storage permissions')
    key=secret.read_text().strip()
    require(re.fullmatch(r'[a-f0-9]{64}',key) is not None,'Stored pilot invitation format invalid')
    for label,url,resolve in [('LOOPBACK','http://127.0.0.1:8790'+READINESS,False),('NGINX','https://teyza.co.za'+READINESS,True)]:
        args=['curl','--disable','--noproxy','*','--silent','--show-error','--max-time','10']
        if resolve:args+=['--resolve','teyza.co.za:443:127.0.0.1']
        args+=['--config','-','--write-out','\n%{http_code}',url]
        raw=run(args,'header = "X-Teyza-Pilot-Key: '+key+'"\n')
        body,status=raw.rsplit('\n',1)
        if status=='404':
            print(label+' EXISTING INVITATION: EXPIRED OR NOT ACCEPTED',flush=True)
            return None
        require(status=='200',label+' invitation check returned HTTP '+status)
        value=json.loads(body)
        require(value.get('enabled') is True and value.get('mode')=='identity_only' and
                value.get('publicRegistrationEnabled') is False and value.get('expiresAt',0)>int(time.time()*1000),
                label+' readiness could not be confirmed')
        print(label+' EXISTING INVITATION: VERIFIED',flush=True)
    return key

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--apply',action='store_true');args=parser.parse_args()
    require(os.geteuid()==0,'Run with sudo')
    require(run(['systemctl','is-active','teyza-identity-pilot.service']).strip()=='active','Pilot service inactive')
    config=CONFIG.resolve(strict=True);old=config.read_bytes()
    status,h=headers('teyza.co.za',PAGE)
    require(status==200,'Pilot website unavailable')
    patched,target=build_patch(old.decode('utf-8'),h)
    before=baseline()
    print('CONFIRMED: PILOT PAGE CSP BLOCKS ALL CONNECTIONS',flush=True)
    print('SCOPED POLICY: VPS AND EXISTING AUTH ENDPOINTS ONLY',flush=True)
    if not args.apply:
        print('DRY RUN COMPLETE. No changes made.',flush=True);return
    backup=Path(tempfile.mkdtemp(prefix='teyza-pilot-csp-backup-',dir='/root'));backup.chmod(0o700)
    shutil.copy2(config,backup/'nginx.conf')
    print('NGINX BACKUP:',backup,flush=True)
    try:
        atomic(config,patched.encode('utf-8'))
        run(['nginx','-t']);run(['systemctl','reload','nginx'])
        # Graceful reload can briefly serve old workers.
        for _ in range(12):
            try:verify_page(target);break
            except RuntimeError:time.sleep(1)
        else:verify_page(target)
        require(baseline()==before,'Unrelated website or service headers/status changed')
        print('PILOT PAGE CSP: FIXED AND VERIFIED',flush=True)
        print('EXISTING WEBSITE / ADMIN / DIRECTORY / PUBLIC SIGNUP PROTECTION: UNCHANGED',flush=True)
    except Exception as exc:
        atomic(config,old);run(['nginx','-t']);run(['systemctl','reload','nginx'])
        print('CSP REPAIR FAILED: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True)
        print('ORIGINAL NGINX CONFIGURATION RESTORED',flush=True)
        raise SystemExit(1)
    # Invitation verification is deliberately separate: an expired code
    # must not roll back the correct document security policy.
    try:
        key=existing_invitation()
        if key:print('PRIVATE_CODE='+key,flush=True)
        else:print('NO VALID STORED INVITATION; CSP FIX REMAINS INSTALLED',flush=True)
    except Exception as exc:
        print('INVITATION CHECK FAILED: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True)
        print('CSP FIX REMAINS INSTALLED',flush=True)
    print('PILOT CSP INSTALLATION PASSED',flush=True)

if __name__=='__main__':
    try:main()
    except RuntimeError as exc:raise SystemExit(str(exc))
