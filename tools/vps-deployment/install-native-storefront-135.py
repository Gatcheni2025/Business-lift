#!/usr/bin/env python3
"""Pinned native owner storefront deployment; preserves existing merchant and payment routes."""
import argparse,hashlib,json,os,re,stat,subprocess,tempfile,time,sys
from pathlib import Path
BASE='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
REAL=Path('/opt/teyza-commerce/35e8a5a0ab40263da010e6b50c4ca36b41fd1d72')
ENTRY=Path('/opt/teyza-shopper-card-runtime/production-card-location-native-125.cjs')
ORIGINAL=ENTRY.parent/'production-card-location-entry.cjs'
ACTIVE=Path('/opt/teyza-approved-location/approved-location-entry.cjs')
AD=ACTIVE.parent/'premium-ad-runtime.cjs'
NEW_AD=AD.parent/'premium-ad-native-profile-135.cjs'
ROUTE=REAL/'agent-assist/native-storefront-ingress.cjs'
SERVICE='teyza-commerce.service'
SQL='native-storefront-135.sql'
FILES={SQL:'ebc842310a3da05b1eebab4912fe4915444b6c55','native-storefront-ingress.cjs':'3788dc88cdb66572fbd4397b24e18d7c91886986','native-storefront-ingress.test.cjs':'86e6589294d9bf08602c065063bcf36148796c9c'}
AD_HASHES={'4734bb19040bf3876cb6597e161869d8abaf9442','4f349c4604ea5bb09a44ee5d13aebbf5f3542839','9691f59b5307c9dd68d65385d739dfa5e01a9ef7'}
def require(v,msg):
    if not v:raise RuntimeError(msg)
def run(args,data=None,timeout=60):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    require(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def hash_(s):return hashlib.sha1(('blob '+str(len(s))+'\0').encode()+s).hexdigest()
def safe(p):
    st=p.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,'Unexpected source permissions: '+str(p))
    return p.read_bytes()
def replace(s,a,b):
    require(s.count(a)==1,'Exact source anchor differs')
    return s.replace(a,b)
def write(p,data,mode=0o644,gid=0):
    require(p.parent.is_dir() and p.parent.stat().st_uid==0 and not p.parent.stat().st_mode&0o022,'Unsafe destination directory')
    with tempfile.NamedTemporaryFile(dir=p.parent,delete=False) as f:
        tmp=Path(f.name);f.write(data);f.flush();os.fsync(f.fileno())
    try:
        os.chown(tmp,0,gid);os.chmod(tmp,mode);os.replace(tmp,p)
    finally:tmp.unlink(missing_ok=True)
def psql(s):return run(['runuser','-u','postgres','--','psql','-X','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1'],s)
def pid():
    p=run(['systemctl','show',SERVICE,'-p','MainPID','--value']).decode().strip()
    require(p.isdigit() and int(p)>1,'Merchant not running')
    return p
def live(p,path):return (Path('/proc')/p/'root'/str(path).lstrip('/')).read_bytes()
def http(data=None,marker=False):
    args=['curl','--disable','--noproxy','*','-sS','--max-time','8','-w','\n%{http_code}']
    if data is None:args+=['http://127.0.0.1:18791/api/commerce/v1/health']
    else:
        args+=['-X','POST','-H','Content-Type: application/json','-H','Authorization: Bearer vps1.'+'0'*43]
        if marker:args+=['-H','X-Teyza-Native-Profile: 1']
        args+=['--data',json.dumps(data),'http://127.0.0.1:18791/api/commerce/v1']
    raw,code=run(args).rsplit(b'\n',1)
    return int(code),json.loads(raw)
def health():
    status,b=http()
    require(status==200 and b.get('merchantEnabled') is True and b.get('shopperCardRuntimeConnected') is True,'Existing merchant health differs')
    require(http({'action':'merchant_products','data':{}})==(401,{'ok':False,'schema':1,'error':'Shop request unavailable.'}),'Native shop denial differs')
