#!/usr/bin/env python3
"""Install only the native R99 payment routes; preserve existing checkout and webhook.
No owner release, account, email, payment, subscription or provider-plan change."""
import argparse, hashlib, json, os, re, shutil, stat, subprocess, sys, tempfile, time
from pathlib import Path

REF='f69435821a4bf54bee45a9082c7332168668eb6f'
BASE='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+REF+'/services/teyza-vps-registration/'
ROOT=Path('/opt/teyza-commerce/current')
REAL=Path('/opt/teyza-commerce/35e8a5a0ab40263da010e6b50c4ca36b41fd1d72')
ENTRY=Path('/opt/teyza-commerce-live/payment-live-entry.cjs')
NATIVE_ENTRY=ENTRY.with_name('payment-live-entry-native-125.cjs')
OVERLAY=Path('/opt/teyza-shopper-card-runtime')
OVERLAY_ENTRY=OVERLAY/'payment-live-entry.cjs'
OVERLAY_RUNTIME=OVERLAY/'payment-runtime.cjs'
OVERLAY_ENTRY_HASH='88913aeabd34e999c0ee6563fa937608994e6d2a'
OVERLAY_RUNTIME_HASH='8d328f3fd1a48b39a084597df1e8112197d993b7'
PAY='teyza-commerce-payment.service'
MAIL='teyza-owner-billing-125.service'
SOCKET='teyza-owner-billing-125.socket'
SOCK='/run/teyza-owner-billing-125/mail.sock'
UNIT=Path('/etc/systemd/system')
DROP=UNIT/(PAY+'.d')/'zz-native-commerce-125.conf'
MAILROOT=Path('/opt/teyza-owner-billing-125')
SOURCEHASH={
 'commerce/payment-runtime.cjs':'aa6f1b19cde4983abe9b21f35047de1a2c79480a',
 'commerce/selling-checkout.cjs':'1012259235729abe9f14d04e3330225ee333948d',
}
FILES={
 'commerce/payment-runtime.cjs':'d9f1da5837a6bf5575fbc8b3003b7d03a356a0ae',
 'commerce/selling-checkout.cjs':'c0015cb5ee08129634f3e520a5ba106090f48e56',
 'agent-assist/native-commerce-route.cjs':'6dbb7c527b733de5a50b08738242227e366dae8c',
 'agent-assist/native-billing-mail.cjs':'4b75c19ba411b993e400634c00178a05e189a47a',
 'agent-assist/native-billing-mail-main.cjs':'be15ec7ab71c4f9d37f6e5dc066c6046e9cd853e',
 'agent-assist/native-commerce-route.test.cjs':'bedd81ba81a3f29aa973718046769d3a100e9c73',
 'agent-assist/native-billing-mail.test.cjs':'4657a65ca120d5f8f0b9026ba31c4885e3b84b65',
 'agent-assist/native-commerce-route-grants.sql':'7539c93309673732496c4823a6e01c4c75af13c3',
}
SQL='agent-assist/native-commerce-route-grants.sql'
DEST={
 'commerce/payment-runtime.cjs':ROOT/'commerce/payment-runtime-native-125.cjs',
 'commerce/selling-checkout.cjs':ROOT/'commerce/selling-checkout-native-125.cjs',
 'agent-assist/native-commerce-route.cjs':ROOT/'agent-assist/native-commerce-route.cjs',
 'agent-assist/native-billing-mail.cjs':ROOT/'agent-assist/native-billing-mail.cjs',
}
def need(x,m):
    if not x:raise RuntimeError(m)
def run(args,data=None,timeout=75):
    p=subprocess.run([str(a) for a in args],input=data,capture_output=True,timeout=timeout)
    need(p.returncode==0,str(args[0])+' failed ('+str(p.returncode)+')')
    return p.stdout
