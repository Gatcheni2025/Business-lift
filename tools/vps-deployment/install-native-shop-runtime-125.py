#!/usr/bin/env python3
"""Add native shop routes to the exact existing merchant runtime, no payment changes."""
import argparse,hashlib,importlib.util,json,os,re,stat,subprocess,sys,tempfile
from pathlib import Path

# Reuse the pinned, locally installed payment installer helpers only.
HELPER=Path('/root/teyza-commerce-runtime-125.py')
HELPER_HASH='f43bbd88f7c1f732744db0fa15acb282305dda1a'
ROOT=Path('/opt/teyza-commerce/current')
REAL=Path('/opt/teyza-commerce/35e8a5a0ab40263da010e6b50c4ca36b41fd1d72')
SERVICE='teyza-commerce.service'
DIR=Path('/etc/systemd/system')/(SERVICE+'.d')
DROP=DIR/'zz-native-shop-125.conf'
ENTRY=ROOT/'commerce/merchant-runtime.cjs'
GATE=ROOT/'commerce/merchant-gateway.cjs'
NEW_ENTRY=ENTRY.with_name('merchant-runtime-native-125.cjs')
NEW_GATE=GATE.with_name('merchant-gateway-native-125.cjs')
ROUTE=ROOT/'agent-assist/native-shop-route.cjs'
REF='367c960e24db296622aad97669b0a983798425df'
BASE='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+REF+'/services/teyza-vps-registration/agent-assist/'
HASHES={'native-shop-route.cjs':'aa7731b8e98ecc05110e52c4086ac227684109a4','native-shop-route.test.cjs':'ec6e8cccbc2050b54d67c577afaf457229302bf5'}
def objhash(data):return hashlib.sha1(('blob '+str(len(data))+'\0').encode()+data).hexdigest()
def require(x,m):
    if not x:raise RuntimeError(m)
def patch(entry,gate):
    def exact(s,a,b):
        require(s.count(a)==1,'Merchant source anchor differs: '+a[:50]);return s.replace(a,b)
    e=entry.decode();g=gate.decode()
    e=exact(e,"require('./merchant-gateway.cjs')","require('./merchant-gateway-native-125.cjs')")
    e=exact(e,'merchantEnabled:enabled===true,paymentsEnabled:false','merchantEnabled:enabled===true,nativeShopReady:enabled===true,paymentsEnabled:false')
    g=exact(g,"const {randomUUID}=require('node:crypto');","const {randomUUID}=require('node:crypto');\nconst {createNativeShopRoute}=require('../agent-assist/native-shop-route.cjs');")
    g=exact(g,'let window=0,total=0,inflight=0;', 'const nativeShop=createNativeShopRoute({db,enabled});\n let window=0,total=0,inflight=0;')
    g=exact(g,'   const v=await verify(h.authorization.slice(7));',"""   if(/^Bearer vps1\\.[A-Za-z0-9_-]{43}$/.test(h.authorization)){
    const raw=await req.readBytes(len);if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);
    let body;try{body=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
    if(!exact(body,['action','data'])||typeof body.action!=='string')return deny(400);
    return nativeShop({bearer:h.authorization.slice(7),action:body.action,data:body.data});
   }
   const v=await verify(h.authorization.slice(7));""")
    return e.encode(),g.encode()
