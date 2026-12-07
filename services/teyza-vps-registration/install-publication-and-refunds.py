#!/usr/bin/env python3
"""Deploy the actual approved-listing API and optional live refund worker.
No new card checkout, monthly charge, or business approval is activated.
Secrets are read only via the VPS terminal or protected credential files.
"""
import argparse, getpass, hashlib, importlib.util, io, json, os, pwd, re, secrets, shutil, stat, subprocess, sys, tempfile, time, urllib.request, urllib.error, ssl, socket, zipfile
from pathlib import Path
P='services/teyza-vps-registration/'
FILES=set(["services/teyza-vps-registration/022_approved_nearby.sql","services/teyza-vps-registration/approved-listings-runtime.cjs","services/teyza-vps-registration/real-evidence-gateway.cjs","services/teyza-vps-registration/fix-pilot-csp.py","services/teyza-vps-registration/paystack-vps-verification.cjs","services/teyza-vps-registration/paystack-reconciliation-worker.cjs"])
CONFIG=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
UNITS=Path('/etc/systemd/system')
STAFF=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
LIST=Path('/opt/teyza-approved-listings')
PAY=Path('/opt/teyza-registration-payment')
LROLE='teyza_approved_listing_reader'
PROLE='teyza_registration_payment'
LSERVICE='teyza-approved-listings.service'
PSERVICE='teyza-payment-reconciliation.service'
TIMER='teyza-payment-reconciliation.timer'
ROUTE='/api/registration/v1/approved-listings'
FUNCTION='teyza_registration.public_approved_nearby(double precision,double precision,integer,text)'
ZONE=Path('/etc/nginx/conf.d/teyza-approved-listings-rate.conf')
BLOCK=r'location ~ ^/(?:admin(?:\.html)?|pay(?:\.html)?|ads(?:\.html)?|business-register(?:\.html)?|business-listing-pay(?:\.html)?|claim(?:\.html)?|work(?:\.html)?|agents(?:\.html)?|preview|staff|api|webhooks?)(?:/|$) { return 503; }'
LOCKS=[('/api/registration/v1/public-intake/readiness','GET'),('/api/registration/v1/public-evidence/entry-readiness','GET'),('/api/registration/v1/public-evidence/card-start','POST'),('/api/registration/v1/public-evidence/final-submit','POST')]
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=45):
    r=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=timeout)
    if r.returncode:raise RuntimeError(Path(str(args[0])).name+' failed (exit '+str(r.returncode)+')')
    return r.stdout
def value(args,timeout=45):return run(args,timeout=timeout).decode().strip()
def sql(q):
    return run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],q.encode(),90).decode().strip()
def write(p,data,mode=0o644):
    with p.open('xb') as f:f.write(data);f.flush();os.fsync(f.fileno())
    p.chmod(mode)
def bundle(path,digest):
    with Path(path).open('rb') as f:b=f.read(2000001)
    need(len(b)<=2000000 and re.fullmatch('[a-f0-9]{64}',digest) and hashlib.sha256(b).hexdigest()==digest,'Archive digest mismatch')
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        rows=z.infolist();dirs={str(d)+'/' for p in FILES for d in Path(p).parents if str(d)!='.'}
        fs=[x for x in rows if not x.is_dir()]
        need(len({x.filename for x in rows})==len(rows) and all(x.filename in dirs and x.file_size==0 for x in rows if x.is_dir()),'Unexpected archive directory')
        need(len(fs)==len(FILES) and {x.filename for x in fs}==FILES and all(x.file_size<250000 and stat.S_IFMT(x.external_attr>>16) in (0,stat.S_IFREG) for x in fs),'Unexpected archive contents')
        return {p:z.read(p) for p in FILES}
def patch_nginx(old):
    need(old.count(BLOCK)==1 and old.count('server_name teyza.co.za www.teyza.co.za;')==2 and ROUTE not in old,'Unexpected website routing')
    route='location = '+ROUTE+' { limit_except GET { deny all; } limit_req zone=teyza_approved_listings burst=20 nodelay; limit_req_status 429; proxy_connect_timeout 3s; proxy_read_timeout 8s; proxy_http_version 1.1; proxy_set_header Connection close; proxy_set_header Authorization ""; proxy_set_header Cookie ""; proxy_pass http://127.0.0.1:8794; access_log off; }'
    return old.replace(BLOCK,route+'\n    '+BLOCK,1)
