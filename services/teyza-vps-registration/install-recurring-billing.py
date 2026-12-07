#!/usr/bin/env python3
"""Install the validated billing schema and worker on the existing VPS.
No credentials are copied, payment dispatched, public route opened, or
existing subscription changed. Existing refund timer is left active.
"""
import argparse,hashlib,importlib.util,io,json,os,re,stat,tempfile,zipfile,subprocess
from pathlib import Path
P='services/teyza-vps-registration/'
FILES=set(["services/teyza-vps-registration/023_listing_billing.sql","services/teyza-vps-registration/listing-billing-worker.cjs","services/teyza-vps-registration/paystack-reconciliation-worker.cjs","services/teyza-vps-registration/install-publication-and-refunds.py","services/teyza-vps-registration/fix-pilot-csp.py"])
PAY=Path('/opt/teyza-registration-payment')
ENV=PAY/'private/runtime.env'
ENV_EXPECTED=b'TEYZA_PAYMENT_RECONCILE_ENABLED=true\nTEYZA_PAYSTACK_ENVIRONMENT=live\nTEYZA_PAYSTACK_LIVE_ACCEPTED=true\nTEYZA_PAYMENT_KEY_VERSION=1\n'
OLD_WORKER='3a403416346a39c97da07fef30fcde45eaffe192'
OLD_VERIFY='753a64e154c614be653eaf8361a7ff932210c9b7'
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(b):return hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()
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
def main():
    a=argparse.ArgumentParser();a.add_argument('archive');a.add_argument('--sha256',required=True);a.add_argument('--apply',action='store_true');args=a.parse_args()
    need(os.geteuid()==0,'Sudo required')
    src=bundle(args.archive,args.sha256)
    with tempfile.TemporaryDirectory(prefix='teyza-billing-release-') as tmp:
        t=Path(tmp);d=helper(t,'deployment.py',src[P+'install-publication-and-refunds.py']);h=helper(t,'csp.py',src[P+'fix-pilot-csp.py'])
        d.check_locks(h)
        need(d.value(['systemctl','is-active',d.TIMER])=='active','Existing refund timer inactive')
        d.role_check(d.PROLE,True)
        for n in ['paystack-reconciliation-worker.cjs','paystack-vps-verification.cjs','private/runtime.env']:root_file(PAY/n)
        need(ENV.read_bytes()==ENV_EXPECTED,'Unexpected payment configuration: leave existing worker unchanged')
        for n in ['paystack-secret','authorization-key.v1']:d.safe_secret(PAY/'private'/n)
        need(blob((PAY/'paystack-vps-verification.cjs').read_bytes())==OLD_VERIFY,'Existing Paystack verification code differs')
        need(d.value(['systemctl','show',d.PSERVICE,'-p','DropInPaths','--value'])=='','Unexpected payment service override')
        need(d.value(['systemctl','show',d.PSERVICE,'-p','PassEnvironment','--value'])=='','Unexpected inherited payment configuration')
        need(d.value(['systemctl','show',d.PSERVICE,'-p','EnvironmentFiles','--value']).startswith(str(ENV)+' '),'Unexpected payment environment file')
        e=d.value(['systemctl','show',d.PSERVICE,'-p','Environment','--value'])
        need(e=='NODE_PATH='+str(d.STAFF/'node_modules'),'Unexpected payment environment')
        worker=PAY/'paystack-reconciliation-worker.cjs';new=PAY/'listing-billing-worker.cjs'
        old=worker.read_bytes();expected=src[P+worker.name];listing=src[P+new.name]
        pid=d.value(['systemctl','show','teyza-staff.service','-p','MainPID','--value'])
        need(pid.isdigit() and int(pid)>1,'Existing Node runtime not found')
        node=Path('/proc/'+pid+'/exe').resolve(strict=True)
        for n in [worker.name,new.name]:
            f=t/n;f.write_bytes(src[P+n]);d.run([node,'--check',f])
        already=d.sql("SELECT (to_regclass('teyza_registration.public_listing_billing') IS NOT NULL)::text;")=='true'
        if already:
            check_schema(d)
            need(old==expected and new.is_file() and not new.is_symlink() and new.read_bytes()==listing,'Schema exists but worker files differ; inspect rather than overwrite')
            print('R99 BILLING SCHEMA AND WORKER: ALREADY INSTALLED; RENEWALS DISABLED',flush=True);return
        need(blob(old)==OLD_WORKER and not new.exists() and not new.is_symlink(),'Existing worker does not match verified baseline')
        migration=src[P+'023_listing_billing.sql'].decode()
        d.sql("BEGIN; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';\n"+migration+"\nROLLBACK;")
        if not args.apply:
            print('BILLING DEPLOYMENT PRECHECK: PASSED; NO CHANGES',flush=True);return
        backup=Path(tempfile.mkdtemp(prefix='teyza-billing-backup-',dir='/root'));backup.chmod(0o700)
        d.write(backup/worker.name,old,0o600)
        wrote=False;replaced=False;committed=False
        try:
            # The old timer remains active; the new worker never executes
            # renewals without both explicit live flags, absent from ENV.
            d.write(new,listing);wrote=True
            h.atomic(worker,expected);replaced=True
            d.sql("BEGIN; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='30s';\n"+migration+"\nCOMMIT;");committed=True
            check_schema(d);d.check_locks(h)
            need(ENV.read_bytes()==ENV_EXPECTED and d.value(['systemctl','is-active',d.TIMER])=='active','Refund worker or disabled billing configuration changed')
            print('R99 BILLING SCHEMA AND WORKER: INSTALLED AND VERIFIED',flush=True)
            print('REFUND TIMER: ACTIVE; EXISTING CREDENTIALS RETAINED',flush=True)
            print('R99 CHARGES / PUBLIC REGISTRATION: NOT ENABLED',flush=True)
            print('BACKUP:',backup,flush=True)
        except Exception:
            if not committed:
                if replaced:h.atomic(worker,old)
                if wrote:new.unlink(missing_ok=True)
                print('BILLING INSTALLATION STOPPED; WORKER RESTORED',flush=True)
            else:print('BILLING SCHEMA COMMITTED; FOLLOW-UP CHECK FAILED; RENEWALS STILL DISABLED',flush=True)
            raise
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError,zipfile.BadZipFile) as e:raise SystemExit(str(e) if type(e) is RuntimeError else type(e).__name__)