def main():
    a=argparse.ArgumentParser();a.add_argument('mode',choices=['preflight','install','verify']);args=a.parse_args()
    require(os.geteuid()==0,'Root required')
    st=HELPER.lstat();require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022 and objhash(HELPER.read_bytes())==HELPER_HASH,'Pinned payment helper differs')
    spec=importlib.util.spec_from_file_location('payment_helpers',HELPER);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    def prop(k):return m.prop(SERVICE,k)
    def health():return json.loads(m.run(['curl','--disable','--noproxy','*','-fsS','--max-time','6','http://127.0.0.1:18791/api/commerce/v1/health']))
    def denied():
        return m.run(['curl','--disable','--noproxy','*','-sS','--max-time','8','-o','/dev/null','-w','%{http_code}','-X','POST','-H','Content-Type: application/json','-H','Authorization: Bearer vps1.'+'0'*43,'--data','{"action":"merchant_products","data":{}}','http://127.0.0.1:18791/api/commerce/v1'])==b'401'
    def process(entry,source):
        pid=prop('MainPID');require(pid.isdigit() and int(pid)>1,'Merchant main process unavailable')
        proc=Path('/proc',pid);cmd=proc.joinpath('cmdline').read_bytes().rstrip(b'\0').split(b'\0')
        require(len(cmd)==2 and cmd[1]==str(entry).encode(),'Unexpected merchant command line')
        node=cmd[0].decode();require(re.fullmatch(r'/[A-Za-z0-9_./-]+/node(?:js)?',node) and Path(node).resolve()==proc.joinpath('exe').resolve(),'Unexpected merchant executable')
        listener=m.run(['ss','-H','-ltnp','sport = :18791']).decode()
        require(len(listener.splitlines())==1 and re.search(r'\bpid='+pid+r'[,)]',listener),'Merchant listener differs')
        require(proc.joinpath('root',str(entry).lstrip('/')).read_bytes()==source,'Merchant namespace source differs')
        return pid,node
    def exec_exact(node,entry):
        s=prop('ExecStart');require(s.count('argv[]=')==1 and ('path='+node+' ; argv[]='+node+' '+str(entry)+' ;') in s,'Merchant effective ExecStart differs')
    def role_probe():
        r=m.run(['runuser','-u','teyza_commerce_api','--','psql','-X','-w','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1','-c',"SELECT (teyza_registration.native_shop_catalogue(repeat('0',64),NULL,NULL,NULL)->>'status')='401' AND (teyza_registration.native_shop_orders(repeat('0',64))->>'status')='401' AND (teyza_registration.native_shop_order_update(repeat('0',64),NULL,NULL)->>'status')='401';"])
        require(r.strip()==b't','Native shop role denial failed')
    if args.mode=='verify':
        role_probe();process(NEW_ENTRY,NEW_ENTRY.read_bytes());require(health().get('nativeShopReady') is True and denied(),'Native shop runtime not ready')
        print('NATIVE_SHOP_RUNTIME_READY; NO PRODUCT ORDER OR PAYMENT CHANGE');return
    require(ROOT.resolve()==REAL and prop('User')==prop('Group')=='teyza_commerce_api' and prop('WorkingDirectory')==str(ROOT) and prop('ActiveState')=='active','Existing merchant service differs')
    for p in (REAL,REAL/'commerce'):m.safe_dir(p)
    for p,h in [(ENTRY,'1665e1ecbb7adbd115cb3e84b740f25950d3979e'),(GATE,'5b5cbc3d59378ed691eb8c199d13516700935eab')]:
        m.safe_file(p);require(objhash(p.read_bytes())==h,'Pinned merchant file differs: '+p.name)
    old=ENTRY.read_bytes();pid,node=process(ENTRY,old);exec_exact(node,ENTRY)
    require(Path('/proc',pid,'root',str(GATE).lstrip('/')).read_bytes()==GATE.read_bytes(),'Merchant gateway namespace source differs')
    for p in (NEW_ENTRY,NEW_GATE,ROUTE,DROP):require(not p.exists() and not p.is_symlink(),'Existing native shop stage; inspect first: '+p.name)
    before=health();require(before.get('merchantEnabled') is True and before.get('ok') is True,'Merchant readiness differs')
    role_probe();e,g=patch(old,GATE.read_bytes())
    with tempfile.TemporaryDirectory(prefix='teyza-shop-125-') as d:
        stage=Path(d)
        for name,h in HASHES.items():
            f=stage/name;m.run(['curl','--disable','-fsSL','--max-time','60',BASE+name,'-o',f]);require(objhash(f.read_bytes())==h,'Pinned route source mismatch')
        for n,b in [('merchant-runtime-native-125.cjs',e),('merchant-gateway-native-125.cjs',g)]: (stage/n).write_bytes(b)
        for p in stage.glob('*.cjs'):m.run(['node','--check',p])
        m.run(['node','--test',stage/'native-shop-route.test.cjs'])
        print('PASS: exact merchant source, role isolation, shop route fixtures and original health',flush=True)
        if args.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        created=[];dirs=[];changed=False
        backup=Path(tempfile.mkdtemp(prefix='teyza-shop-runtime-125-',dir='/root'));(backup/'previous-health.json').write_text(json.dumps(before))
        print('Private rollback backup:',backup,flush=True)
        try:
            for p in (ROUTE.parent,DIR):
                if not p.exists():p.mkdir(mode=0o755);p.chmod(0o755);dirs.append(p)
                else:m.safe_dir(p)
            for p,b in [(NEW_ENTRY,e),(NEW_GATE,g),(ROUTE,(stage/'native-shop-route.cjs').read_bytes()),(DROP,('[Service]\nExecStart=\nExecStart='+node+' '+str(NEW_ENTRY)+'\n').encode())]:
                m.write_new(p,b);created.append(p)
            changed=True;m.run(['systemctl','daemon-reload']);exec_exact(node,NEW_ENTRY);m.run(['systemctl','restart',SERVICE])
            def ready():
                newpid,_=process(NEW_ENTRY,e);require(newpid!=pid,'Merchant PID unchanged')
                for p in (NEW_GATE,ROUTE):require(Path('/proc',newpid,'root',str(p).lstrip('/')).read_bytes()==p.read_bytes(),'Merchant native source namespace differs')
                h=health();require(all(h.get(k)==v for k,v in before.items()) and h.get('nativeShopReady') is True and denied(),'Merchant HTTP readiness differs')
                return True
            m.wait_for(ready,'new merchant listener, original health and native denial')
            print('NATIVE_SHOP_RUNTIME_READY; NO PRODUCT ORDER OR PAYMENT CHANGE')
        except Exception:
            if changed:
                DROP.unlink(missing_ok=True);m.run(['systemctl','daemon-reload']);exec_exact(node,ENTRY);m.run(['systemctl','restart',SERVICE])
                m.wait_for(lambda:bool(process(ENTRY,old)) and all(health().get(k)==v for k,v in before.items()),'original merchant service restored')
            for p in reversed(created):p.unlink(missing_ok=True)
            for p in reversed(dirs):
                try:p.rmdir()
                except OSError:pass
            m.run(['systemctl','daemon-reload']);raise
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