def role_check(role,login):
    need(role in (LROLE,PROLE),'Unexpected service role')
    q=f"""SELECT (rolcanlogin={'true' if login else 'false'} AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit
      AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid)
      AND NOT EXISTS(SELECT 1 FROM information_schema.tables t WHERE t.table_schema IN ('teyza','teyza_registration') AND t.table_type='BASE TABLE'
      AND has_table_privilege(rolname,format('%I.%I',t.table_schema,t.table_name),'SELECT,INSERT,UPDATE,DELETE')))::text FROM pg_roles r WHERE rolname='{role}';"""
    need(sql(q)=='true','Unexpected role grants: '+role)
def missing_user(role):
    need(subprocess.run(['getent','passwd',role],capture_output=True).returncode==2 and subprocess.run(['getent','group',role],capture_output=True).returncode==2,'Existing OS identity needs inspection: '+role)
def peer(role):
    need(value(['runuser','-u',role,'--','psql','-X','-w','-qAt','-h','/var/run/postgresql','-U',role,'-d','teyza_staff','-c','SELECT current_user'])==role,'Peer login failed')
def unit(role,root,node,modules,entry,extra='',oneshot=False):
    return f"""[Unit]
Description=Teyza isolated {entry}
After=postgresql.service network-online.target
Wants=network-online.target
[Service]
Type={'oneshot' if oneshot else 'simple'}
User={role}
Group={role}
WorkingDirectory={root}
Environment=NODE_PATH={modules}
{extra}ExecStart={node} {root/entry}
TimeoutStartSec={'420' if oneshot else '45'}
{'Restart=on-failure' if not oneshot else ''}
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
CapabilityBoundingSet=
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0077
MemoryMax=256M
TasksMax=32
[Install]
WantedBy=multi-user.target
"""
def curl(url,public=False,post=False):
    args=['curl','--disable','--noproxy','*','-sS','--max-time','10','-w','\n%{http_code}']
    if public:args+=['--resolve','teyza.co.za:443:127.0.0.1']
    if post:args+=['-H','Content-Type: application/json','--data','{}']
    raw=value(args+[url],15);b,status=raw.rsplit('\n',1)
    try:return int(status),json.loads(b)
    except ValueError:return int(status),None
def check_locks(h):
    for route,method in LOCKS:need(h.headers('teyza.co.za',route,method)[0]==503,'Unexpected public registration route')
def wait_ready():
    for _ in range(20):
        try:
            code,x=curl('http://127.0.0.1:8794/health')
            if code==200 and x=={'schema':1,'approvedListingsReady':True}:return
        except (RuntimeError,OSError,ValueError):pass
        time.sleep(1)
    raise RuntimeError('Listing reader did not become healthy')
def valid_listing_response(x,kind):
    keys={'id','name','businessType','shopCategory','area','address','latitude','longitude','directoryPlaceId','teyzaVerified','sellingEnabled'}
    return isinstance(x,dict) and x.get('schema')==1 and x.get('provider')=='teyza_verified' and isinstance(x.get('entries'),list) and len(x['entries'])<=100 and all(isinstance(r,dict) and set(r)==keys and r['shopCategory']==kind and r['teyzaVerified'] is True and r['sellingEnabled'] is False for r in x['entries'])
def listing_path(cat):
    return ROUTE+'?lat=-29.85&lon=31.02&radius=3000&category='+cat
def reader_diagnostics():
    # Print only deliberately emitted fixed markers and SQLSTATE, never
    # provider responses, coordinates of actual listings or database details.
    p=subprocess.run(['journalctl','-u',LSERVICE,'--since','2 minutes ago','-n','50','--no-pager','-o','cat'],capture_output=True,text=True,timeout=8)
    for line in p.stdout.splitlines():
        if re.fullmatch(r'APPROVED_LISTINGS (?:query_failed sqlstate=[A-Z0-9]{5}|response_contract_failed)',line):
            print(line,flush=True)
def check_loopback():
    wait_ready()
    for cat in ('spaza','variety','wholesale'):
        code,x=curl('http://127.0.0.1:8794'+listing_path(cat))
        if code!=200 or not valid_listing_response(x,cat):
            reader_diagnostics()
            raise RuntimeError('LISTING LOOPBACK FAILED: category='+cat+' HTTP='+str(code)+'; valid contract='+str(valid_listing_response(x,cat)))
    print('APPROVED LISTING DATABASE / NODE LOOPBACK: VERIFIED',flush=True)