def main():
    a=argparse.ArgumentParser();a.add_argument('mode',choices=['preflight','install','verify']);a.add_argument('--ref',required=True);args=a.parse_args()
    require(os.geteuid()==0 and re.fullmatch('[0-9a-f]{40}',args.ref),'Root and immutable ref required')
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix='teyza-storefront-135-') as w:
        tmp=Path(w);sources={}
        for name,h in FILES.items():
            d=run(['curl','--disable','-fsSL','--max-time','60',BASE+args.ref+'/services/teyza-vps-registration/agent-assist/'+name])
            require(hash_(d)==h,'Pinned source differs: '+name);sources[name]=d;(tmp/name).write_bytes(d)
        old=safe(ORIGINAL);require(hash_(old)=='beedee200fe7290e2e76962996f54a78fd0b96dc','Original merchant source differs')
        old=replace(old,b'const merchant=createRuntime({db,verify,enabled:true});',('const existingMerchant=createRuntime({db,verify,enabled:true});\n  const {createNativeShopIngress}=require('+json.dumps(str(REAL/'agent-assist/native-shop-ingress.cjs'))+');\n  const merchant=createNativeShopIngress({db,merchant:existingMerchant});').encode())
        new=replace(old,b'const merchant=createNativeShopIngress({db,merchant:existingMerchant});',('const nativeMerchant=createNativeShopIngress({db,merchant:existingMerchant});\n  const {createNativeStorefrontIngress}=require('+json.dumps(str(ROUTE))+');\n  const {createProcessor:profileProcessor}=require(\'./real-evidence-worker-client.cjs\');\n  const merchant=createNativeStorefrontIngress({db,scan:profileProcessor(\'/run/teyza-real-evidence/image.sock\',{timeout:30000}),other:nativeMerchant});').encode())
        new=replace(new,b"require('./premium-ad-runtime.cjs')",b"require('./premium-ad-native-profile-135.cjs')")
        ad=safe(AD);require(hash_(ad) in AD_HASHES,'Active ad transport differs: '+hash_(ad))
        patched=replace(ad,b'const max=req.url===BUILDER?MAX:16000;let size=0;const chunks=[];',br"const max=req.url===BUILDER||req.url==='/api/commerce/v1'&&req.headers['x-teyza-native-profile']==='1'&&/^Bearer vps1\.[A-Za-z0-9_-]{43}$/.test(req.headers.authorization||'')?MAX:16000;let size=0;const chunks=[];")
        p=pid();proc=Path('/proc')/p;cmd=proc.joinpath('cmdline').read_bytes().rstrip(b'\0').split(b'\0')
        require(len(cmd)==2 and cmd[1]==str(ACTIVE).encode(),'Merchant entry differs')
        node=os.readlink(proc/'exe');require(re.fullmatch(r'/[A-Za-z0-9_./-]+/node(?:js)?',node),'Node executable differs')
        require(live(p,AD)==ad,'Merchant ad file is overlaid differently')
        for name,content in [('entry.cjs',new),('ad.cjs',patched)]:
            (tmp/name).write_bytes(content);run([node,'--check',str(tmp/name)])
        run([node,'--test',str(tmp/'native-storefront-ingress.test.cjs')])
        def verify():
            q=pid();require(safe(ENTRY)==new and live(q,ACTIVE)==new,'Native profile entry not active')
            require(safe(NEW_AD)==patched and live(q,NEW_AD)==patched and safe(ROUTE)==sources[ROUTE.name] and live(q,ROUTE)==sources[ROUTE.name],'Native profile source not active')
            health();require(http({'op':'read'},True)==(401,{'ok':False,'schema':1,'error':'Business profile request unavailable.'}),'Native profile denial differs')
            require(psql(b"SELECT to_regprocedure('teyza_registration.native_storefront_135(text,text,text,text,bytea)') IS NOT NULL;").strip()==b't','Profile database missing')
            print('NATIVE_STOREFRONT_READY; AUTHENTICATED DEVICE UPLOAD TEST PENDING; NO PAYMENT OR APPROVAL CHANGE')
        if args.mode=='verify':verify();return
        require(safe(ENTRY)==old and live(p,ACTIVE)==old,'Existing native shop entry differs')
        require(not ROUTE.exists() and not NEW_AD.exists(),'Profile source already exists; verify or inspect')
        health()
        require(psql(b"SELECT to_regprocedure('teyza_registration.native_storefront_135(text,text,text,text,bytea)') IS NULL;").strip()==b't','Profile function already exists; inspect before retry')
        sql=sources[SQL];require(sql.count(b'\nCOMMIT;\n')==1,'SQL transaction differs')
        psql(sql.replace(b'\nCOMMIT;\n',b'\nROLLBACK;\n'))
        print('PASS: exact active merchant entry, preserved ad transport, six route tests, rollback-only SQL and legacy health',flush=True)
        if args.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        backup=Path(tempfile.mkdtemp(prefix='teyza-storefront-135-',dir='/root'));(backup/ENTRY.name).write_bytes(old)
        st=ENTRY.stat();print('Private rollback backup:',backup,flush=True)
        migrated=False
        try:
            psql(sql);migrated=True
            write(ROUTE,sources[ROUTE.name]);write(NEW_AD,patched);write(ENTRY,new,stat.S_IMODE(st.st_mode),st.st_gid)
            run(['systemctl','restart',SERVICE])
            for attempt in range(12):
                try:
                    require(pid()!=p,'Merchant did not restart');verify();return
                except Exception:
                    if attempt==11:raise
                    time.sleep(2)
        except BaseException:
            write(ENTRY,old,stat.S_IMODE(st.st_mode),st.st_gid)
            ROUTE.unlink(missing_ok=True);NEW_AD.unlink(missing_ok=True)
            run(['systemctl','restart',SERVICE])
            if migrated:psql(b'DROP FUNCTION teyza_registration.native_storefront_135(text,text,text,text,bytea);')
            time.sleep(3);health();print('PREVIOUS_MERCHANT_RESTORED; PROFILE MIGRATION REMOVED',flush=True);raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED:',str(e),file=sys.stderr);sys.exit(1)
