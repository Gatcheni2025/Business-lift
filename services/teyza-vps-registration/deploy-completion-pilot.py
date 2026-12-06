#!/usr/bin/env python3
"""Combined v9 synthetic-only owner and Admin pilot. No live business approval,
real voucher, card, identity document or location publication.
"""
import argparse,fcntl,hashlib,importlib.util,json,os,re,shutil,stat,subprocess,tempfile,time,zipfile
from pathlib import Path
P='services/teyza-vps-registration/'
W='web/app-first/public/'
ROOT=Path('/opt/teyza-registration-pilot')
EVID=Path('/opt/teyza-evidence-pilot')/P
ES='teyza-evidence-pilot.service'
TIMER='teyza-evidence-pilot-cleanup.timer'
CLEAN=Path('/etc/systemd/system/teyza-evidence-pilot-cleanup.service')
PREFIX='/api/registration/v1/identity-pilot/evidence-location'
ACTIONS=('completion-status','completion-membership','completion-submit')
HELPERS=['patch-completion-pilot.py','deploy-admin-verification.py','deploy-admin-owner-review.py','deploy-twilio-pilot.py','deploy-twilio-ack-recovery.py','fix-pilot-csp.py','deploy-synthetic-evidence-pilot.py']
OWNER={
 P+'synthetic-evidence-pilot-gateway.cjs':EVID/'synthetic-evidence-pilot-gateway.cjs',
 W+'js/registration-evidence-location-pilot.mjs':ROOT/'site/js/registration-evidence-location-pilot.mjs',
 W+'js/registration-identity-pilot.mjs':ROOT/'site/js/registration-identity-pilot.mjs',
 W+'business-registration-pilot.html':ROOT/'site/business-registration-pilot.html',
}
ADAPTER=P+'synthetic-completion-service.cjs'
BROWSER=W+'js/registration-completion-pilot.mjs'
PANEL=P+'admin-completion-pilot-panel.html'
UI=P+'admin-completion-pilot-ui.js'
SQL=P+'013_synthetic_membership_review.sql'
FILES={P+'deploy-completion-pilot.py',*OWNER,ADAPTER,BROWSER,PANEL,UI,SQL,*[P+n for n in HELPERS]}
OWNER_SIG='teyza_registration.pilot_completion_owner(text,text,text,text,text,text,text,boolean,integer)'
ADMIN_SIG='teyza_registration.pilot_completion_admin(bytea,text,uuid,integer,text,boolean)'
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def load(bundle,digest):
    need(bundle.is_file() and bundle.stat().st_size<2_000_000,'Invalid completion archive')
    raw=bundle.read_bytes()
    need(re.fullmatch('[a-f0-9]{64}',digest) is not None and hashlib.sha256(raw).hexdigest()==digest,'Completion archive checksum mismatch')
    with zipfile.ZipFile(bundle) as z:
        entries=[x for x in z.infolist() if not x.is_dir()]
        need(len(entries)==len(FILES) and {x.filename for x in entries}==FILES,'Unexpected completion archive files')
        need(all(x.file_size<300000 for x in entries),'Unexpected archive member size')
        return {n:z.read(n) for n in FILES}
def module(source,folder,name):
    file=folder/name;file.write_bytes(source[P+name])
    spec=importlib.util.spec_from_file_location(name.replace('-','_'),file);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    return m
def same_source(a,b):
    return a.replace(b'\r\n',b'\n')==b.replace(b'\r\n',b'\n')
def patch_routes(config):
    # Clone only the accepted exact private evidence status location.
    pattern=r'(?m)^([ \t]*)(location = '+re.escape(PREFIX+'/status')+r' \{[^\n]*\})[ \t]*$'
    matches=list(re.finditer(pattern,config));need(len(matches)==1,'Accepted evidence status NGINX route not found')
    indent,original=matches[0].groups()
    need('proxy_pass http://127.0.0.1:8791;' in original and 'access_log off;' in original
      and 'proxy_intercept_errors off;' in original and 'limit_except POST' in original
      and 'X-Teyza-Pilot-Key $http_x_teyza_pilot_key;' in original,'Unexpected existing evidence route protections')
    need(all('location = '+PREFIX+'/'+a+' ' not in config for a in ACTIONS) and 'location = /js/registration-completion-pilot.mjs ' not in config,'Completion routes already present')
    extra=[original.replace(PREFIX+'/status',PREFIX+'/'+a,1) for a in ACTIONS]
    extra.append('location = /js/registration-completion-pilot.mjs { limit_except GET { deny all; } types { } default_type application/javascript; alias '+str(ROOT/'site/js/registration-completion-pilot.mjs')+'; }')
    return config[:matches[0].end()]+'\n'+'\n'.join(indent+x for x in extra)+config[matches[0].end():]
