#!/usr/bin/env python3
"""Install invitation-free static page and all six validated migrations. No public intake, provider calls, approval or payment activation."""
import argparse, hashlib, importlib.util, io, json, os, re, shutil, stat, subprocess, sys, tempfile, time, zipfile
from pathlib import Path

P='services/teyza-vps-registration/'
W='web/app-first/public/'
CONFIG=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
ROOT=Path('/opt/teyza-public-registration-site')
SOCKET='/run/teyza-real-registration/gateway.sock'
PAGE='/business-registration-public.html'
PREFIX='/api/registration/v1/private-evidence'
BLOCK=r'location ~ ^/(?:admin(?:\.html)?|pay(?:\.html)?|ads(?:\.html)?|business-register(?:\.html)?|business-listing-pay(?:\.html)?|claim(?:\.html)?|work(?:\.html)?|agents(?:\.html)?|preview|staff|api|webhooks?)(?:/|$) { return 503; }'
NAMES=["business-registration-public.html","business-registration-real.css","business-registration-pilot.css","js/registration-public-identity.mjs","js/registration-public-contact.mjs","js/registration-public-evidence.mjs","js/registration-real-entry.mjs","js/registration-real-evidence.mjs","js/registration-pilot-firebase.mjs","js/registration-form-model.mjs"]
ASSETS={PAGE:'text/html; charset=utf-8', **{'/registration-release/'+x:('text/css; charset=utf-8' if x.endswith('.css') else 'application/javascript; charset=utf-8') for x in NAMES[1:]}}
HELPER=P+'fix-pilot-csp.py'
MIGRATIONS=["016_real_business_attestation.sql","017_public_contact_admission.sql","018_public_evidence_integration.sql","019_public_membership_selection.sql","020_vps_paystack_verification.sql","021_public_final_approval.sql"]
FILES={HELPER,*[P+x for x in MIGRATIONS],*[W+x for x in NAMES]}
PUBLIC_LOCKS=[('/api/registration/v1/public-intake/readiness','GET'),('/api/registration/v1/public-intake/intake','POST'),('/api/registration/v1/public-evidence/entry-readiness','GET'),('/api/registration/v1/public-evidence/entry-save','POST'),('/api/registration/v1/public-evidence/card-start','POST'),('/api/registration/v1/public-evidence/final-submit','POST')]
ROLES="'teyza_public_contact','teyza_public_evidence','teyza_registration_payment','teyza_approved_listing_reader'"
TABLES="'real_business_attestations','public_contact_admissions','public_membership_intents','public_card_verifications','public_final_submissions','public_listing_entitlements'"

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
    need('/registration-release/' not in old and all(('location = '+r+' ') not in old for r in ASSETS),'Public routes already configured; inspect before changing')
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

