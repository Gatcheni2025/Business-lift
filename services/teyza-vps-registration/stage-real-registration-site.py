#!/usr/bin/env python3
"""Stage only the invitation-gated website assets; the private API stays blocked.
Migration 016 is dry-run and rolled back. No provider, payment, staff or key changes.
"""
import argparse, hashlib, importlib.util, io, json, os, re, shutil, stat, subprocess, sys, tempfile, time, zipfile
from pathlib import Path

P='services/teyza-vps-registration/'
W='web/app-first/public/'
CONFIG=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
ROOT=Path('/opt/teyza-real-registration-site')
SOCKET='/run/teyza-real-registration/gateway.sock'
PAGE='/business-registration-real.html'
PREFIX='/api/registration/v1/private-evidence'
BLOCK=r'location ~ ^/(?:admin(?:\.html)?|pay(?:\.html)?|ads(?:\.html)?|business-register(?:\.html)?|business-listing-pay(?:\.html)?|claim(?:\.html)?|work(?:\.html)?|agents(?:\.html)?|preview|staff|api|webhooks?)(?:/|$) { return 503; }'
ASSETS={PAGE:'text/html; charset=utf-8','/business-registration-real.css':'text/css; charset=utf-8',
 '/js/registration-real-identity.mjs':'application/javascript; charset=utf-8',
 '/js/registration-real-entry.mjs':'application/javascript; charset=utf-8',
 '/js/registration-real-evidence.mjs':'application/javascript; charset=utf-8',
 '/js/registration-form-model.mjs':'application/javascript; charset=utf-8'}
HELPER=P+'fix-pilot-csp.py'
SQL=P+'016_real_business_attestation.sql'
FILES={HELPER,SQL,*[W+r.lstrip('/') for r in ASSETS]}

def need(ok,message):
    if not ok:raise RuntimeError(message)

def run(args,data=None,timeout=35):
    p=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(Path(str(args[0])).name+' command failed; exit '+str(p.returncode))
    return p.stdout

def bundle(path,digest):
    with Path(path).open('rb') as f:b=f.read(2000001)
    need(len(b)<=2000000 and re.fullmatch('[a-f0-9]{64}',digest) and hashlib.sha256(b).hexdigest()==digest,'Bundle checksum mismatch')
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        entries=z.infolist()
        # git archive writes explicit ancestor directory entries alongside files.
        allowed_dirs={str(parent)+'/' for p in FILES for parent in Path(p).parents if str(parent)!='.'}
        dirs=[x for x in entries if x.is_dir()]
        members=[x for x in entries if not x.is_dir()]
        need(len({x.filename for x in entries})==len(entries),'Duplicate website archive entry')
        need(all(x.filename in allowed_dirs and x.file_size==0 for x in dirs),'Unexpected website archive directory')
        need(len(members)==len(FILES) and {x.filename for x in members}==FILES and all(x.file_size<250000 and stat.S_IFMT(x.external_attr>>16) in (0,stat.S_IFREG) for x in members),'Unexpected website bundle file')
        print('WEBSITE ARCHIVE / EXACT FILES / DIRECTORY ENTRIES: PASSED',flush=True)
        return {p:z.read(p) for p in FILES}

def patch_config(old,h,headers):
    need(old.count(BLOCK)==1 and old.count('server_name teyza.co.za www.teyza.co.za;')==2,'Unexpected main website configuration')
    need(PREFIX not in old and SOCKET not in old and all(('location = '+r+' ') not in old for r in ASSETS),'Real routes already configured; inspect before changing')
    need(len(headers.get(h.CSP,[]))==1,'Existing pilot CSP not verified')
    target=h.effective_headers(headers)
    d=h.parse_policy(headers[h.CSP][0])
    # Locked page may fetch only same-origin readiness; never load a provider yet.
    d['connect-src']=["'self'"]
    d['script-src']=["'self'"]
    if 'script-src-elem' in d:d['script-src-elem']=["'self'"]
    target[h.CSP]=['; '.join(' '.join([k,*v]) for k,v in d.items())+';']
    target['cache-control']=['no-store, max-age=0']
    declarations=[]
    for name,values in target.items():
        need(re.fullmatch('[a-z0-9-]+',name) and name not in ('set-cookie','location','content-disposition','authorization','www-authenticate'),'Unexpected inherited page header')
        for value in values:declarations.append('add_header '+name+' '+h.header_value(value)+' always;')
    routes=[]
    for route,mime in ASSETS.items():
        # MIME values are fixed constants; quoted value includes the charset.
        extras=' expires off; '+' '.join(declarations) if route==PAGE else ''
        routes.append('location = '+route+' { limit_except GET { deny all; } types { } default_type "'+mime+'"; alias '+str(ROOT/route.lstrip('/'))+';'+extras+' }')
    return old.replace(BLOCK,'\n    '.join(routes)+'\n    '+BLOCK,1),target

def health():
    for service in ('teyza-real-registration.service','teyza-real-evidence-worker.socket','teyza-identity-pilot.service','teyza-staff.service','nginx.service'):
        need(run(['systemctl','is-active',service]).strip()==b'active','Required service inactive: '+service)
    r=json.loads(run(['curl','--disable','--noproxy','*','--unix-socket',SOCKET,'-fsS','--max-time','5','http://localhost/health']))
    need(r.get('storageReady') is True and all(r.get(x) is False for x in ('privateCaptureEnabled','adminReviewEnabled','publicRegistrationEnabled','paymentsEnabled')),'Private registration gateway is not in expected locked state')
    config=run(['nginx','-T'],timeout=20).decode()
    need(PREFIX not in config and SOCKET not in config,'Unexpected private API proxy; no changes made')

