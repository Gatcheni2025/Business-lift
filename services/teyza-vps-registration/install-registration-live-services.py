#!/usr/bin/env python3
"""Deploy actual isolated review, evidence and contact processes, and the
Admin Business Verification panel. The public page and NGINX stay locked.
No production customer data, payments, legacy identities or billing changes.
"""
import argparse,hashlib,importlib.util,io,json,os,pwd,grp,re,shutil,stat,subprocess,tempfile,time,zipfile
from pathlib import Path
P='services/teyza-vps-registration/'
FILES=set(["services/teyza-vps-registration/fix-pilot-csp.py","services/teyza-vps-registration/deploy-admin-verification.py","services/teyza-vps-registration/patch-public-review-admin.py","services/teyza-vps-registration/admin-public-review-panel.html","services/teyza-vps-registration/admin-public-review-ui.js","services/teyza-vps-registration/public-review-runtime.cjs","services/teyza-vps-registration/public-review-transport.cjs","services/teyza-vps-registration/public-evidence-runtime.cjs","services/teyza-vps-registration/public-evidence-gateway.cjs","services/teyza-vps-registration/real-evidence-gateway.cjs","services/teyza-vps-registration/real-business-attestation.cjs","services/teyza-vps-registration/real-evidence-admin.cjs","services/teyza-vps-registration/real-evidence-location.cjs","services/teyza-vps-registration/real-evidence-worker-client.cjs","services/teyza-vps-registration/real-evidence-crypto.cjs","services/teyza-vps-registration/owner-auth-compat.cjs","services/teyza-vps-registration/directory-claim.cjs","services/teyza-vps-registration/registration-policy.cjs","services/teyza-vps-registration/public-contact-runtime.cjs","services/teyza-vps-registration/public-contact-gateway.cjs","services/teyza-vps-registration/identity-pilot-gateway.cjs","services/teyza-vps-registration/owner-intake-service.cjs","services/teyza-vps-registration/twilio-phone-service.cjs","services/teyza-vps-registration/paystack-vps-verification.cjs","services/teyza-vps-registration/paystack-reconciliation-worker.cjs","services/teyza-vps-registration/teyza-payment-reconciliation.service","services/teyza-vps-registration/teyza-payment-reconciliation.timer","services/teyza-mobile-v39/business-types.js"])
ROOT=Path('/opt/teyza-registration-live-services')
STAFF=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
KEY=Path('/opt/teyza-real-registration/private/key.v1')
PILOT=Path('/opt/teyza-registration-pilot/pilot.env')
UNITS=Path('/etc/systemd/system')
SERVICES={'teyza-public-contact.service':'teyza_public_contact','teyza-public-evidence.service':'teyza_public_evidence','teyza-public-review.service':'teyza_real_review'}
SOCKET_REVIEW='/run/teyza-public-review/review.sock'
SOCKET_EVIDENCE='/run/teyza-public-evidence/evidence.sock'
PUBLIC='/api/registration/v1/'
PROVIDER={'TEYZA_FIREBASE_WEB_API_KEY':r'AIza[A-Za-z0-9_-]{30,80}','TEYZA_TWILIO_ACCOUNT_SID':r'AC[a-fA-F0-9]{32}','TEYZA_TWILIO_VERIFY_SERVICE_SID':r'VA[a-fA-F0-9]{32}','TEYZA_TWILIO_API_KEY_SID':r'SK[a-fA-F0-9]{32}','TEYZA_TWILIO_API_KEY_SECRET':r'[A-Za-z0-9_-]{20,128}'}
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=45):
    p=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(Path(str(args[0])).name+' check failed (exit '+str(p.returncode)+')')
    return p.stdout