def prop(unit,key):return run(['systemctl','show','--no-pager',unit,'-p',key,'--value']).decode().strip()
def objhash(data):return hashlib.sha1(('blob '+str(len(data))+'\0').encode()+data).hexdigest()
def safe_file(p):
    s=p.lstat();need(stat.S_ISREG(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'Unexpected live file ownership')
def safe_dir(p):
    s=p.lstat();need(stat.S_ISDIR(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'Unexpected live directory ownership')
def sql(data):
    p=subprocess.run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1','-f','-'],input=data,capture_output=True,timeout=90)
    if p.returncode:
        # Print SQLSTATE-style summary without SQL statements, provider data or customer details.
        err=p.stderr.decode(errors='replace')
        match=re.search(r'ERROR:\s*([^\n]+)',err)
        msg=match.group(1) if match else 'SQL preflight failed'
        if not re.fullmatch(r'[A-Za-z0-9_ .():-]{1,180}',msg):msg='SQL preflight failed'
        raise RuntimeError(msg)
    return p.stdout.decode().strip()
def installed():
    return sql(b"SELECT to_regprocedure('teyza_registration.native_billing_status_route(text)') IS NOT NULL;")=='t'
def exact(s,old,new):
    need(s.count(old)==1,'Live entry anchor differs: '+old[:45]);return s.replace(old,new)
def insert_arg(s,rx):
    s,n=re.subn(rx,lambda m:m.group(1)+'nativeCommerce,'+m.group(2),s)
    need(n==1,'Live entry native handler argument anchor differs');return s
def patched(raw):
    s=raw.decode()
    s=exact(s,"ROOT+'/commerce/payment-runtime.cjs'","ROOT+'/commerce/payment-runtime-native-125.cjs'")
    s=exact(s,"ROOT+'/commerce/selling-checkout.cjs'","ROOT+'/commerce/selling-checkout-native-125.cjs'")
    # Preserve the exact deployed entry and its legacy integrations.
    s=insert_arg(s,r'(function createLiveHandler\(\{)([^\n]*\}\)\{)')
    s=insert_arg(s,r'(const handler=createPaymentRuntime\(\{)([^\n]+)')
    s=insert_arg(s,r'(const server=createServer\(createLiveHandler\(\{)([^\n]+)')
    old='const growth=createGrowthCheckout(options),selling=createSellingCheckout({...options,planCode,listingPlanCode});'
    new="""const growth=createGrowthCheckout(options),selling=createSellingCheckout({...options,planCode,listingPlanCode,nativeEnabled:true});
  const {createNativeCommerceRoute}=require(ROOT+'/agent-assist/native-commerce-route.cjs');
  const {createBillingMailClient,checkBillingMail}=require(ROOT+'/agent-assist/native-billing-mail.cjs');
  const nativeGate=(await db.query("SELECT teyza_registration.native_billing_status_route(repeat('0',64)) AS denied,has_function_privilege(current_user,'teyza_registration.native_selling_claim(text,uuid,text,text,text,boolean,boolean)','EXECUTE') AS claim")).rows[0];
  if(nativeGate?.denied?.status!==401||nativeGate.claim!==true){console.error('Native payment startup: database boundary rejected');throw Error('Native billing role unavailable');}
  console.log('Native payment startup: database boundary passed');
  if(await checkBillingMail()!==true){console.error('Native payment startup: private socket rejected');throw Error('Native billing relay unavailable');}
  console.log('Native payment startup: private socket passed');
  const nativeCommerce=createNativeCommerceRoute({db,selling,sendBillingProof:createBillingMailClient(),ready:()=>true});
  console.log('Native payment startup: route adapter passed');"""
    s=exact(s,old,new)
    # Existing admission flags concern social accounts only; native data comes from its scoped DB routes.
    old="req.method==='POST'&&req.url===ROUTE&&result.status===200&&uuid(result.body?.registrationId)"
    if old in s:s=exact(s,old,"req.method==='POST'&&req.url===ROUTE&&result.status===200&&!/^Bearer vps1\\./.test(req.headers?.authorization||'')&&uuid(result.body?.registrationId)")
    need('selling:{...selling' in s,'Existing selling wrapper differs')
    s=exact(s,"async function main(){","async function main(){\n console.log('Native payment startup: dedicated entry loaded');")
    # Emit only fixed stage labels, never exceptions, credentials or provider responses.
    s=exact(s,'await selling.checkPlan();', "console.log('Native payment startup: checking existing selling plan');await selling.checkPlan();console.log('Native payment startup: existing selling plan passed');")
    return s.encode()
def patched_runtime(raw,candidate):
    # Only the native authorization branch is ported from the tested candidate.
    # Do not turn on new shopper/bank routes as a side effect.
    old=raw.decode();new=candidate.decode()
    begin="   if(/^Bearer vps1"
    end="   const v=await verify(h.authorization.slice(7));"
    need(new.count(begin)==1 and new.count(end)==1,'Native route source boundary differs')
    branch=begin+new.split(begin,1)[1].split(end,1)[0]
    # Preserve the actual shopper-card and bank adapters and their readiness probe.
    old=exact(old,'function createPaymentRuntime({db,verify,growth,selling,shopperCards=null,sellerBank=null,secret,','function createPaymentRuntime({db,verify,growth,selling,shopperCards=null,sellerBank=null,nativeCommerce=null,secret,')
    old=exact(old,'customerCardPaymentsReady:await cardReady(),termsVersion:TERMS',"customerCardPaymentsReady:await cardReady(),nativeCommerceReady:ready&&environment==='live'&&typeof nativeCommerce==='function',termsVersion:TERMS")
    return exact(old,end,branch+end).encode()
def health():
    return json.loads(run(['curl','--disable','--noproxy','*','-fsS','--max-time','6','http://127.0.0.1:18792/api/commerce/v1/payment/health']))
def stable(before,after):
    keys=['ok','schema','provider','checkoutReady','customerCardPaymentsReady','sellingCheckoutReady','advertisingCheckoutReady','sellingMonthlyCents','advertisingSevenDaysCents','termsVersion']
    return all(before.get(k)==after.get(k) for k in keys) and after.get('nativeCommerceReady') is True
def billing_health(pid=None):
    prefix=['nsenter','--target',str(pid),'--mount','--'] if pid is not None else []
    return json.loads(run(prefix+['runuser','-u','teyza_commerce_payment','--','curl','--disable','--noproxy','*','--unix-socket',SOCK,'-fsS','--max-time','8','http://localhost/health'])).get('ready') is True
def wait_for(fn,label):
    last='false result'
    for _ in range(30):
        try:
            if fn():
                print('PASS: '+label,flush=True);return
            last='unexpected result'
        except RuntimeError as e:
            last=str(e)
        except Exception as e:
            last=type(e).__name__
        time.sleep(2)
    raise RuntimeError(label+' readiness failed: '+last)
def payment_ready(before):
    after=health()
    keys=['ok','schema','provider','checkoutReady','customerCardPaymentsReady','sellingCheckoutReady','advertisingCheckoutReady','sellingMonthlyCents','advertisingSevenDaysCents','termsVersion']
    changed=[k for k in keys if before.get(k)!=after.get(k)]
    need(not changed,'Existing health fields changed: '+','.join(changed))
    need(after.get('nativeCommerceReady') is True,'Native health indicator absent')
    need(denied(),'Synthetic native session did not return HTTP 401')
    return True
def role_probe():
    # A nonexistent session only. Test the actual payment role, without
    # granting additional schema access or sending mail/payment requests.
    result=run(['runuser','-u','teyza_commerce_payment','--','psql','-X','-w','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1','-c',"SELECT (teyza_registration.native_billing_status_route(repeat('0',64))->>'status')='401' AND has_function_privilege(current_user,'teyza_registration.native_selling_claim(text,uuid,text,text,text,boolean,boolean)','EXECUTE');"])
    need(result.strip()==b't','Native payment role boundary differs')
def startup_labels(since):
    p=subprocess.run(['journalctl','--no-pager','-u',PAY,'-u',MAIL,'--since',since,'-o','cat'],capture_output=True,timeout=15)
    allowed=('Native payment startup: dedicated entry loaded','Native payment startup: database boundary rejected','Native payment startup: database boundary passed','Native payment startup: private socket rejected','Native payment startup: private socket passed','Native payment startup: route adapter passed','Native payment startup: checking existing selling plan','Native payment startup: existing selling plan passed','Live commerce payment startup rejected.','Dedicated native billing email relay ready; no email sent at startup.','Live Paystack receiver ready; new purchases require root admission.')
    for line in p.stdout.decode(errors='replace').splitlines():
        if line in allowed:print(line,flush=True)
def denied():
    # A synthetic, nonexistent bearer; no OTP, no customer, no provider call.
    b='vps1.'+'0'*43
    r=run(['curl','--disable','--noproxy','*','--max-time','10','-sS','-o','/dev/null','-w','%{http_code}','-X','POST','-H','Content-Type: application/json','-H','Authorization: Bearer '+b,'--data','{"action":"native_business_status","data":{}}','http://127.0.0.1:18792/api/commerce/v1/payment'])
    return r==b'401'
def payment_process(expected,source=None):
    pid=prop(PAY,'MainPID')
    need(pid.isdigit() and int(pid)>1,'Payment process unavailable')
    proc=Path('/proc',pid)
    cmd=proc.joinpath('cmdline').read_bytes().rstrip(b'\0').split(b'\0')
    need(len(cmd)==2 and cmd[1]==str(expected).encode(),'Unexpected payment command line')
    node=cmd[0].decode()
    need(re.fullmatch(r'/[A-Za-z0-9_./-]+/node(?:js)?',node) is not None,'Unexpected payment executable')
    need(Path(node).resolve()==proc.joinpath('exe').resolve(),'Payment executable binding differs')
    # Match the actual listener, not merely a process with the expected name.
    listener=run(['ss','-H','-ltnp','sport = :18792']).decode()
    need(len(listener.splitlines())==1 and re.search(r'\bpid='+pid+r'[,)]',listener) is not None,'Payment listener is not owned by the service main process')
    if source is not None:
        need(proc.joinpath('root',str(expected).lstrip('/')).read_bytes()==source,'Payment mount namespace source mismatch')
    return pid,node
def exact_exec(node,entry):
    old=prop(PAY,'ExecStart')
    # Do not discard custom arguments, prefixes or multiple ExecStart entries.
    # The exact known single node invocation is the only supported transition.
    need(old.count('argv[]=')==1 and ('path='+node+' ; argv[]='+node+' '+str(entry)+' ;') in old,'Effective ExecStart differs from the supported direct Node invocation')
def native_unit(node):
    exact_exec(node,ENTRY)
    return ("[Unit]\nRequires="+SOCKET+"\nAfter="+SOCKET+"\n[Service]\nExecStart=\nExecStart="+node+' '+str(NATIVE_ENTRY)+"\n").encode()
def namespace_ready(original_pid,source,variants):
    pid,_=payment_process(NATIVE_ENTRY,source)
    need(pid!=original_pid,'Payment PID did not change')
    for dest,data in variants.items():
        need(Path('/proc',pid,'root',str(dest).lstrip('/')).read_bytes()==data,'Payment variant namespace source mismatch: '+dest.name)
    return True
def mail_units():
    need(prop('teyza-agent-mail-125.service','ActiveState')=='active','Existing Zoho relay inactive')
    source=UNIT/'teyza-agent-mail-125.service';safe_file(source)
    s=source.read_text()
    rows={}
    patterns={'LoadCredential':r'agent-zoho\.json:/etc/teyza-agent-assist/zoho-agent-125\.json',
              'Environment=TEYZA_ZOHO_CRED_NAME':r'agent-zoho\.json',
              'Environment=TEYZA_ZOHO_PROVIDER':r'/opt/teyza-staff-v6-communications-[a-f0-9]+/live-mail\.cjs',
              'Environment=TEYZA_PG_MODULE_ROOT':r'/opt/teyza-staff-[A-Za-z0-9-]+',
              'ExecStart':r'/[A-Za-z0-9_./-]+/node(?:js)? /opt/teyza-agent-mail-125/native-agent-mail-main\.cjs'}
    for k,rx in patterns.items():
        vals=re.findall('^'+re.escape(k)+'=(.*)$',s,re.M)
        need(len(vals)==1 and re.fullmatch(rx,vals[0]),'Existing private mail unit differs: '+k)
        rows[k]=vals[0]
    cred=Path('/etc/teyza-agent-assist/zoho-agent-125.json');safe_file(cred)
    need(stat.S_IMODE(cred.stat().st_mode)==0o600,'Zoho credential is not root-only')
    node=rows.pop('ExecStart').split()[0]
    settings='\n'.join(k+'='+v for k,v in rows.items())
    service=f"""[Unit]
Description=Teyza private native selling billing verification
After=network-online.target postgresql.service {SOCKET}
Requires={SOCKET}
[Service]
Type=simple
User=teyza_agent_mail_native
Group=teyza_agent_mail_native
WorkingDirectory={MAILROOT}
UMask=0077
{settings}
ExecStart={node} {MAILROOT}/native-billing-mail-main.cjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
MemoryMax=128M
TasksMax=32
"""
    socket=f"""[Unit]
Description=Teyza private billing verification socket
[Socket]
ListenStream={SOCK}
SocketUser=teyza_agent_mail_native
SocketGroup=teyza_commerce_payment
SocketMode=0660
DirectoryMode=0711
Accept=no
RemoveOnStop=yes
[Install]
WantedBy=sockets.target
"""
    return service.encode(),socket.encode()
def write_new(p,data):
    need(not p.exists() and not p.is_symlink(),'Unexpected existing target')
    with p.open('xb') as f:f.write(data)
    p.chmod(0o644)
def replace(p,data):
    st=p.stat();fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.native-125-')
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.chown(tmp,st.st_uid,st.st_gid);os.chmod(tmp,stat.S_IMODE(st.st_mode));os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def main():
    a=argparse.ArgumentParser();a.add_argument('mode',choices=['preflight','install','verify']);args=a.parse_args()
    need(os.geteuid()==0,'Root required')
    if args.mode=='verify':
        need(installed() and billing_health() and health().get('nativeCommerceReady') is True and denied(),'Native payment route is not ready')
        safe_file(NATIVE_ENTRY);payment_process(NATIVE_ENTRY,NATIVE_ENTRY.read_bytes())
        print('NATIVE_R99_PAYMENT_RUNTIME_READY; NO PAYMENT_OR_EMAIL_SENT; OWNER_REGISTRATION_UNCHANGED');return
    need(ROOT.resolve()==REAL and prop(PAY,'WorkingDirectory')==str(ROOT) and prop(PAY,'User')==prop(PAY,'Group')=='teyza_commerce_payment' and prop(PAY,'ActiveState')=='active','Existing payment service differs')
    for p in (REAL,REAL/'commerce',ENTRY.parent):safe_dir(p)
    for name,h in SOURCEHASH.items():
        p=ROOT/name;safe_file(p);need(objhash(p.read_bytes())==h,'Existing payment source differs: '+name)
    safe_file(ENTRY);original=ENTRY.read_bytes()
    need(objhash(original)=='69f538bed57c74ceb61a500423169ca64345e3ae','Existing live payment entry differs')
    safe_dir(OVERLAY);safe_file(OVERLAY_ENTRY);safe_file(OVERLAY_RUNTIME)
    overlay_entry=OVERLAY_ENTRY.read_bytes();overlay_runtime=OVERLAY_RUNTIME.read_bytes()
    need(objhash(overlay_entry)==OVERLAY_ENTRY_HASH and objhash(overlay_runtime)==OVERLAY_RUNTIME_HASH,'Pinned live shopper-card overlay differs')
    binds=prop(PAY,'BindReadOnlyPaths').split()
    expected={str(OVERLAY_RUNTIME)+':'+str(REAL/'commerce/payment-runtime.cjs')+':rbind',str(OVERLAY_ENTRY)+':'+str(ENTRY)+':rbind'}
    need(set(binds)==expected and len(binds)==2 and not prop(PAY,'BindPaths'),'Existing shopper-card bind mounts differ')
    pid,node=payment_process(ENTRY,overlay_entry)
    need(Path('/proc',pid,'root',str(ROOT/'commerce/payment-runtime.cjs').lstrip('/')).read_bytes()==overlay_runtime,'Live shopper-card runtime namespace mismatch')
    need(Path('/proc',pid,'root',str(ROOT/'commerce/selling-checkout.cjs').lstrip('/')).read_bytes()==(ROOT/'commerce/selling-checkout.cjs').read_bytes(),'Live selling source namespace mismatch')
    drop=native_unit(node)
    for p in [*DEST.values(),MAILROOT,UNIT/MAIL,UNIT/SOCKET,DROP,NATIVE_ENTRY]:
        need(not p.exists() and not p.is_symlink(),'Existing or partial native deployment; inspect before reinstall')
    before=health();need(before.get('ok') is True and before.get('provider')=='paystack' and before.get('sellingMonthlyCents')==9900,'Current Paystack readiness differs')
    new=patched(overlay_entry);service,socket=mail_units()
    with tempfile.TemporaryDirectory(prefix='teyza-commerce-125-') as d:
        stage=Path(d)
        for name,h in FILES.items():
            f=stage/name;f.parent.mkdir(exist_ok=True)
            run(['curl','--disable','-fsSL','--max-time','60',BASE+name,'-o',f])
            need(objhash(f.read_bytes())==h,'Pinned file mismatch: '+name)
        (stage/'entry.cjs').write_bytes(new)
        (stage/'commerce/payment-runtime-native-125.cjs').write_bytes(patched_runtime(overlay_runtime,(stage/'commerce/payment-runtime.cjs').read_bytes()))
        for p in stage.rglob('*.cjs'):run(['node','--check',p])
        run(['node','--test',stage/'agent-assist/native-commerce-route.test.cjs',stage/'agent-assist/native-billing-mail.test.cjs'])
        migration=(stage/SQL).read_bytes()
        if installed():role_probe()
        if not installed():
            need(migration.count(b'\nCOMMIT;')==1,'Unexpected migration transaction')
            sql(migration.replace(b'\nCOMMIT;',b'\nROLLBACK;'))
        print('PASS: pinned source, exact live entry patch, private billing unit, route fixtures and SQL boundary',flush=True)
        if args.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        backup=Path(tempfile.mkdtemp(prefix='teyza-commerce-runtime-125-',dir='/root'))
        (backup/'payment-live-entry.cjs').write_bytes(original)
        (backup/'live-shopper-card-entry.cjs').write_bytes(overlay_entry)
        (backup/'live-shopper-card-runtime.cjs').write_bytes(overlay_runtime)
        (backup/'previous-health.json').write_text(json.dumps(before))
        print('Private rollback backup:',backup,flush=True)
        if not installed():
            schema=run(['runuser','-u','postgres','--','pg_dump','-d','teyza_staff','--schema-only','-n','teyza_registration','-n','teyza_agent_assist'],timeout=120)
            need(len(schema)>100,'Schema backup empty')
            (backup/'schema.sql').write_bytes(schema)
            sql(migration)
            print('NATIVE_PAYMENT_PERMISSIONS_INSTALLED',flush=True)
        role_probe()
        created=[];entry_changed=False;mail_started=False;made_dirs=[];variants={}
        since=time.strftime('%Y-%m-%d %H:%M:%S')
        try:
            for name,dest in DEST.items():
                if not dest.parent.exists():dest.parent.mkdir(mode=0o755);dest.parent.chmod(0o755);made_dirs.append(dest.parent)
                else:safe_dir(dest.parent)
                src=stage/('commerce/payment-runtime-native-125.cjs' if name=='commerce/payment-runtime.cjs' else name)
                variants[dest]=src.read_bytes();write_new(dest,variants[dest]);created.append(dest)
            MAILROOT.mkdir(mode=0o755);MAILROOT.chmod(0o755);made_dirs.append(MAILROOT)
            for name in ('native-billing-mail.cjs','native-billing-mail-main.cjs'):
                p=MAILROOT/name;write_new(p,(stage/'agent-assist'/name).read_bytes());created.append(p)
            for p,data in ((UNIT/MAIL,service),(UNIT/SOCKET,socket)):
                write_new(p,data);created.append(p)
            run(['systemctl','daemon-reload'])
            mail_started=True
            run(['systemctl','enable','--now',SOCKET]);run(['systemctl','start',MAIL])
            wait_for(billing_health,'host billing socket')
            wait_for(lambda:billing_health(pid),'billing socket in existing payment mount namespace')
            # Use a distinct entry pathname, not an atomic replacement of the
            # legacy entry potentially retained by a service mount namespace.
            write_new(NATIVE_ENTRY,new);created.append(NATIVE_ENTRY)
            if not DROP.parent.exists():
                DROP.parent.mkdir(mode=0o755);DROP.parent.chmod(0o755);made_dirs.append(DROP.parent)
            else:safe_dir(DROP.parent)
            write_new(DROP,drop);created.append(DROP);entry_changed=True
            run(['systemctl','daemon-reload'])
            exact_exec(node,NATIVE_ENTRY)
            run(['systemctl','restart',PAY])
            wait_for(lambda:namespace_ready(pid,new,variants),'new main PID, listener and exact in-namespace runtime sources')
            wait_for(lambda:payment_ready(before),'native payment HTTP, legacy health and session denial')
            print('NATIVE_R99_PAYMENT_RUNTIME_READY; NO_PAYMENT_OR_EMAIL_SENT; OWNER_REGISTRATION_UNCHANGED')
        except Exception:
            try:startup_labels(since)
            except Exception:pass
            if entry_changed:
                DROP.unlink(missing_ok=True)
                run(['systemctl','daemon-reload'])
                exact_exec(node,ENTRY)
                run(['systemctl','restart',PAY])
                wait_for(lambda:bool(payment_process(ENTRY,overlay_entry)) and all(health().get(k)==v for k,v in before.items()),'restored legacy payment listener and health')
            if mail_started:subprocess.run(['systemctl','disable','--now',MAIL,SOCKET],capture_output=True)
            for p in reversed(created):p.unlink(missing_ok=True)
            for p in reversed(made_dirs):
                try:p.rmdir()
                except OSError:pass
            run(['systemctl','daemon-reload'])
            print('PREVIOUS_PAYMENT_RUNTIME_RESTORED; DATABASE_FOUNDATION_RETAINED',flush=True)
            raise
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr)
        sys.exit(1)
