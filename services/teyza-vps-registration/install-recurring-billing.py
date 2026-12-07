#!/usr/bin/env python3
"""Install the validated billing schema and worker on the existing VPS.
No credentials are copied, payment dispatched, public route opened, or
existing subscription changed. Existing refund timer is left active.
"""
import argparse,hashlib,importlib.util,io,json,os,re,stat,tempfile,zipfile,subprocess
from pathlib import Path
P='services/teyza-vps-registration/'
FILES=set(["services/teyza-vps-registration/023_listing_billing.sql","services/teyza-vps-registration/listing-billing-worker.cjs","services/teyza-vps-registration/listing-billing-runtime.cjs","services/teyza-vps-registration/install-publication-and-refunds.py","services/teyza-vps-registration/fix-pilot-csp.py"])
PAY=Path('/opt/teyza-registration-payment')
ENV=PAY/'private/runtime.env'
ENV_EXPECTED=b'TEYZA_PAYMENT_RECONCILE_ENABLED=true\nTEYZA_PAYSTACK_ENVIRONMENT=live\nTEYZA_PAYSTACK_LIVE_ACCEPTED=true\nTEYZA_PAYMENT_KEY_VERSION=1\n'
RENEW=Path('/opt/teyza-listing-billing')
SERVICE='teyza-listing-billing.service'
TIMER='teyza-listing-billing.timer'
FLAGS='TEYZA_LISTING_BILLING_ENABLED=false\nTEYZA_LISTING_BILLING_LIVE_ACCEPTED=false\nTEYZA_PAYMENT_KEY_VERSION=1\n'
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def bundle(p,digest):
    with Path(p).open('rb') as f:b=f.read(2000001)
    need(len(b)<=2000000 and hashlib.sha256(b).hexdigest()==digest,'Release archive checksum mismatch')
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        rows=z.infolist();files=[x for x in rows if not x.is_dir()]
        dirs={str(d)+'/' for p in FILES for d in Path(p).parents if str(d)!='.'}
        need(len({x.filename for x in rows})==len(rows) and all(x.filename in dirs and x.file_size==0 for x in rows if x.is_dir()),'Unexpected archive paths')
        need(len(files)==len(FILES) and {x.filename for x in files}==FILES and all(x.file_size<250000 and stat.S_IFMT(x.external_attr>>16) in (0,stat.S_IFREG) for x in files),'Unexpected archive files')
        return {p:z.read(p) for p in FILES}
