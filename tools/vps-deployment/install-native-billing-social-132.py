#!/usr/bin/env python3
"""Install billing-only Google/Apple identity proof on the existing VPS.
No Google Cloud provisioning, owner login/approval, email or payment changes.
"""
import argparse, hashlib, json, os, re, shutil, stat, subprocess, tempfile, time
from pathlib import Path

UNIT='teyza-commerce-payment.service'
ROOT=Path('/opt/teyza-commerce/current/agent-assist')
ROUTE='native-commerce-route.cjs'
VERIFY='native-billing-social.cjs'
SQL='native-billing-social-132.sql'
FILES={
 ROUTE:'30a70c77a2b17d6bbc38d06a52336e361bd8ce7e',
 VERIFY:'054d07b4cd12432d4ad2f7ad8e881bdc1f4c7303',
 SQL:'164f9dd093b24ba54caa64f8c21ab548f1dd8162',
 'native-billing-social.test.cjs':'378c90e4a6998a6f8809103e15c4ec0c923b15a8',
 'native-commerce-route.test.cjs':'bedd81ba81a3f29aa973718046769d3a100e9c73',
}
OLD='6dbb7c527b733de5a50b08738242227e366dae8c'
BASE='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
HTTP='http://127.0.0.1:18792/api/commerce/v1/payment'
def need(value,label):
    if not value:raise RuntimeError(label)