def wait_https():
    # nginx reload returns before the replacement workers necessarily accept
    # new connections. Wait a bounded period for the actual exact route.
    # Do not reinterpret malformed JSON, authorization failures or a missing
    # route as success; retry only transient gateway/unavailable statuses.
    for attempt in range(12):
        code,x=curl('https://teyza.co.za'+listing_path('spaza'),True)
        if code==200:
            need(valid_listing_response(x,'spaza'),'LISTING HTTPS INVALID RESPONSE CONTRACT: category=spaza HTTP=200')
            return
        if code not in (502,503,504) or attempt==11:
            reader_diagnostics()
            raise RuntimeError('LISTING HTTPS FAILED: category=spaza HTTP='+str(code)+'; loopback previously verified')
        time.sleep(1)
def check_listing():
    check_loopback()
    wait_https()
    for cat in ('variety','wholesale'):
        code,x=curl('https://teyza.co.za'+listing_path(cat),True)
        if code!=200 or not valid_listing_response(x,cat):
            reader_diagnostics()
            raise RuntimeError('LISTING HTTPS FAILED: category='+cat+' HTTP='+str(code)+'; valid contract='+str(valid_listing_response(x,cat)))
    need(curl('https://teyza.co.za'+ROUTE+'?lat=0&lon=0&radius=3000&category=spaza',True)[0]==400,'Invalid listing request not denied')
    need(curl('https://teyza.co.za'+ROUTE,True,True)[0] in (403,405),'Listing mutation not denied')
    print('APPROVED LISTING HTTPS ROUTE: VERIFIED',flush=True)
def absent(p):return not p.exists() and not p.is_symlink()
def safe_secret(p):
    need(p.is_file() and not p.is_symlink() and p.stat().st_uid==0 and stat.S_IMODE(p.stat().st_mode)==0o600,'Unprotected credential file')
def paystack_http_error(e):
    # Classify the response without printing the provider body, request
    # headers, merchant data, or exception text (which can contain secrets).
    message=''
    try:
        raw=e.read(8193)
        if len(raw)<=8192:
            x=json.loads(raw)
            if isinstance(x,dict) and isinstance(x.get('message'),str):message=x['message'].lower()
    except (OSError,ValueError):pass
    finally:e.close()
    if ('ip address' in message or 'ip whitelist' in message or 'ip allowlist' in message) and any(w in message for w in ('whitelist','allowlist','blocked','not allowed','not authorized','not authorised','unauthorized','forbidden')):
        reason='SOURCE_IP_REJECTED'
    elif e.code==401:reason='KEY_UNAUTHORIZED'
    elif e.code==403:reason='ACCESS_FORBIDDEN'
    elif e.code==429:reason='RATE_LIMITED'
    elif 300<=e.code<400:reason='REDIRECT_DENIED'
    elif e.code>=500:reason='PROVIDER_UNAVAILABLE'
    else:reason='REQUEST_REJECTED'
    return 'PAYSTACK HTTP='+str(e.code)+' '+reason
def verify_key(key):
    need(re.fullmatch(r'sk_live_[A-Za-z0-9]{20,128}',key),'PAYSTACK KEY_FORMAT_INVALID: use the existing live secret key')
    request=urllib.request.Request('https://api.paystack.co/transaction?perPage=1&page=1',headers={'Authorization':'Bearer '+key,'Accept':'application/json','User-Agent':'Teyza-VPS-Registration/1.0','Cache-Control':'no-cache'},method='GET')
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*args,**kwargs):return None
    opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
    try:
        with opener.open(request,timeout=20) as r:
            need(r.status==200,'PAYSTACK UNEXPECTED_HTTP_STATUS: '+str(r.status))
            b=r.read(512001)
            need(len(b)<=512000,'PAYSTACK RESPONSE_TOO_LARGE')
    except urllib.error.HTTPError as e:
        raise RuntimeError(paystack_http_error(e)) from None
    except urllib.error.URLError as e:
        reason=e.reason
        kind=('TLS_CERTIFICATE' if isinstance(reason,ssl.SSLError) else 'DNS_FAILURE' if isinstance(reason,socket.gaierror) else 'CONNECTION_TIMEOUT' if isinstance(reason,TimeoutError) else 'NETWORK_FAILURE')
        raise RuntimeError('PAYSTACK '+kind) from None
    except (TimeoutError,ssl.SSLError,OSError) as e:
        kind=('TLS_CERTIFICATE' if isinstance(e,ssl.SSLError) else 'CONNECTION_TIMEOUT' if isinstance(e,TimeoutError) else 'NETWORK_FAILURE')
        raise RuntimeError('PAYSTACK '+kind) from None
    try:x=json.loads(b)
    except (ValueError,UnicodeError):raise RuntimeError('PAYSTACK HTTP=200 NON_JSON_RESPONSE') from None
    need(isinstance(x,dict) and x.get('status') is True and isinstance(x.get('data'),list),'PAYSTACK HTTP=200 RESPONSE_CONTRACT_INVALID')
    need(all(isinstance(t,dict) and t.get('domain')=='live' for t in x['data']),'PAYSTACK HTTP=200 TRANSACTION_DOMAIN_NOT_LIVE')
    print('PAYSTACK LIVE TRANSACTION READ: VERIFIED (NO TRANSACTION DATA PRINTED)',flush=True)
