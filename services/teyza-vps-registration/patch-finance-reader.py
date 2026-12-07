#!/usr/bin/env python3
"""Update only the deployed read-only finance worker. No payment mutations."""
import argparse,hashlib,io,os,re,stat,subprocess,tempfile,zipfile,shutil
from pathlib import Path
P='services/teyza-vps-registration/finance-provider-sync.cjs'
TARGET=Path('/opt/teyza-history-finance/finance-provider-sync.cjs')
SVC='teyza-finance-sync.service'; TIMER='teyza-finance-sync.timer'
def need(ok,message):
    if not ok:raise RuntimeError(message)
def read_archive(p,sha):
    b=Path(p).read_bytes()
    need(0<len(b)<2000000 and hashlib.sha256(b).hexdigest()==sha,'Finance archive checksum mismatch')
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        entries=z.infolist();files=[x for x in entries if not x.is_dir()]
        need(len(files)==1 and files[0].filename==P and 0<files[0].file_size<250000 and stat.S_IFMT(files[0].external_attr>>16) in (0,stat.S_IFREG),'Unexpected finance archive')
        return z.read(P)
def call(args,timeout=20):
    return subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,timeout=timeout)
def value(args):
    r=call(args);need(r.returncode==0,'Finance unit inspection failed');return r.stdout.strip()
def sysprop(unit,key):return value(['systemctl','show',unit,'-p',key,'--value'])
def run(args,timeout=20):
    r=call(args,timeout);need(r.returncode==0,'Finance service operation failed: '+args[1]);return r.stdout
def norm(b):return b.replace(b'\r\n',b'\n')
def atomic(target,b,meta):
    fd,tmp=tempfile.mkstemp(prefix='.finance-update-',dir=target.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(b);f.flush();os.fsync(f.fileno())
            os.fchown(f.fileno(),meta.st_uid,meta.st_gid);os.fchmod(f.fileno(),stat.S_IMODE(meta.st_mode))
        os.replace(tmp,target)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def main():
    a=argparse.ArgumentParser();a.add_argument('old');a.add_argument('old_sha');a.add_argument('new');a.add_argument('new_sha');args=a.parse_args()
    need(os.geteuid()==0,'Sudo required')
    old=read_archive(args.old,args.old_sha);new=read_archive(args.new,args.new_sha)
    meta=TARGET.lstat();need(stat.S_ISREG(meta.st_mode) and meta.st_uid==0 and not meta.st_mode&0o022,'Deployed finance source not trusted')
    current=TARGET.read_bytes();need(norm(current) in (norm(old),norm(new)),'Deployed finance source differs from accepted baseline')
    need(sysprop(SVC,'User')=='teyza_finance_sync' and sysprop(SVC,'WorkingDirectory')==str(TARGET.parent) and sysprop(SVC,'DropInPaths')=='','Unexpected finance service configuration')
    need(sysprop(TIMER,'UnitFileState')=='enabled' and sysprop(TIMER,'ActiveState')=='active','Existing finance timer must be active and enabled')
    need(sysprop('teyza-listing-billing.timer','UnitFileState')=='disabled' and sysprop('teyza-listing-billing.timer','ActiveState')=='inactive','New billing timer must remain closed')
    need(sysprop('teyza-payment-reconciliation.timer','ActiveState')=='active','Existing refund timer inactive')
    pid=sysprop('teyza-staff.service','MainPID')
    need(pid.isdigit() and int(pid)>1,'Node runtime unavailable')
    node=Path('/proc/'+pid+'/exe').resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix='teyza-finance-check-') as t:
        candidate=Path(t)/TARGET.name;candidate.write_bytes(new)
        run([str(node),'--check',str(candidate)])
    before=value(['date','+%Y-%m-%d %H:%M:%S'])
    sync=False
    run(['systemctl','stop',TIMER])
    try:
        run(['systemctl','stop',SVC])
        need(TARGET.read_bytes()==current,'Finance source changed during update')
        if norm(current)!=norm(new):
            backup=Path(tempfile.mkdtemp(prefix='teyza-finance-worker-backup-',dir='/root'));backup.chmod(0o700)
            shutil.copy2(TARGET,backup/TARGET.name)
            atomic(TARGET,new,meta)
            print('FINANCE WORKER UPDATED; BACKUP: '+str(backup),flush=True)
        else:print('FINANCE WORKER ALREADY UPDATED',flush=True)
        r=call(['systemctl','start',SVC],440);sync=r.returncode==0
        if sync:
            q="SELECT coalesce((SELECT (observed_at>clock_timestamp()-interval '10 minutes')::text||'; subscriptions='||jsonb_array_length(data->'subscriptions')::text||'; successful_payments='||(data->'receipts'->>'successfulCount') FROM teyza_registration.finance_provider_snapshot WHERE singleton),'missing');"
            result=value(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-c',q])
            need(re.fullmatch(r'true; subscriptions=\d+; successful_payments=\d+',result) is not None,'Finance snapshot freshness not confirmed')
            print('LIVE FINANCE SNAPSHOT VERIFIED: '+result,flush=True)
        else:
            print('FINANCE REFRESH STILL UNAVAILABLE; PREVIOUS SNAPSHOT RETAINED',flush=True)
            logs=call(['journalctl','-u',SVC,'--since',before,'--no-pager','-o','cat','-n','80'])
            for line in logs.stdout.splitlines():
                if re.fullmatch(r'PAYSTACK_FINANCE_SYNC_FAILED stage=[A-Za-z0-9_]+ reason=[A-Za-z0-9_]+; previous verified snapshot retained',line):
                    print(line,flush=True)
    finally:
        run(['systemctl','start',TIMER])
    need(sysprop(TIMER,'ActiveState')=='active' and sysprop('teyza-listing-billing.timer','ActiveState')=='inactive' and sysprop('teyza-payment-reconciliation.timer','ActiveState')=='active','Unexpected timer state')
    print('FINANCE TIMER ACTIVE; RENEWALS STILL DISABLED; REFUND TIMER ACTIVE',flush=True)
    if not sync:raise SystemExit(2)
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError,zipfile.BadZipFile) as e:raise SystemExit(str(e) if type(e) is RuntimeError else type(e).__name__)