def run(args,data=None,timeout=75):
    p=subprocess.run([str(a) for a in args],input=data,capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(str(args[0])+' failed ('+str(p.returncode)+')')
    return p.stdout
def sql(data):
    return run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1','-f','-'],data,90).decode().strip()
def hashfile(p):
    b=p.read_bytes()
    return hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()
def safe(p,kind):
    s=p.lstat()
    need(kind(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'Unsafe source ownership/type')
def pid():
    p=run(['systemctl','show',UNIT,'-p','MainPID','--value']).decode().strip()
    need(p.isdigit() and int(p)>1,'Payment service inactive')
    return p
def check_tree():
    real=ROOT.resolve(strict=True)
    need(re.fullmatch(r'/opt/teyza-commerce/[a-f0-9]{40}/agent-assist',str(real)) is not None,'Unexpected commerce source root')
    safe(real,stat.S_ISDIR)
    safe(real/ROUTE,stat.S_ISREG)
    return real
def health():
    raw=run(['curl','--disable','--noproxy','*','-fsS','--max-time','8',HTTP+'/health'])
    h=json.loads(raw)
    need(h.get('ok') is True and h.get('nativeCommerceReady') is True,'Native payment health unavailable')
    return h
def deny(action):
    body={'action':action,'data':{} if action=='native_business_status' else {'provider':'google'}}
    got=run(['curl','--disable','--noproxy','*','-sS','--max-time','10','-o','/dev/null','-w','%{http_code}',
        '-H','Content-Type: application/json','-H','Authorization: Bearer vps1.'+'0'*43,
        '--data',json.dumps(body),HTTP])
    need(got==b'401','Synthetic nonexistent native session not denied')
def present():
    return sql(b"SELECT to_regprocedure('teyza_registration.native_billing_social_begin_route(text,text,text)') IS NOT NULL;")=='t'
def role_probe():
    data=b"""BEGIN READ ONLY;
SET LOCAL ROLE teyza_commerce_payment;
SELECT (teyza_registration.native_billing_social_begin_route(repeat('0',64),'google',repeat('1',64))->>'status')='401'
AND (teyza_registration.native_billing_social_context_route(repeat('0',64),'apple',repeat('1',64))->>'status')='401'
AND (teyza_registration.native_billing_social_finish_route(repeat('0',64),'google',repeat('1',64),'fixture@example.invalid',repeat('2',64))->>'status')='401';
ROLLBACK;"""
    need(sql(data)=='t','Billing role probe failed')
def stage_sources(stage,ref):
    need(re.fullmatch('[a-f0-9]{40}',ref) is not None,'Pinned source required')
    for name,digest in FILES.items():
        p=stage/name
        run(['curl','--disable','-fsSL','--max-time','60',BASE+ref+'/services/teyza-vps-registration/agent-assist/'+name,'-o',p])
        need(hashfile(p)==digest,'Pinned file differs: '+name)
    run(['node','--test',stage/'native-billing-social.test.cjs',stage/'native-commerce-route.test.cjs'])
    source=(stage/SQL).read_bytes()
    need(source.count(b'\nCOMMIT;\n')==1,'SQL transaction anchor differs')
    return source
def compare_namespace(real,name):
    live=Path('/proc',pid(),'root',str(ROOT/name).lstrip('/'))
    need(hashfile(live)==hashfile(real/name),'Payment namespace source differs: '+name)
def preflight(stage,ref):
    real=check_tree()
    need(hashfile(real/ROUTE)==OLD,'Existing native payment route differs; inspect before installation')
    need(not (real/VERIFY).exists() and not (real/VERIFY).is_symlink(),'Unexpected social verifier already exists')
    compare_namespace(real,ROUTE)
    health();deny('native_business_status')
    source=stage_sources(stage,ref)
    if present():role_probe()
    else:sql(source.replace(b'\nCOMMIT;\n',b'\nROLLBACK;\n'))
    print('PASS: exact namespace source, provider fixtures, restricted SQL preflight and legacy payment health',flush=True)
    return real,source
def atomic(p,data,mode):
    fd,temp=tempfile.mkstemp(prefix='.billing-132-',dir=p.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            os.fchmod(f.fileno(),mode)
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(temp,p)
    finally:
        if os.path.exists(temp):os.unlink(temp)
def verify(real,before=None):
    safe(real/VERIFY,stat.S_ISREG)
    for name in (ROUTE,VERIFY):
        need(hashfile(real/name)==FILES[name],'Installed source differs')
        compare_namespace(real,name)
    role_probe()
    h=health()
    if before is not None:
        stable=('schema','provider','checkoutReady','sellingCheckoutReady','advertisingCheckoutReady','customerCardPaymentsReady','sellingMonthlyCents','advertisingSevenDaysCents','termsVersion')
        need(all(h.get(k)==before.get(k) for k in stable),'Legacy payment readiness changed')
    deny('native_business_status');deny('native_billing_social_begin')
def wait_verify(real,before):
    for _ in range(30):
        try:verify(real,before);return
        except (RuntimeError,ValueError,OSError):time.sleep(2)
    raise RuntimeError('Payment readiness or new route denial unavailable')
def main():
    a=argparse.ArgumentParser();a.add_argument('mode',choices=['preflight','install','verify']);a.add_argument('--ref',required=True);args=a.parse_args()
    need(os.geteuid()==0,'Run as root')
    os.umask(0o077)
    if args.mode=='verify':
        verify(check_tree());print('SOCIAL_BILLING_RUNTIME_READY; LIVE_PROVIDER_TEST_PENDING; NO_PAYMENT_OR_EMAIL_SENT');return
    with tempfile.TemporaryDirectory(prefix='teyza-social-billing-stage-',dir='/root') as tmp:
        stage=Path(tmp);real,source=preflight(stage,args.ref)
        if args.mode=='preflight':
            print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        before=health()
        backup=Path(tempfile.mkdtemp(prefix='teyza-social-billing-132-rollback-',dir='/root'))
        original=(real/ROUTE).read_bytes();mode=stat.S_IMODE((real/ROUTE).stat().st_mode)
        (backup/ROUTE).write_bytes(original)
        (backup/'schema.sql').write_bytes(run(['runuser','-u','postgres','--','pg_dump','-d','teyza_staff','--schema-only','-n','teyza_registration','-n','teyza_agent_assist'],timeout=120))
        print('Private rollback backup: '+str(backup),flush=True)
        if not present():sql(source)
        role_probe()
        try:
            atomic(real/VERIFY,(stage/VERIFY).read_bytes(),0o644)
            atomic(real/ROUTE,(stage/ROUTE).read_bytes(),mode)
            run(['systemctl','restart',UNIT],timeout=60)
            wait_verify(real,before)
        except Exception:
            atomic(real/ROUTE,original,mode)
            (real/VERIFY).unlink(missing_ok=True)
            run(['systemctl','restart',UNIT],timeout=60)
            for _ in range(30):
                try:health();deny('native_business_status');break
                except Exception:time.sleep(2)
            else:raise RuntimeError('Previous runtime restored but health unavailable; inspect service')
            print('PREVIOUS_PAYMENT_RUNTIME_RESTORED; DATABASE_FOUNDATION_RETAINED',flush=True)
            raise
        print('SOCIAL_BILLING_RUNTIME_READY; LIVE_PROVIDER_TEST_PENDING; NO_PAYMENT_OR_EMAIL_SENT')
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__))
        raise SystemExit(1)