def install_listing(src,h,node,modules):
    config=CONFIG.resolve(strict=True);before=h.baseline();check_locks(h)
    if not absent(LIST):
        need(value(['systemctl','is-active',LSERVICE])=='active','Existing listing installation needs review')
        role_check(LROLE,True);check_listing();print('APPROVED BUSINESS PUBLICATION API: ALREADY INSTALLED AND VERIFIED',flush=True);return
    need(absent(UNITS/LSERVICE) and absent(ZONE),'Existing listing configuration')
    need(value(['ss','-H','-ltn','sport = :8794'])=='','Listing port in use')
    missing_user(LROLE);role_check(LROLE,False)
    need(sql("SELECT (to_regprocedure('"+FUNCTION+"') IS NULL)::text;")=='true','Migration 022 already present; inspect prior deployment')
    old=config.read_bytes();new=patch_nginx(old.decode()).encode()
    migration=src[P+'022_approved_nearby.sql'].decode()
    sql("BEGIN; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';\n"+migration+"\nROLLBACK;")
    backup=Path(tempfile.mkdtemp(prefix='teyza-approved-listings-backup-',dir='/root'));backup.chmod(0o700);shutil.copy2(config,backup/'nginx.conf')
    created=user=role=installed=zone=changed=migrated=False
    try:
        sql("BEGIN; SET LOCAL lock_timeout='3s';\n"+migration+"\nCOMMIT;");migrated=True
        LIST.mkdir(mode=0o755);created=True
        for n in ('approved-listings-runtime.cjs','real-evidence-gateway.cjs'):write(LIST/n,src[P+n])
        run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',LROLE]);user=True
        sql('ALTER ROLE '+LROLE+' LOGIN;');role=True;role_check(LROLE,True);peer(LROLE)
        write(UNITS/LSERVICE,unit(LROLE,LIST,node,modules,'approved-listings-runtime.cjs','Environment=TEYZA_APPROVED_LISTINGS_ENABLED=true\n').encode());installed=True
        run(['systemd-analyze','verify',UNITS/LSERVICE]);run(['systemctl','daemon-reload']);run(['systemctl','start',LSERVICE])
        check_loopback()
        listeners=value(['ss','-H','-ltn','sport = :8794'])
        need(len(listeners.splitlines())==1 and re.search(r'\b127\.0\.0\.1:8794\b',listeners),'Listing listener not private')
        need(config.read_bytes()==old,'Website changed during deployment')
        write(ZONE,b'limit_req_zone $binary_remote_addr zone=teyza_approved_listings:10m rate=60r/m;\n');zone=True
        changed=True;h.atomic(config,new);run(['nginx','-t']);run(['systemctl','reload','nginx'])
        check_listing();check_locks(h);need(h.baseline()==before,'Existing Admin/directory protection changed')
        run(['systemctl','enable',LSERVICE])
        print('APPROVED BUSINESS PUBLICATION API: INSTALLED AND VERIFIED',flush=True)
        print('NGINX ROLLBACK BACKUP:',backup,flush=True)
    except Exception:
        errors=[]
        def undo(label,f):
            try:f()
            except Exception:errors.append(label)
        if changed:undo('nginx config',lambda:h.atomic(config,old))
        if zone:undo('rate zone',lambda:ZONE.unlink())
        if changed or zone:undo('nginx reload',lambda:(run(['nginx','-t']),run(['systemctl','reload','nginx'])))
        if installed:
            undo('listing service',lambda:run(['systemctl','disable','--now',LSERVICE]))
            undo('unit',lambda:(UNITS/LSERVICE).unlink())
            undo('daemon reload',lambda:run(['systemctl','daemon-reload']))
        if role:undo('reader role',lambda:sql('ALTER ROLE '+LROLE+' NOLOGIN;'))
        if user:undo('reader OS user',lambda:run(['userdel',LROLE]))
        if created:undo('service files',lambda:shutil.rmtree(LIST))
        if migrated:undo('022 migration',lambda:sql('DROP FUNCTION '+FUNCTION+';'))
        print('LISTING INSTALLATION STOPPED; '+('ROLLBACK NEEDS REVIEW: '+', '.join(errors) if errors else 'ROLLED BACK'),flush=True)
        raise