def value(args,timeout=45):return run(args,timeout=timeout).decode().strip()
def sql(q):
    return value(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-c',q])
def bundle(path,digest):
    with Path(path).open('rb') as f:b=f.read(2_000_001)
    need(len(b)<=2_000_000 and re.fullmatch('[a-f0-9]{64}',digest) and hashlib.sha256(b).hexdigest()==digest,'Archive checksum mismatch')
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        entries=z.infolist();dirs={str(d)+'/' for p in FILES for d in Path(p).parents if str(d)!='.'}
        members=[x for x in entries if not x.is_dir()]
        need(len({x.filename for x in entries})==len(entries) and all(x.filename in dirs and x.file_size==0 for x in entries if x.is_dir()),'Unexpected archive directories')
        need(len(members)==len(FILES) and {x.filename for x in members}==FILES and all(x.file_size<250000 and stat.S_IFMT(x.external_attr>>16) in (0,stat.S_IFREG) for x in members),'Unexpected archive files')
        return {p:z.read(p) for p in FILES}
def import_helper(path,name):
    s=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def secret(path,size=None):
    need(path.is_file() and not path.is_symlink() and path.stat().st_uid==0 and stat.S_IMODE(path.stat().st_mode)==0o600,'Protected server credential missing')
    if size is not None:need(path.stat().st_size==size,'Credential length invalid')
def provider_values(raw):
    result={}
    for k,p in PROVIDER.items():
        matches=re.findall(r'^'+k+r'=([^\r\n]+)$',raw,re.M)
        need(len(matches)==1 and re.fullmatch(p,matches[0]) is not None,'Verified provider configuration missing: '+k)
        result[k]=matches[0]
    return result
def role_check(role,login):
    need(role in SERVICES.values(),'Unexpected role')
    expected='true' if login else 'false'
    q=f"""SELECT (rolcanlogin={expected} AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit
     AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid)
     AND NOT EXISTS(SELECT 1 FROM information_schema.tables t WHERE t.table_schema IN ('teyza','teyza_registration') AND t.table_type='BASE TABLE'
       AND has_table_privilege(rolname,format('%I.%I',t.table_schema,t.table_name),'SELECT,INSERT,UPDATE,DELETE'))
     )::text FROM pg_roles r WHERE rolname='{role}'"""
    need(sql(q)=='true','Unexpected database grants: '+role)
def closed(h):
    for suffix,method in [('public-intake/readiness','GET'),('public-intake/intake','POST'),('public-evidence/entry-readiness','GET'),('public-evidence/upload','POST'),('public-evidence/card-start','POST'),('public-evidence/final-submit','POST')]:
        need(h.headers('teyza.co.za',PUBLIC+suffix,method)[0]==503,'Public registration route is not locked: '+suffix)
def file_write(path,data,mode=0o644):
    with path.open('xb') as f:f.write(data);f.flush();os.fsync(f.fileno())
    path.chmod(mode)
def unit_text(name,role,node,modules,staff_group):
    common=f"""[Unit]
Description=Teyza isolated registration service: {name}
After=postgresql.service network-online.target
Wants=network-online.target
[Service]
Type=simple
User={role}
WorkingDirectory={ROOT}
Environment=NODE_PATH={modules}
"""
    if role=='teyza_public_contact':
        common+=f"""Group={role}
EnvironmentFile={ROOT}/private/contact.env
ExecStart={node} {ROOT/P/'public-contact-runtime.cjs'}
"""
    elif role=='teyza_public_evidence':
        common+=f"""Group={role}
SupplementaryGroups=teyza_real_evidence
EnvironmentFile={ROOT}/private/evidence.env
LoadCredential=evidence-key:{KEY}
RuntimeDirectory=teyza-public-evidence
RuntimeDirectoryMode=0700
ExecStart={node} {ROOT/P/'public-evidence-runtime.cjs'}
"""
    else:
        common+=f"""Group={staff_group}
Environment=TEYZA_PUBLIC_REVIEW_ENABLED=true
LoadCredential=evidence-key:{KEY}
RuntimeDirectory=teyza-public-review
RuntimeDirectoryMode=0750
ExecStart={node} {ROOT/P/'public-review-runtime.cjs'}
"""
    return common+"""Restart=on-failure
RestartSec=5s
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
CapabilityBoundingSet=
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0077
MemoryMax=384M
TasksMax=48
[Install]
WantedBy=multi-user.target
"""
def curl_json(url,socket=None,user=None,post=False,invalid=False):
    args=['curl','--disable','--noproxy','*','-sS','--max-time','8','-w','\n%{http_code}']
    if socket:args+=['--unix-socket',socket]
    if post:args+=['-H','Content-Type: application/json','--data','{}']
    if invalid:args+=['-H','Authorization: Bearer '+'0'*64]
    if user:args=['runuser','-u',user,'--']+args
    raw=value(args+[url],12);b,status=raw.rsplit('\n',1)
    return int(status),json.loads(b)
def wait_service(check):
    for _ in range(25):
        try:
            if check():return
        except (RuntimeError,ValueError,OSError):pass
        time.sleep(1)
    raise RuntimeError('Service health not accepted')
def main():
    ap=argparse.ArgumentParser();ap.add_argument('archive');ap.add_argument('--sha256',required=True);ap.add_argument('--apply',action='store_true');args=ap.parse_args()
    need(os.geteuid()==0,'Sudo required')
    src=bundle(args.archive,args.sha256)
    with tempfile.TemporaryDirectory(prefix='teyza-service-release-') as tmp:
        t=Path(tmp)
        for rel,data in src.items():
            dest=t/rel;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(data)
        h=import_helper(t/P/'fix-pilot-csp.py','csp')
        admin=import_helper(t/P/'deploy-admin-verification.py','admin')
        patch=import_helper(t/P/'patch-public-review-admin.py','patch')
        need(not ROOT.exists() and not ROOT.is_symlink(),'Existing release services; inspect instead of overwriting')
        need(all(not (UNITS/n).exists() and not (UNITS/n).is_symlink() for n in SERVICES),'Existing release service unit')
        need(value(['systemctl','show','teyza-staff.service','-p','WorkingDirectory','--value'])==str(STAFF),'Unexpected installed Admin root')
        for name in ['nginx.service','teyza-staff.service','teyza-identity-pilot.service','teyza-real-registration.service','teyza-real-evidence-worker.socket']:
            need(value(['systemctl','is-active',name])=='active','Required service inactive: '+name)
        need(value(['ss','-H','-ltn','sport = :8793'])=='','Contact listener already in use')
        need(not Path(SOCKET_REVIEW).exists() and not Path(SOCKET_EVIDENCE).exists(),'Existing registration socket')
        for role in SERVICES.values():
            role_check(role,False)
            need(subprocess.run(['getent','passwd',role],capture_output=True).returncode==2 and subprocess.run(['getent','group',role],capture_output=True).returncode==2,'Existing operating-system role: '+role)
        need(sql("SELECT count(*) FROM pg_roles WHERE rolname IN ('teyza_registration_payment','teyza_approved_listing_reader') AND NOT rolcanlogin")=='2','Payment and publication roles must be locked')
        secret(KEY,32);secret(PILOT)
        creds=provider_values(PILOT.read_text())
        scanner=Path('/run/teyza-real-evidence/image.sock')
        need(stat.S_ISSOCK(scanner.stat().st_mode) and scanner.stat().st_gid==grp.getgrnam('teyza_real_evidence').gr_gid and stat.S_IMODE(scanner.stat().st_mode)==0o660,'Existing scanner access changed')
        status,locked=curl_json('http://localhost/health','/run/teyza-real-registration/gateway.sock')
        need(status==200 and locked.get('storageReady') is True and locked.get('publicRegistrationEnabled') is False,'Existing locked storage health not accepted')
        before=h.baseline();closed(h)
        staff_user=value(['systemctl','show','teyza-staff.service','-p','User','--value'])
        need(re.fullmatch('[a-z_][a-z0-9_-]{0,63}',staff_user) and staff_user!='root','Unexpected staff process user')
        staff_group=value(['systemctl','show','teyza-staff.service','-p','Group','--value']) or grp.getgrgid(pwd.getpwnam(staff_user).pw_gid).gr_name
        need(re.fullmatch('[a-z_][a-z0-9_-]{0,63}',staff_group) and staff_group!='root' and grp.getgrnam(staff_group).gr_gid!=0,'Unexpected staff socket group')
        node=Path(admin.service_node());modules=STAFF/'node_modules'
        need((modules/'pg/package.json').is_file() and all(re.fullmatch(r'/[A-Za-z0-9_./-]+',str(x)) for x in (node,modules)),'Existing Node/pg runtime unavailable')
        need(re.fullmatch(r'v(22|23|24|25|26)\.\d+\.\d+',value([node,'--version'])),'Node 22+ required')
        index=STAFF/'index.html';gateway=STAFF/'gateway.cjs'
        need(index.is_file() and not index.is_symlink() and gateway.is_file() and not gateway.is_symlink(),'Admin source missing')
        html=index.read_text()
        old_app=STAFF/('app-completion-pilot.js' if 'src="/admin/staff-v72-completion-pilot.js"' in html else 'app-owner-review.js')
        need(old_app.is_file() and not old_app.is_symlink(),'Expected verification source not present')
        additions=[STAFF/'app-real-review.js',STAFF/'public-review-transport.cjs']
        need(all(not p.exists() and not p.is_symlink() for p in additions),'Existing genuine review panel')
        g,a,i=patch.patch_admin(gateway.read_text(),old_app.read_text(),html,src[P+'admin-public-review-panel.html'].decode(),src[P+'admin-public-review-ui.js'].decode())
        updated={gateway:g.encode(),index:i.encode(),additions[0]:a.encode(),additions[1]:src[P+'public-review-transport.cjs']}
        for path,data in updated.items():
            q=t/path.name;q.write_bytes(data)
            if q.suffix in ('.js','.cjs'):run([node,'--check',q])
        for rel in FILES:
            if rel.endswith(('.js','.cjs')):run([node,'--check',t/rel])
        print('EXACT LIVE ADMIN SOURCE PATCH / LOCKED ROUTES / DEDICATED ROLES: VERIFIED',flush=True)
        if not args.apply:
            print('NO CHANGES MADE');return
        backup=Path(tempfile.mkdtemp(prefix='teyza-live-service-backup-',dir='/root'));backup.chmod(0o700)
        originals={p:p.read_bytes() for p in (gateway,index)}
        meta={p:p.stat() for p in (gateway,index,old_app)}
        for p in originals:shutil.copy2(p,backup/p.name)
        print('ADMIN ROLLBACK BACKUP:',backup,flush=True)
        created=False;users=[];roles=[];units=[];admin_changed=False
        try:
            ROOT.mkdir(mode=0o755);created=True
            for rel,data in src.items():
                dest=ROOT/rel;dest.parent.mkdir(parents=True,exist_ok=True);file_write(dest,data)
            private=ROOT/'private';private.mkdir(mode=0o700)
            file_write(private/'contact.env',(''.join(k+'='+v+'\n' for k,v in creds.items())+'TEYZA_PUBLIC_CONTACT_ENABLED=false\n').encode(),0o600)
            file_write(private/'evidence.env',('TEYZA_FIREBASE_WEB_API_KEY='+creds['TEYZA_FIREBASE_WEB_API_KEY']+'\n').encode(),0o600)
            for name,role in SERVICES.items():
                run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',role]);users.append(role)
                sql('ALTER ROLE '+role+' LOGIN');roles.append(role);role_check(role,True)
                login=value(['runuser','-u',role,'--','psql','-X','-w','-qAt','-h','/var/run/postgresql','-U',role,'-d','teyza_staff','-c','SELECT current_user'])
                need(login==role,'Peer login failed: '+role)
                unit=UNITS/name;file_write(unit,unit_text(name,role,node,modules,staff_group).encode());units.append(name)
            run(['systemd-analyze','verify',*[UNITS/n for n in SERVICES]],timeout=60)
            run(['systemctl','daemon-reload'])
            for name in SERVICES:run(['systemctl','start',name],timeout=40)
            def contact_health():
                s,x=curl_json('http://127.0.0.1:8793/health');return s==200 and x.get('contactReady') is False and x.get('publicRegistrationEnabled') is False
            def evidence_health():
                s,x=curl_json('http://localhost/health',SOCKET_EVIDENCE);return s==200 and x.get('evidenceRuntimeReady') is True and x.get('publicRegistrationEnabled') is False
            def review_health():
                s,x=curl_json('http://localhost/health',SOCKET_REVIEW,staff_user);return s==200 and x.get('reviewReady') is True
            wait_service(contact_health);wait_service(evidence_health);wait_service(review_health)
            need(re.search(r'\b127\.0\.0\.1:8793\b',value(['ss','-H','-ltn','sport = :8793'])) is not None,'Contact listener not loopback')
            rs=Path(SOCKET_REVIEW).stat();es=Path(SOCKET_EVIDENCE).stat()
            need(stat.S_ISSOCK(rs.st_mode) and stat.S_IMODE(rs.st_mode)==0o660 and rs.st_gid==grp.getgrnam(staff_group).gr_gid,'Review socket permissions wrong')
            need(stat.S_ISSOCK(es.st_mode) and stat.S_IMODE(es.st_mode)==0o600 and es.st_uid==pwd.getpwnam('teyza_public_evidence').pw_uid,'Evidence socket permissions wrong')
            need(curl_json('http://localhost/internal/registration-review/attestations',SOCKET_REVIEW,staff_user,True,True)[0]==403,'Invalid staff session not denied')
            need(curl_json('http://localhost'+PUBLIC+'public-evidence/entry-readiness',SOCKET_EVIDENCE)[0]==404,'Evidence unexpectedly enabled')
            need(curl_json('http://127.0.0.1:8793'+PUBLIC+'public-intake/readiness')[0]==404,'Contact unexpectedly enabled')
            # Verify actual scanner access from the new service identity with a
            # generated non-personal image; never read or submit owner evidence.
            from PIL import Image
            b=io.BytesIO();Image.new('RGB',(640,480),'white').save(b,format='PNG')
            # Use the worker protocol directly under the service supplementary group.
            probe="const {createProcessor}=require(process.argv[1]);const chunks=[];process.stdin.on('data',x=>chunks.push(x));process.stdin.on('end',async()=>{try{const b=await createProcessor('/run/teyza-real-evidence/image.sock')(Buffer.concat(chunks),'image/png');b.fill(0);console.log('OK')}catch{process.exitCode=1}});"
            out=run(['runuser','-u','teyza_public_evidence','-g','teyza_public_evidence','-G','teyza_real_evidence','--',node,'-e',probe,ROOT/P/'real-evidence-worker-client.cjs'],b.getvalue(),90)
            need(out.strip()==b'OK','New evidence process cannot access scanner')
            print('LIVE CONTACT / EVIDENCE / ADMIN SOCKET SERVICES: INSTALLED AND VERIFIED',flush=True)
            need(all(p.read_bytes()==originals[p] for p in originals),'Admin source changed during installation')
            admin_changed=True
            for p,data in updated.items():admin.atom(p,data,meta.get(p,meta[old_app] if p.suffix=='.js' else meta[gateway]))
            run(['systemctl','restart','teyza-staff.service'],timeout=45);admin.wait_health()
            need(admin.curl_status('/admin/staff-v72-real-review.js')==200,'New Admin UI unavailable')
            for action in patch.ACTIONS:
                need(admin.curl_status('/admin/registrations/real/'+action,True)==401,'Unauthenticated Admin route not denied: '+action)
            closed(h);need(h.baseline()==before,'Existing public website protection or Admin baseline changed')
            for role in SERVICES.values():role_check(role,True)
            run(['systemctl','enable',*SERVICES.keys()])
            print('GENUINE BUSINESS VERIFICATION PANEL: DEPLOYED',flush=True)
            print('PUBLIC REGISTRATION AND PAYMENT ROUTES: CLOSED',flush=True)
            print('PAYSTACK LIVE CREDENTIALS / HISTORY / RECURRING BILLING / PUBLICATION: STILL REQUIRED',flush=True)
        except Exception:
            errors=[]
            def restore(label,action):
                try:action()
                except Exception:errors.append(label)
            if admin_changed:
                for p,data in originals.items():restore(p.name,lambda p=p,data=data:admin.atom(p,data,meta[p]))
                for p in additions:restore(p.name,lambda p=p:p.unlink(missing_ok=True))
                restore('staff restart',lambda:(run(['systemctl','restart','teyza-staff.service'],timeout=45),admin.wait_health()))
            for name in reversed(units):
                restore(name,lambda name=name:run(['systemctl','disable','--now',name]))
                restore(name+' remove',lambda name=name:(UNITS/name).unlink(missing_ok=True))
            if units:restore('daemon reload',lambda:run(['systemctl','daemon-reload']))
            for role in reversed(roles):restore(role+' lock',lambda role=role:sql('ALTER ROLE '+role+' NOLOGIN'))
            for role in reversed(users):restore(role+' remove',lambda role=role:run(['userdel',role]))
            if created:restore('release files',lambda:shutil.rmtree(ROOT))
            print('INSTALLATION STOPPED; '+('CHECK ROLLBACK: '+', '.join(errors) if errors else 'ORIGINAL SERVICES RESTORED'),flush=True)
            raise
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError,zipfile.BadZipFile) as e:raise SystemExit(str(e) if type(e) is RuntimeError else type(e).__name__)