def db(statement):
    return run(['runuser','-u','postgres','--','/usr/bin/psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],statement.encode(),180)
def schema_state():
    return json.loads(db("SELECT json_build_object('tables',(SELECT count(*) FROM information_schema.tables WHERE table_schema='teyza_registration' AND table_name IN ("+TABLES+")),'roles',(SELECT count(*) FROM pg_roles WHERE rolname IN ("+ROLES+")),'login',(SELECT count(*) FROM pg_roles WHERE rolname IN ("+ROLES+",'teyza_real_review') AND rolcanlogin));"))
def migration(src,apply=False):
    guard="DO $check$ BEGIN IF (SELECT count(*) FROM pg_roles WHERE rolname IN ("+ROLES+"))<>4 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ("+ROLES+",'teyza_real_review') AND rolcanlogin) THEN RAISE EXCEPTION 'New roles must remain locked'; END IF; END $check$;"
    db("BEGIN;\nSET LOCAL lock_timeout='3s';\nSET LOCAL statement_timeout='30s';\n"+'\n'.join(src[P+x].decode() for x in MIGRATIONS)+"\n"+guard+"\n"+("COMMIT;" if apply else "ROLLBACK;")+"\n")
def public_assets(src):
    page=src[W+NAMES[0]]
    need(b'No invitation is required.' in page and b'id="pilot-gate"' in page,'Unexpected public page')
    need(page.count(b'href="/business-registration-real.css"')==1 and page.count(b'src="/js/registration-public-identity.mjs"')==1,'Unexpected public assets')
    page=page.replace(b'href="/business-registration-real.css"',b'href="/registration-release/business-registration-real.css"').replace(b'src="/js/registration-public-identity.mjs"',b'src="/registration-release/js/registration-public-identity.mjs"')
    result={PAGE:page}
    for name in NAMES[1:]:
        data=src[W+name]
        if name=='business-registration-real.css':
            need(data.count(b'url("/business-registration-pilot.css")')==1,'Unexpected stylesheet import')
            data=data.replace(b'url("/business-registration-pilot.css")',b'url("/registration-release/business-registration-pilot.css")')
        result['/registration-release/'+name]=data
    return result
def locked(h):
    for route,method in PUBLIC_LOCKS:
        need(h.headers('teyza.co.za',route,method)[0]==503,'Public route not locked: '+route)
def read_asset(route):
    return run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-fsS','--max-time','8','https://teyza.co.za'+route],timeout=12)

def main():
    ap=argparse.ArgumentParser();ap.add_argument('bundle');ap.add_argument('--sha256',required=True);ap.add_argument('--apply',action='store_true');args=ap.parse_args()
    need(os.geteuid()==0,'Sudo required')
    src=bundle(args.bundle,args.sha256)
    assets=public_assets(src)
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
        locked(h)
        need(schema_state()=={'tables':0,'roles':0,'login':0},'Unexpected migration state; inspect before applying')
        migration(src,False)
        need(schema_state()=={'tables':0,'roles':0,'login':0},'Migration dry-run did not roll back')
        print('ALL SIX MIGRATIONS DRY RUN: PASSED',flush=True)
        print('LOCKED VPS / EXISTING WEBSITE / ADMIN BASELINE: PASSED',flush=True)
        if not args.apply:
            print('PUBLIC WEBSITE STAGE PREFLIGHT: PASSED; NO CHANGES MADE',flush=True);return
        backup=Path(tempfile.mkdtemp(prefix='teyza-public-site-backup-',dir='/root'));backup.chmod(0o700)
        shutil.copy2(config,backup/'nginx.conf')
        print('NGINX BACKUP:',backup,flush=True)
        created=False;config_changed=False;commit_attempted=False
        try:
            ROOT.mkdir(mode=0o755);created=True;ROOT.chmod(0o755)
            for route in ASSETS:
                dest=ROOT/route.lstrip('/');dest.parent.mkdir(parents=True,exist_ok=True,mode=0o755);dest.parent.chmod(0o755)
                with dest.open('xb') as f:f.write(assets[route]);f.flush();os.fsync(f.fileno())
                dest.chmod(0o644)
            h.atomic(config,updated.encode());config_changed=True
            run(['nginx','-t']);run(['systemctl','reload','nginx'])
            for _ in range(12):
                try:
                    if read_asset(PAGE)==assets[PAGE]:break
                except RuntimeError:pass
                time.sleep(1)
            for route in ASSETS:need(read_asset(route)==assets[route],'Published asset differs: '+route)
            status,headers=h.headers('teyza.co.za',PAGE)
            need(status==200 and all(headers.get(k)==v for k,v in target.items()),'Real page security headers differ')
            need(h.headers('teyza.co.za',PAGE,'POST')[0] in (403,405),'Unexpected page POST access')
            health();need(h.baseline()==before,'Existing website or Admin changed')
            for route in ('entry-availability','entry-readiness','upload','entry-save'):
                need(h.headers('teyza.co.za',PREFIX+'/'+route,'GET')[0]==503,'Private registration API unexpectedly open')
            locked(h)
            commit_attempted=True
            migration(src,True)
            need(schema_state()=={'tables':6,'roles':4,'login':0},'Unexpected committed schema state')
            print('MIGRATIONS 016-021: INSTALLED; NEW ROLES NOLOGIN',flush=True)
            print('NO-INVITATION WEBSITE: PUBLISHED AND VERIFIED',flush=True)
            print('PUBLIC INTAKE / EVIDENCE / PAYMENT / APPROVAL: LOCKED',flush=True)
            print('PUBLIC WEBSITE AND SCHEMA INSTALLATION: PASSED',flush=True)
        except Exception:
            if config_changed:
                h.atomic(config,old);run(['nginx','-t']);run(['systemctl','reload','nginx'])
            if created:shutil.rmtree(ROOT)
            print('PUBLIC WEBSITE STAGE STOPPED; ORIGINAL ROUTES RESTORED',flush=True)
            if commit_attempted:print('DATABASE COMMIT ATTEMPTED: INSPECT CATALOG BEFORE RETRYING',flush=True)
            raise

if __name__=='__main__':
    try:main()
    except (RuntimeError, OSError, ValueError, subprocess.SubprocessError) as e:
        raise SystemExit(str(e) if type(e) is RuntimeError else type(e).__name__)