def patch_cleanup(source):
    needle="DELETE FROM teyza_registration.pilot_location_requests l WHERE synthetic_only AND"
    need(source.count(needle)==1 and 'pg_advisory_xact_lock(7348627,1)' in source and 'pilot_completion WHERE' not in source,'Unexpected existing synthetic retention unit')
    return source.replace(needle,"DELETE FROM teyza_registration.pilot_completion WHERE synthetic_only AND expires_at<=clock_timestamp(); "+needle,1)
def owner_updates(src,patcher):
    browser,identity,html=patcher.patch_browser(src[W+'js/registration-evidence-location-pilot.mjs'].decode(),src[W+'js/registration-identity-pilot.mjs'].decode(),src[W+'business-registration-pilot.html'].decode())
    return {
      OWNER[P+'synthetic-evidence-pilot-gateway.cjs']:patcher.patch_gateway(src[P+'synthetic-evidence-pilot-gateway.cjs'].decode()).encode(),
      OWNER[W+'js/registration-evidence-location-pilot.mjs']:browser.encode(),
      OWNER[W+'js/registration-identity-pilot.mjs']:identity.encode(),
      OWNER[W+'business-registration-pilot.html']:html.encode(),
      EVID/'synthetic-completion-service.cjs':src[ADAPTER],
      ROOT/'site/js/registration-completion-pilot.mjs':src[BROWSER],
    }
def syntax_check(files,folder,node):
    for i,(target,data) in enumerate(files.items()):
        if target.suffix in ('.js','.mjs','.cjs'):
            file=folder/(str(i)+target.suffix);file.write_bytes(data)
            subprocess.run([node,'--check',str(file)],check=True,timeout=15)
def permission_check(d):
    need(d.sql("""
SELECT (
 has_function_privilege('teyza_evidence_pilot','"""+OWNER_SIG+"""','EXECUTE')
 AND has_function_privilege('teyza_staff_app','"""+ADMIN_SIG+"""','EXECUTE')
 AND NOT has_function_privilege('teyza_staff_app','"""+OWNER_SIG+"""','EXECUTE')
 AND NOT has_function_privilege('teyza_evidence_pilot','"""+ADMIN_SIG+"""','EXECUTE')
 AND NOT has_function_privilege('teyza_registration_intake','"""+OWNER_SIG+"""','EXECUTE')
 AND NOT has_function_privilege('teyza_registration_intake','"""+ADMIN_SIG+"""','EXECUTE')
 AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='teyza_registration' AND c.relname IN ('pilot_completion','pilot_completion_audit')
   AND (has_table_privilege('teyza_staff_app',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
   OR has_table_privilege('teyza_evidence_pilot',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')))
 AND NOT EXISTS(SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace
  WHERE n.nspname IN ('teyza','teyza_registration') AND f.prosecdef
    AND NOT (n.nspname='teyza_registration' AND f.proname IN ('pilot_evidence_context','pilot_evidence_save','pilot_location_save','pilot_completion_owner'))
    AND has_function_privilege('teyza_evidence_pilot',f.oid,'EXECUTE'))
 AND NOT has_function_privilege('teyza_staff_app','teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)','EXECUTE')
 AND NOT has_table_privilege('teyza_staff_app','teyza_registration.private_evidence','SELECT')
)::text
""")=='true','Completion role isolation failed')
def verify_live_services(d,h):
    for service in (ES,'teyza-identity-pilot.service','teyza-registration-stage1.service',h.SERVICE,'nginx.service'):
        need(d.run(['systemctl','is-active',service])=='active','Required service inactive: '+service)
    health=json.loads(d.run(['curl','--disable','--noproxy','*','-fsS','--max-time','4','http://127.0.0.1:8791/health']))
    need(health.get('syntheticOnly') is True and health.get('publicRegistrationEnabled') is False,'Evidence pilot health not accepted')