def helper(root,name,src):
    f=root/name;f.write_bytes(src);s=importlib.util.spec_from_file_location(name,f);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def root_file(p):
    s=p.lstat();need(stat.S_ISREG(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'Unexpected deployed file ownership or mode')
def check_schema(d):
    q="""SELECT (
 to_regclass('teyza_registration.public_listing_billing') IS NOT NULL AND
 to_regclass('teyza_registration.public_listing_charges') IS NOT NULL AND
 to_regprocedure('teyza_registration.public_listing_billing_cancel(text,text,text,text,boolean)') IS NOT NULL AND
 to_regprocedure('teyza_registration.listing_billing_candidates()') IS NOT NULL AND
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='enrol_approved_card_listing' AND tgrelid='teyza_registration.public_final_submissions'::regclass AND tgenabled='O')
 )::text;"""
    need(d.sql(q)=='true','Billing schema verification failed')
    need(d.sql("SELECT count(*) FROM teyza_registration.public_listing_billing;")=='0','Existing recurring enrollment requires separate reconciliation')
    d.role_check(d.PROLE,True)
    # Peer query as the actual worker identity, with no provider call.
    need(d.value(['runuser','-u',d.PROLE,'--','psql','-X','-w','-qAt','-h','/var/run/postgresql','-U',d.PROLE,'-d','teyza_staff','-c','SELECT count(*) FROM teyza_registration.listing_billing_candidates();'])=='0','Unexpected due recurring charges')
def old_worker_state(d):
    need(d.value(['systemctl','is-active',d.TIMER])=='active','Existing refund timer inactive')
    d.role_check(d.PROLE,True)
    paths=[PAY/'paystack-reconciliation-worker.cjs',PAY/'paystack-vps-verification.cjs',ENV]
    for p in paths:root_file(p)
    need(ENV.read_bytes()==ENV_EXPECTED,'Unexpected existing payment configuration; no changes')
    for n in ['paystack-secret','authorization-key.v1']:d.safe_secret(PAY/'private'/n)
    # The old code's actual checksum is recorded to verify it stays unchanged,
    # NOT as authorization to trust or execute unknown code in this release.
    return tuple(hashlib.sha256(p.read_bytes()).hexdigest() for p in paths)
def inactive(name,kind):
    r=subprocess.run(['systemctl',kind,name],capture_output=True,text=True,timeout=15)
    expected='inactive' if kind=='is-active' else 'disabled'
    need(r.stdout.strip()==expected and r.returncode!=0,'Unexpected renewal unit state: '+name+' '+kind)
def unit_bytes(d,node,modules):
    private=PAY/'private'
    extra=f'EnvironmentFile={RENEW}/runtime.env\nLoadCredential=authorization-key:{private}/authorization-key.v1\nLoadCredential=paystack-secret:{private}/paystack-secret\n'
    service=d.unit(d.PROLE,RENEW,node,modules,'listing-billing-runtime.cjs',extra,True).encode()
    timer=('[Unit]\nDescription=Teyza independent monthly listing renewals\n[Timer]\nOnBootSec=2min\nOnUnitInactiveSec=1min\nAccuracySec=10s\nUnit='+SERVICE+'\n[Install]\nWantedBy=timers.target\n').encode()
    return service,timer
def confirm_installed(d,files,baseline):
    check_schema(d)
    for p,b in files.items():
        root_file(p);need(p.read_bytes()==b,'Deployed renewal artifact differs: '+p.name)
    for unit in (SERVICE,TIMER):
        inactive(unit,'is-active')
        need(d.value(['systemctl','show',unit,'-p','DropInPaths','--value'])=='','Unexpected renewal override')
    inactive(TIMER,'is-enabled')
    need(old_worker_state(d)==baseline,'Existing refund code or configuration changed during installation')
def main():
    a=argparse.ArgumentParser();a.add_argument('archive');a.add_argument('--sha256',required=True);a.add_argument('--apply',action='store_true');args=a.parse_args()
    need(os.geteuid()==0,'Sudo required')
    src=bundle(args.archive,args.sha256)
    with tempfile.TemporaryDirectory(prefix='teyza-billing-release-') as tmp:
        t=Path(tmp);d=helper(t,'deployment.py',src[P+'install-publication-and-refunds.py']);h=helper(t,'csp.py',src[P+'fix-pilot-csp.py'])
        d.check_locks(h)
        baseline=old_worker_state(d)
        print('EXISTING REFUND FILES RETAINED; LEGACY VERIFIER SHA256='+baseline[1],flush=True)
        pid=d.value(['systemctl','show','teyza-staff.service','-p','MainPID','--value'])
        need(pid.isdigit() and int(pid)>1,'Existing Node runtime not found')
        node=Path('/proc/'+pid+'/exe').resolve(strict=True);modules=d.STAFF/'node_modules'
        need(node.name in ('node','nodejs') and re.fullmatch(r'v(22|23|24|25|26)\.\d+\.\d+',d.value([node,'--version'])) and (modules/'pg/package.json').is_file() and all(re.fullmatch(r'/[A-Za-z0-9_./-]+',str(x)) for x in (node,modules)),'Existing Node runtime not verified')
        for n in ['listing-billing-worker.cjs','listing-billing-runtime.cjs']:
            f=t/n;f.write_bytes(src[P+n]);d.run([node,'--check',f])
        # Run the exact new entry point with both flags closed and no secrets.
        need(d.value(['env','-i','TEYZA_LISTING_BILLING_ENABLED=false','TEYZA_LISTING_BILLING_LIVE_ACCEPTED=false',node,t/'listing-billing-runtime.cjs'])=='LISTING BILLING: DISABLED; NO PROVIDER CALLS','Disabled renewal runtime check failed')
        service,timer=unit_bytes(d,node,modules)
        files={RENEW/'listing-billing-worker.cjs':src[P+'listing-billing-worker.cjs'],RENEW/'listing-billing-runtime.cjs':src[P+'listing-billing-runtime.cjs'],RENEW/'runtime.env':FLAGS.encode(),d.UNITS/SERVICE:service,d.UNITS/TIMER:timer}
        already=d.sql("SELECT (to_regclass('teyza_registration.public_listing_billing') IS NOT NULL)::text;")=='true'
        if already:
            confirm_installed(d,files,baseline);d.check_locks(h)
            print('R99 BILLING SCHEMA AND SEPARATE WORKER: ALREADY INSTALLED; RENEWALS DISABLED',flush=True);return
        need(d.absent(RENEW) and d.absent(d.UNITS/SERVICE) and d.absent(d.UNITS/TIMER),'Existing renewal installation needs review')
        # Reject pre-existing drop-ins or units elsewhere in systemd's search path.
        for u in (SERVICE,TIMER):
            need(d.value(['systemctl','show',u,'-p','LoadState','--value'])=='not-found','Unexpected existing renewal unit: '+u)
            need(d.value(['systemctl','show',u,'-p','DropInPaths','--value'])=='','Unexpected existing renewal drop-in')
        migration=src[P+'023_listing_billing.sql'].decode()
        d.sql("BEGIN; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';\n"+migration+"\nROLLBACK;")
        if not args.apply:
            print('BILLING DEPLOYMENT PRECHECK: PASSED; NO CHANGES',flush=True);return
        created=[];directory=False;committed=False
        try:
            RENEW.mkdir(mode=0o755);directory=True
            for p,b in files.items():
                d.write(p,b,0o644);created.append(p)
            d.run(['systemd-analyze','verify',d.UNITS/SERVICE,d.UNITS/TIMER]);d.run(['systemctl','daemon-reload'])
            for u in (SERVICE,TIMER):inactive(u,'is-active')
            inactive(TIMER,'is-enabled')
            d.check_locks(h)
            d.sql("BEGIN; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';\n"+migration+"\nCOMMIT;");committed=True
            confirm_installed(d,files,baseline);d.check_locks(h)
            print('R99 BILLING SCHEMA AND SEPARATE WORKER: INSTALLED AND VERIFIED',flush=True)
            print('EXISTING REFUND WORKER / CREDENTIALS: UNCHANGED; REFUND TIMER ACTIVE',flush=True)
            print('R99 RENEWAL TIMER: DISABLED; NO CUSTOMER CHARGES OR PUBLIC REGISTRATION ACTIVATED',flush=True)
            print('LEGACY VERIFIER COMPATIBILITY AND LIVE PAYMENT ACCEPTANCE: STILL REQUIRED',flush=True)
        except Exception:
            if not committed:
                for p in reversed(created):p.unlink(missing_ok=True)
                if directory:RENEW.rmdir()
                d.run(['systemctl','daemon-reload'])
                print('BILLING INSTALLATION STOPPED; NEW FILES REMOVED; REFUND WORKER UNCHANGED',flush=True)
            else:print('BILLING SCHEMA COMMITTED; FOLLOW-UP CHECK FAILED; RENEWAL TIMER LEFT DISABLED',flush=True)
            raise
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError,zipfile.BadZipFile) as e:raise SystemExit(str(e) if type(e) is RuntimeError else type(e).__name__)