def install_payment(src,node,modules):
    if not absent(PAY):
        need(value(['systemctl','is-active',TIMER])=='active','Existing payment installation needs review')
        role_check(PROLE,True)
        print('REFUND WORKER TIMER: ALREADY ACTIVE; NO KEY REPLACEMENT',flush=True);return
    need(absent(UNITS/PSERVICE) and absent(UNITS/TIMER),'Existing payment units need review')
    missing_user(PROLE);role_check(PROLE,False)
    need(sql('SELECT count(*) FROM teyza_registration.public_card_verifications;')=='0','Existing payment ledger requires its original key and merchant account; no new key generated')
    print('PAYSTACK: enter the LIVE key for the existing Teyza merchant in the hidden VPS prompt, or leave blank to skip.',flush=True)
    key=getpass.getpass('Paystack live secret key (not echoed): ').strip()
    if not key:
        print('PAYSTACK LIVE REFUND WORKER: NOT INSTALLED (KEY NOT PROVIDED)',flush=True);return
    verify_key(key)
    user=role=created=False;units=[]
    try:
        PAY.mkdir(mode=0o755);created=True
        private=PAY/'private';private.mkdir(mode=0o700)
        write(private/'paystack-secret',(key+'\n').encode(),0o600)
        write(private/'authorization-key.v1',secrets.token_bytes(32),0o600)
        for n in ('paystack-secret','authorization-key.v1'):safe_secret(private/n)
        write(private/'runtime.env',b'TEYZA_PAYMENT_RECONCILE_ENABLED=true\nTEYZA_PAYSTACK_ENVIRONMENT=live\nTEYZA_PAYSTACK_LIVE_ACCEPTED=true\nTEYZA_PAYMENT_KEY_VERSION=1\n',0o600)
        for n in ('paystack-vps-verification.cjs','paystack-reconciliation-worker.cjs'):write(PAY/n,src[P+n])
        run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',PROLE]);user=True
        sql('ALTER ROLE '+PROLE+' LOGIN;');role=True;role_check(PROLE,True);peer(PROLE)
        extra=f'EnvironmentFile={private}/runtime.env\nLoadCredential=authorization-key:{private}/authorization-key.v1\nLoadCredential=paystack-secret:{private}/paystack-secret\n'
        write(UNITS/PSERVICE,unit(PROLE,PAY,node,modules,'paystack-reconciliation-worker.cjs',extra,True).encode());units.append(PSERVICE)
        write(UNITS/TIMER,('[Unit]\nDescription=Teyza verification refunds\n[Timer]\nOnBootSec=1min\nOnUnitInactiveSec=1min\nAccuracySec=10s\nUnit='+PSERVICE+'\n[Install]\nWantedBy=timers.target\n').encode());units.append(TIMER)
        run(['systemd-analyze','verify',UNITS/PSERVICE,UNITS/TIMER]);run(['systemctl','daemon-reload'])
        # No ledger entries exist and checkout remains closed. The initial
        # invocation can verify the role and runtime without sending a refund.
        run(['systemctl','start',PSERVICE],timeout=60)
        need(value(['systemctl','show',PSERVICE,'-p','Result','--value'])=='success','Initial refund worker failed')
        run(['systemctl','enable','--now',TIMER]);need(value(['systemctl','is-active',TIMER])=='active','Refund timer failed')
        print('PAYSTACK LIVE CREDENTIAL: READ-ONLY CHECK PASSED',flush=True)
        print('PAYSTACK VERIFICATION REFUND WORKER: INSTALLED AND TIMER ACTIVE',flush=True)
    except Exception:
        errors=[]
        def undo(label,f):
            try:f()
            except Exception:errors.append(label)
        for n in reversed(units):
            undo(n+' stop',lambda n=n:run(['systemctl','stop',n]))
            if n==TIMER:undo('timer disable',lambda:run(['systemctl','disable',TIMER]))
            undo(n+' remove',lambda n=n:(UNITS/n).unlink())
        if units:undo('daemon reload',lambda:run(['systemctl','daemon-reload']))
        if role:undo('payment role',lambda:sql('ALTER ROLE '+PROLE+' NOLOGIN;'))
        if user:undo('payment OS user',lambda:run(['userdel',PROLE]))
        if created:undo('payment files',lambda:shutil.rmtree(PAY))
        print('PAYMENT INSTALLATION STOPPED; '+('ROLLBACK NEEDS REVIEW: '+', '.join(errors) if errors else 'ROLLED BACK'),flush=True)
        raise