def migration_dry_run(src):
    statement=b"BEGIN;\nSET LOCAL lock_timeout='3s';\nSET LOCAL statement_timeout='30s';\n"+src[SQL]+b"\nROLLBACK;\n"
    run(['runuser','-u','postgres','--','/usr/bin/psql','-X','-w','-q','-v','ON_ERROR_STOP=1','-d','teyza_staff'],statement,45)
    print('REAL DECLARATION MIGRATION DRY RUN: PASSED (ROLLED BACK)',flush=True)

def read_asset(route):
    return run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-fsS','--max-time','8','https://teyza.co.za'+route],timeout=12)

def main():
    ap=argparse.ArgumentParser();ap.add_argument('bundle');ap.add_argument('--sha256',required=True);ap.add_argument('--apply',action='store_true');args=ap.parse_args()
    need(os.geteuid()==0,'Sudo required')
    src=bundle(args.bundle,args.sha256)
    page=src[W+PAGE.lstrip('/')].decode()
    js=src[W+'js/registration-real-identity.mjs'].decode()
    need('registration-real-identity.mjs' in page and 'id="pilot-business"' not in page and 'checkRealEntryAvailability(value)' in js and 'mountRealEntry' in js and 'api.saveBusiness' not in js,'Unexpected real entry source')
    with tempfile.TemporaryDirectory(prefix='teyza-real-site-check-') as tmp:
        q=Path(tmp)/'csp_helper.py';q.write_bytes(src[HELPER])
        spec=importlib.util.spec_from_file_location('csp_helper',q);h=importlib.util.module_from_spec(spec);spec.loader.exec_module(h)
        health()
        config=CONFIG.resolve(strict=True);old=config.read_bytes()
        need(not ROOT.exists() and not ROOT.is_symlink() and not ROOT.parent.is_symlink(),'Existing real website stage; inspect instead of overwriting')
        before=h.baseline()
        for route in ('entry-availability','entry-readiness','upload','entry-save'):
            need(h.headers('teyza.co.za',PREFIX+'/'+route,'GET')[0]==503,'Private API is not blocked')
        status,pilot_headers=h.headers('teyza.co.za','/business-registration-pilot.html')
        need(status==200,'Existing pilot page unavailable')
        updated,target=patch_config(old.decode(),h,pilot_headers)
        for route in ('/business-registration-pilot.css','/js/registration-identity-pilot-model.mjs','/js/registration-pilot-firebase.mjs'):
            need(h.headers('teyza.co.za',route)[0]==200,'Required existing website asset unavailable: '+route)
        migration_dry_run(src)
        print('LOCKED VPS / EXISTING WEBSITE / ADMIN BASELINE: PASSED',flush=True)
        if not args.apply:
            print('REAL WEBSITE STAGE PREFLIGHT: PASSED; NO CHANGES MADE',flush=True);return
        backup=Path(tempfile.mkdtemp(prefix='teyza-real-site-backup-',dir='/root'));backup.chmod(0o700)
        shutil.copy2(config,backup/'nginx.conf')
        print('NGINX BACKUP:',backup,flush=True)
        created=False;config_changed=False
        try:
            ROOT.mkdir(mode=0o755);created=True;ROOT.chmod(0o755)
            for route in ASSETS:
                dest=ROOT/route.lstrip('/');dest.parent.mkdir(parents=True,exist_ok=True,mode=0o755);dest.parent.chmod(0o755)
                with dest.open('xb') as f:f.write(src[W+route.lstrip('/')]);f.flush();os.fsync(f.fileno())
                dest.chmod(0o644)
            h.atomic(config,updated.encode());config_changed=True
            run(['nginx','-t']);run(['systemctl','reload','nginx'])
            for _ in range(12):
                try:
                    if read_asset(PAGE)==src[W+PAGE.lstrip('/')]:break
                except RuntimeError:pass
                time.sleep(1)
            for route in ASSETS:need(read_asset(route)==src[W+route.lstrip('/')],'Published asset differs: '+route)
            status,headers=h.headers('teyza.co.za',PAGE)
            need(status==200 and all(headers.get(k)==v for k,v in target.items()),'Real page security headers differ')
            need(h.headers('teyza.co.za',PAGE,'POST')[0] in (403,405),'Unexpected page POST access')
            health();need(h.baseline()==before,'Existing website or Admin changed')
            for route in ('entry-availability','entry-readiness','upload','entry-save'):
                need(h.headers('teyza.co.za',PREFIX+'/'+route,'GET')[0]==503,'Private registration API unexpectedly open')
            print('REAL WEBSITE ASSETS: PUBLISHED AND VERIFIED',flush=True)
            print('REAL CAPTURE / PUBLIC REGISTRATION / PAYMENT: LOCKED',flush=True)
            print('REAL WEBSITE STAGE: PASSED',flush=True)
        except Exception:
            if config_changed:
                h.atomic(config,old);run(['nginx','-t']);run(['systemctl','reload','nginx'])
            if created:shutil.rmtree(ROOT)
            print('REAL WEBSITE STAGE STOPPED; ORIGINAL ROUTES RESTORED',flush=True)
            raise

if __name__=='__main__':
    try:main()
    except (RuntimeError, OSError, ValueError, subprocess.SubprocessError) as e:
        raise SystemExit(str(e) if type(e) is RuntimeError else type(e).__name__)
