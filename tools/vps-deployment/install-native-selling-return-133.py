#!/usr/bin/env python3
"""Both Paystack return URLs, app handoff, no payment or account change."""
import argparse,hashlib,json,os,re,stat,subprocess,tempfile,time
from pathlib import Path
BASE='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
ROOT=Path('/opt/teyza-commerce/current')
WEB=Path('/opt/teyza-agent-site-125')
UNIT='teyza-commerce-payment.service'
NODE='/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node'
C='services/teyza-vps-registration/commerce/'
W='web/app-first/public/'
FILES={
 C+'selling-checkout.cjs':('37e7ef17173cd895a6f717301a8693a96c3ba466',ROOT/'commerce/selling-checkout-native-125.cjs','c0015cb5ee08129634f3e520a5ba106090f48e56'),
 C+'selling-checkout.test.cjs':('b42ac15326993416f7ae6888460a8bec40c147bf',None,None),
 W+'js/agent-owner-entry-127.mjs':('85d56395aa3208e1324c1fc48db3cf2781e63ac5',WEB/'js/agent-owner-entry-127.mjs','8c639e91643068268f467d78a347f12ec0413e3c'),
 W+'js/agent-owner-entry-127.test.mjs':('94b19958aae4e68676134efbce2879bd005f2adf',None,None),
 W+'agent-owner-entry-127.html':('85c274201db75ef1e712bbecd0a7e34afdc0590a',WEB/'agent-native-owner.html','f585013a920729e20b8c04e8a0ac9c714acc26e0'),
}
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,data=None):
    p=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=90)
    need(p.returncode==0,str(args[0])+' failed ('+str(p.returncode)+')');return p.stdout
def blob(b):return hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()
def read(p):
    st=p.lstat();need(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,'Unsafe source: '+p.name)
    return p.read_bytes(),stat.S_IMODE(st.st_mode),st.st_gid
def write(p,b,mode,gid):
    fd,tmp=tempfile.mkstemp(dir=p.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(b);f.flush();os.fchown(f.fileno(),0,gid);os.fchmod(f.fileno(),mode);os.fsync(f.fileno())
        os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def pid():
    p=run(['systemctl','show',UNIT,'-p','MainPID','--value']).decode().strip()
    need(p.isdigit() and int(p)>1,'Payment service unavailable');return p
def health():
    h=json.loads(run(['curl','--disable','--noproxy','*','-fsS','--max-time','10','http://127.0.0.1:18792/api/commerce/v1/payment/health']))
    need(h.get('ok') is True and h.get('nativeCommerceReady') is True and h.get('provider')=='paystack' and h.get('sellingMonthlyCents')==9900,'Native R99 health unavailable');return h
def web(path):
    return run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-fsS','--max-time','15','https://teyza.co.za/'+path])
def namespace(p,b):
    need((Path('/proc')/pid()/'root'/str(p).lstrip('/')).read_bytes()==b,'Active selling namespace differs')
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['preflight','install','verify']);p.add_argument('--ref',required=True);a=p.parse_args()
    need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and pinned source required')
    need(ROOT.resolve()==Path('/opt/teyza-commerce/35e8a5a0ab40263da010e6b50c4ca36b41fd1d72'),'Commerce root differs')
    src={}
    for name,(sha,_,_) in FILES.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','60',BASE+a.ref+'/'+name])
        need(blob(b)==sha,'Source pin differs: '+name);src[name]=b
    new={p:src[f] for f,(_,p,_) in FILES.items() if p}
    checkout=ROOT/'commerce/selling-checkout-native-125.cjs'
    def verify():
        health()
        for p,b in new.items():need(read(p)[0]==b,'Installed source differs: '+p.name)
        namespace(checkout,new[checkout])
        need(web('agent-native-owner.html?selling=return')==new[WEB/'agent-native-owner.html'] and web('agent-native-owner.html?selling=cancel')==new[WEB/'agent-native-owner.html'],'Return page differs')
        need(web('js/agent-owner-entry-127.mjs?v=133')==new[WEB/'js/agent-owner-entry-127.mjs'],'Return script differs')
    if a.mode=='verify':
        verify();print('PAYMENT_RETURN_AND_CANCEL_READY; DEVICE_TEST_PENDING; NO_PAYMENT_SENT');return
    before=health();old={}
    for name,(_,p,sha) in FILES.items():
        if p:old[p]=read(p);need(blob(old[p][0])==sha,'Live source differs: '+p.name)
    namespace(checkout,old[checkout][0])
    need(web('agent-native-owner.html')==old[WEB/'agent-native-owner.html'][0] and web('js/agent-owner-entry-127.mjs')==old[WEB/'js/agent-owner-entry-127.mjs'][0],'Live web assets differ')
    with tempfile.TemporaryDirectory() as d:
        stage=Path(d)
        for name,b in src.items():(stage/Path(name).name).write_bytes(b)
        run([NODE,'--test',stage/'selling-checkout.test.cjs',stage/'agent-owner-entry-127.test.mjs'])
    print('PASS: exact live checkout and public assets; 10 mocked payment and handoff tests',flush=True)
    if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
    backup=Path(tempfile.mkdtemp(prefix='teyza-selling-return-133-',dir='/root'))
    for p,(b,m,g) in old.items():(backup/p.name).write_bytes(b)
    (backup/'manifest.json').write_text(json.dumps([{'path':str(p),'mode':m,'gid':g} for p,(b,m,g) in old.items()]))
    print('Private rollback backup:',backup,flush=True)
    need(all(read(p)==v for p,v in old.items()),'Concurrent source change')
    def wait_verify():
        until=time.monotonic()+90
        while time.monotonic()<until:
            try:
                verify()
                h=health()
                need(all(h.get(k)==before.get(k) for k in ['ok','provider','checkoutReady','sellingCheckoutReady','advertisingCheckoutReady','customerCardPaymentsReady','nativeCommerceReady','sellingMonthlyCents']),'Payment health changed')
                return
            except (RuntimeError,ValueError,OSError):time.sleep(3)
        raise RuntimeError('Updated runtime/web readiness failed')
    try:
        for p,b in new.items():write(p,b,old[p][1],old[p][2])
        run(['systemctl','restart',UNIT]);wait_verify()
    except BaseException:
        for p,(b,m,g) in old.items():write(p,b,m,g)
        run(['systemctl','restart',UNIT])
        print('PREVIOUS_PAYMENT_AND_WEB_SOURCE_RESTORED',flush=True);raise
    print('PAYMENT_RETURN_AND_CANCEL_READY; DEVICE_TEST_PENDING; NO_PAYMENT_SENT')
if __name__=='__main__':
    try:main()
    except Exception as exc:
        print('STOPPED:',str(exc) if isinstance(exc,RuntimeError) else type(exc).__name__,flush=True);raise SystemExit(1)