def wait_evidence(d):
    for _ in range(20):
        try:
            health=json.loads(d.run(['curl','--disable','--noproxy','*','-fsS','--max-time','3','http://127.0.0.1:8791/health']))
            if health.get('syntheticOnly') is True and health.get('publicRegistrationEnabled') is False:return
        except Exception:pass
        time.sleep(1)
    raise RuntimeError('Evidence service failed to start')
def snapshots(d):
    # Aggregate checksums only, never print the owner, contact or key values.
    tables=('owner_intake','pilot_phone_challenges','pilot_whatsapp_preferences','pilot_business_details','applications','consumed_vouchers','outbox')
    return {t:d.sql("SELECT count(*)::text||':'||md5(coalesce(string_agg(to_jsonb(x)::text,',' ORDER BY to_jsonb(x)::text),'')) FROM teyza_registration."+t+" x") for t in tables}
def deploy(src,folder,mods,apply):
    patcher,h,ao,d,a,csp,e=mods
    need(os.geteuid()==0,'Run with sudo')
    verify_live_services(d,h);e.permissions(d);ao.verify_permissions(h,True)
    admin=Path(h.get(['systemctl','show',h.SERVICE,'-p','WorkingDirectory','--value']))
    need(admin==h.EXPECTED_ROOT,'Unexpected Admin root')
    need(d.run(['systemctl','is-active',TIMER])=='active','Existing evidence retention timer inactive')
    key=a.invitation(d);need(key is not None,'Private invitation expired; renew before applying')
    admin_node=h.service_node()
    pid=d.run(['systemctl','show',ES,'-p','MainPID','--value'])
    need(pid.isdigit() and int(pid)>1,'Evidence runtime unavailable')
    evidence_node=Path(os.readlink('/proc/'+pid+'/exe'));need(evidence_node.is_file(),'Evidence runtime unavailable')
    originals={}
    for n,path in OWNER.items():
        e.root_owned(path)
        data=path.read_bytes();need(same_source(data,src[n]),'Accepted v8 source changed: '+path.name);originals[path]=data
    admin_paths=[admin/n for n in ('gateway.cjs','app-owner-review.js','index.html')]
    for path in admin_paths:
        need(path.is_file() and not path.is_symlink(),'Accepted Admin source missing: '+path.name)
        originals[path]=path.read_bytes()
    ag,app,index=patcher.patch_admin(*(originals[path].decode() for path in admin_paths),src[PANEL].decode(),src[UI].decode())
    updated=owner_updates(src,patcher)
    updated.update({admin_paths[0]:ag.encode(),admin/'app-completion-pilot.js':app.encode(),admin_paths[2]:index.encode(),admin/'synthetic-completion-service.cjs':src[ADAPTER]})
    config=csp.CONFIG.resolve(strict=True);oldconfig=config.read_bytes()
    originals[config]=oldconfig;updated[config]=patch_routes(oldconfig.decode()).encode()
    e.root_owned(CLEAN);originals[CLEAN]=CLEAN.read_bytes();updated[CLEAN]=patch_cleanup(originals[CLEAN].decode()).encode()
    new=set(updated)-set(originals)
    need(all(not path.exists() and not path.is_symlink() for path in new),'Completion files already exist')
    stats={path:path.stat() for path in originals}
    for path in new:
        if path.parent==admin:stats[path]=stats[admin_paths[1] if path.suffix=='.js' else admin_paths[0]]
        elif path.parent==EVID:stats[path]=stats[OWNER[P+'synthetic-evidence-pilot-gateway.cjs']]
        else:stats[path]=stats[OWNER[W+'js/registration-evidence-location-pilot.mjs']]
    syntax_check({k:v for k,v in updated.items() if k.parent==admin},folder,admin_node)
    syntax_check({k:v for k,v in updated.items() if k.parent!=admin},folder,evidence_node)
    before=csp.baseline();admin_before=ao.baseline(h)
    page_status,page_headers=csp.headers('teyza.co.za',csp.PAGE);need(page_status==200,'Existing pilot page unavailable')
    e.wait_gateway_denial(lambda:d.request(PREFIX+'/status',post=True),404,'V8 UNINVITED STATUS',attempts=1)
    e.wait_gateway_denial(lambda:d.request(PREFIX+'/status',key=key,post=True),401,'V8 UNAUTHENTICATED STATUS',attempts=1)
    need(d.sql("SELECT (to_regclass('teyza_registration.pilot_completion') IS NULL AND to_regclass('teyza_registration.pilot_completion_audit') IS NULL AND to_regprocedure('"+OWNER_SIG+"') IS NULL AND to_regprocedure('"+ADMIN_SIG+"') IS NULL)::text")=='true','Completion schema already present; inspect before retry')
    migration=src[SQL].decode()
    h.sql('BEGIN;\n'+migration+'\nROLLBACK;')
    print('V8 OWNER / ADMIN SOURCE / EXACT ROUTE / SQL DRY RUN: PASSED',flush=True)
    if not apply:
        print('PREFLIGHT COMPLETE. No VPS changes.',flush=True);return
    backup=Path(tempfile.mkdtemp(prefix='teyza-completion-backup-',dir='/root'));backup.chmod(0o700)
    for path,data in originals.items():
        dest=backup/str(path).lstrip('/');dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(path,dest)
    print('COMBINED PILOT BACKUP:',backup,flush=True)
    before_data=snapshots(d);key_hash=hashlib.sha256((EVID.parent.parent/'evidence.env').read_bytes()).digest()
    stage='stop synthetic service and timer';installed=False;changed=False;admin_changed=False;stopped=False
    try:
        stopped=True;d.run(['systemctl','stop',TIMER]);d.run(['systemctl','stop',ES])
        # Wait for any in-flight old cleanup unit before replacing its file.
        # Do not interrupt a PostgreSQL cleanup transaction or start a second.
        for _ in range(20):
            state=d.run(['systemctl','show','teyza-evidence-pilot-cleanup.service','-p','ActiveState','--value'])
            if state in ('inactive','failed'):break
            time.sleep(1)
        else:raise RuntimeError('Previous synthetic cleanup still running')
        for path,data in originals.items():need(path.read_bytes()==data,'Source changed during preflight: '+path.name)
        need(all(not path.exists() and not path.is_symlink() for path in new),'New file appeared during preflight')
        stage='add synthetic completion schema'
        h.sql('BEGIN;\n'+migration+'\nCOMMIT;');installed=True;permission_check(d)
        stage='write private owner, Admin and retention files'
        changed=True
        for path,data in updated.items():
            if path.parent==admin:admin_changed=True
            h.atom(path,data,stats[path])
        d.run(['systemctl','daemon-reload'])
        d.run(['nginx','-t'])
        stage='start evidence and Admin service'
        d.run(['systemctl','start',ES]);wait_evidence(d)
        h.run(['systemctl','restart',h.SERVICE],timeout=45);h.wait_health()
        for action in ACTIONS:
            e.wait_gateway_denial(lambda action=action:e.direct_request(action),404,'LOOPBACK '+action,attempts=1)
            e.wait_gateway_denial(lambda action=action:e.direct_request(action,key),401,'LOOPBACK AUTH '+action,attempts=1)
        stage='activate exact private routes'
        d.run(['systemctl','reload','nginx'])
        for action in ACTIONS:
            e.wait_gateway_denial(lambda action=action:d.request(PREFIX+'/'+action,post=True),404,'NGINX '+action)
            e.wait_gateway_denial(lambda action=action:d.request(PREFIX+'/'+action,key=key,post=True),401,'NGINX AUTH '+action)
        for path,data in updated.items():
            if path.is_relative_to(ROOT/'site'):
                route='/'+str(path.relative_to(ROOT/'site'))+'?v=9'
                status,body=d.request(route)
                need(status==200 and same_source(body.encode(),data),'Served completion source differs: '+path.name)
        need(ao.web_status(h,'admin.teyza.co.za','/admin/staff-v72-completion-pilot.js')==200,'Admin completion asset unavailable')
        for action in ('list','review'):
            need(ao.web_status(h,'admin.teyza.co.za','/admin/registrations/synthetic/'+action,True) in (401,403),'Unauthenticated Admin test route not denied')
        need(csp.baseline()==before and ao.baseline(h)==admin_before,'Unrelated service or security baseline changed')
        csp.verify_page(csp.effective_headers(page_headers))
        permission_check(d);ao.verify_permissions(h,True);verify_live_services(d,h)
        need(snapshots(d)==before_data,'Existing identity/contact/business/registration snapshot changed during deployment')
        need(hashlib.sha256((EVID.parent.parent/'evidence.env').read_bytes()).digest()==key_hash,'Existing evidence key configuration changed')
        d.run(['systemctl','start',TIMER])
        need(d.run(['systemctl','is-active',TIMER])=='active','Retention timer did not recover')
        print('PRIVATE OWNER COMPLETION ROUTES: VERIFIED')
        print('ADMIN TEST REVIEW ROUTES: UNAUTHENTICATED ACCESS DENIED')
        print('SYNTHETIC RETENTION: ACTIVE')
        print('EXISTING IDENTITY / CONTACT / BUSINESS / REGISTRATION / VOUCHERS: PRESERVED')
        print('REAL VOUCHERS / PAYMENTS / BUSINESS APPROVAL / PUBLIC SIGNUP: DISABLED')
        print('COMBINED LOCATION / MEMBERSHIP / ADMIN TEST PILOT: INSTALLED')
        print('PRIVATE_CODE='+key,flush=True)
    except Exception as exc:
        print('INSTALLATION STOPPED AT: '+stage,flush=True)
        print('DIAGNOSTIC: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True)
        errors=[]
        def restore(label,fn):
            try:fn()
            except Exception:errors.append(label)
        if installed:
            restore('new grants',lambda:h.sql('REVOKE EXECUTE ON FUNCTION '+OWNER_SIG+' FROM teyza_evidence_pilot; REVOKE EXECUTE ON FUNCTION '+ADMIN_SIG+' FROM teyza_staff_app;'))
        if changed:
            restore('stop evidence',lambda:d.run(['systemctl','stop',ES]))
            for path,data in originals.items():
                if path in updated:restore(path.name,lambda path=path,data=data:h.atom(path,data,stats[path]))
            for path in new:restore(path.name,lambda path=path:path.unlink(missing_ok=True))
            restore('systemd reload',lambda:d.run(['systemctl','daemon-reload']))
            restore('nginx check',lambda:d.run(['nginx','-t']))
            restore('nginx reload',lambda:d.run(['systemctl','reload','nginx']))
        if stopped:
            restore('evidence start',lambda:d.run(['systemctl','start',ES]));restore('evidence health',lambda:wait_evidence(d))
            restore('retention timer',lambda:d.run(['systemctl','start',TIMER]))
        if admin_changed:
            restore('Admin restart',lambda:h.run(['systemctl','restart',h.SERVICE],timeout=45));restore('Admin health',h.wait_health)
        print('ROLLBACK: '+('CHECK '+', '.join(errors) if errors else 'V8 OWNER AND ADMIN RESTORED'),flush=True)
        if installed:print('ADDITIVE SYNTHETIC SCHEMA RETAINED WITH NEW GRANTS REVOKED; REVIEW BEFORE RETRY',flush=True)
        raise SystemExit(1)
def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('bundle',type=Path);ap.add_argument('--expected-sha256',required=True)
    modes=ap.add_mutually_exclusive_group(required=True);modes.add_argument('--check-bundle',action='store_true');modes.add_argument('--preflight',action='store_true');modes.add_argument('--apply',action='store_true')
    args=ap.parse_args();src=load(args.bundle,args.expected_sha256)
    with tempfile.TemporaryDirectory(prefix='teyza-completion-candidate-') as td:
        folder=Path(td)
        mods=[module(src,folder,n) for n in HELPERS]
        if args.check_bundle:
            files=owner_updates(src,mods[0]);files[Path('admin-completion-pilot-ui.js')]=src[UI]
            syntax_check(files,folder,shutil.which('node') or 'node')
            print('COMBINED COMPLETION ARCHIVE / OWNER SOURCE SYNTAX: PASSED')
        else:
            need(os.geteuid()==0,'Run with sudo')
            with open('/run/teyza-completion-install.lock','a') as lock:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                deploy(src,folder,mods,args.apply)
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,subprocess.SubprocessError,ValueError) as exc:
        print('STOPPED: '+(str(exc) if type(exc) is RuntimeError else type(exc).__name__),flush=True);raise SystemExit(1)