def history_inventory():
    # Existing historical dashboard has no stable owner identifiers.
    # Counts alone never establish completeness or a no-conflict decision.
    raw=sql("""SELECT json_build_object('historicalDashboardRows',(SELECT count(*) FROM teyza.app_business_registrations),'dashboardFeedConnected',(SELECT connected FROM teyza.app_registration_feed WHERE singleton=true),'canonicalIdentityLinks',(SELECT count(*) FROM teyza.identity_links),'newVpsApplications',(SELECT count(*) FROM teyza_registration.applications));""")
    x=json.loads(raw);print('HISTORICAL RECONCILIATION INVENTORY (COUNTS ONLY): '+json.dumps(x),flush=True)
    print('HISTORY COMPLETENESS: NOT ESTABLISHED BY DASHBOARD COUNTS',flush=True)
def main():
    p=argparse.ArgumentParser();p.add_argument('archive');p.add_argument('--sha256',required=True);p.add_argument('--apply',action='store_true');a=p.parse_args()
    need(os.geteuid()==0,'Sudo required');src=bundle(a.archive,a.sha256)
    with tempfile.TemporaryDirectory(prefix='teyza-publication-payment-') as tmp:
        root=Path(tmp);f=root/'csp.py';f.write_bytes(src[P+'fix-pilot-csp.py'])
        s=importlib.util.spec_from_file_location('csp',f);h=importlib.util.module_from_spec(s);s.loader.exec_module(h)
        for service in ('nginx.service','teyza-staff.service','teyza-public-contact.service','teyza-public-evidence.service','teyza-public-review.service'):
            need(value(['systemctl','is-active',service])=='active','Required installed service inactive: '+service)
        pid=value(['systemctl','show','teyza-staff.service','-p','MainPID','--value'])
        need(pid.isdigit() and int(pid)>1,'No staff runtime')
        node=Path('/proc/'+pid+'/exe').resolve(strict=True);modules=STAFF/'node_modules'
        need(node.name in ('node','nodejs') and re.fullmatch(r'v(22|23|24|25|26)\.\d+\.\d+',value([node,'--version'])) and (modules/'pg/package.json').is_file() and all(re.fullmatch(r'/[A-Za-z0-9_./-]+',str(x)) for x in (node,modules)),'Existing Node runtime not verified')
        for n in FILES:
            if n.endswith('.cjs'):
                x=root/Path(n).name;x.write_bytes(src[n]);run([node,'--check',x])
        check_locks(h);h.baseline()
        if not a.apply:history_inventory();print('NO CHANGES; USE APPLY FOR ACTUAL INSTALLATION');return
        install_listing(src,h,node,modules)
        payment_failed=False
        try:install_payment(src,node,modules)
        except (RuntimeError,ValueError,OSError,EOFError,subprocess.SubprocessError) as e:
            payment_failed=True
            print('PAYSTACK INSTALLATION NOT COMPLETED: '+(str(e) if type(e) is RuntimeError else type(e).__name__),flush=True)
        history_inventory()
        check_locks(h)
        print('NEW CHECKOUT / R99 RENEWALS / FINAL PUBLIC REGISTRATION: CLOSED',flush=True)
        print('NO GOOGLE CLOUD BILLING CHANGES',flush=True)
        if payment_failed:raise RuntimeError('PAYMENT INSTALLATION INCOMPLETE; EXISTING LISTING SERVICE RETAINED')
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError,zipfile.BadZipFile) as e:raise SystemExit(str(e) if type(e) is RuntimeError else type(e).__name__)
