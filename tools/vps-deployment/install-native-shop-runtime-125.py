#!/usr/bin/env python3
"""Wrap the actual approved-location/card merchant handler for native sellers.
Preserve the existing card runtime and listing-chat gateway."""
import argparse,hashlib,importlib.util,json,os,re,stat,sys,tempfile
from pathlib import Path
HELPER=Path('/root/teyza-commerce-runtime-125.py')
HELPER_HASH='f43bbd88f7c1f732744db0fa15acb282305dda1a'
ROOT=Path('/opt/teyza-commerce/current')
REAL=Path('/opt/teyza-commerce/35e8a5a0ab40263da010e6b50c4ca36b41fd1d72')
SERVICE='teyza-commerce.service'
DIR=Path('/etc/systemd/system')/(SERVICE+'.d')
DROP=DIR/'zz-native-shop-125.conf'
ACTIVE_ENTRY=Path('/opt/teyza-approved-location/approved-location-entry.cjs')
ENTRY_OVERLAY=Path('/opt/teyza-shopper-card-runtime/production-card-location-entry.cjs')
ENTRY_HASH='beedee200fe7290e2e76962996f54a78fd0b96dc'
GATE=REAL/'commerce/merchant-gateway.cjs'
GATE_OVERLAY=Path('/opt/teyza-listing-chat/merchant-gateway.cjs')
NEW_ENTRY=ENTRY_OVERLAY.parent/'production-card-location-native-125.cjs'
INGRESS=REAL/'agent-assist/native-shop-ingress.cjs'
CARD_RUNTIME=ENTRY_OVERLAY.parent/'production-card-merchant-runtime.cjs'
GATE_HASH='94af1906e2652123d5c52babddcfa44e0c028c7f'
ROUTE=REAL/'agent-assist/native-shop-route.cjs'
BASE='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
HASHES={'native-shop-route.cjs':'aa7731b8e98ecc05110e52c4086ac227684109a4','native-shop-route.test.cjs':'ec6e8cccbc2050b54d67c577afaf457229302bf5','native-shop-ingress.cjs':'a6aafb83a59d7d2f53226bca174a32b74351d1aa','native-shop-ingress.test.cjs':'70b6339cfb938d142e0861b6282950cc33c9974d'}
def objhash(data):return hashlib.sha1(('blob '+str(len(data))+'\0').encode()+data).hexdigest()
def require(x,m):
    if not x:raise RuntimeError(m)
def patch(entry):
    s=entry.decode()
    anchor='const merchant=createRuntime({db,verify,enabled:true});'
    require(s.count(anchor)==1,'Live card merchant handler anchor differs')
    require(str(CARD_RUNTIME) in s and 'other:createLocationHandler({db,verify,merchant})' in s,'Live approved-location/card routing differs')
    return s.replace(anchor,"const existingMerchant=createRuntime({db,verify,enabled:true});\n  const {createNativeShopIngress}=require("+json.dumps(str(INGRESS))+");\n  const merchant=createNativeShopIngress({db,merchant:existingMerchant});").encode()
def main():
    a=argparse.ArgumentParser();a.add_argument('mode',choices=['preflight','install','verify']);a.add_argument('--ref',required=True);args=a.parse_args()
    require(re.fullmatch('[0-9a-f]{40}',args.ref),'Immutable source ref required')
    require(os.geteuid()==0,'Root required')
    st=HELPER.lstat();require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022 and objhash(HELPER.read_bytes())==HELPER_HASH,'Pinned payment helper differs')
    spec=importlib.util.spec_from_file_location('payment_helpers',HELPER);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    def prop(k):return m.prop(SERVICE,k)
    def health():return json.loads(m.run(['curl','--disable','--noproxy','*','-fsS','--max-time','6','http://127.0.0.1:18791/api/commerce/v1/health']))
    def denied():
        body=m.run(['curl','--disable','--noproxy','*','-sS','--max-time','8','-w','\n%{http_code}','-X','POST','-H','Content-Type: application/json','-H','Authorization: Bearer vps1.'+'0'*43,'--data','{"action":"merchant_products","data":{}}','http://127.0.0.1:18791/api/commerce/v1'])
        raw,status=body.rsplit(b'\n',1)
        expected=status==b'401' and json.loads(raw)=={'ok':False,'schema':1,'error':'Shop request unavailable.'}
        if not expected:print('Native denial HTTP:',status.decode(errors='replace'),'schema:',json.loads(raw).get('schema'),flush=True)
        return expected
    def process(entry):
        pid=prop('MainPID');require(pid.isdigit() and int(pid)>1,'Merchant main process unavailable')
        proc=Path('/proc',pid);cmd=proc.joinpath('cmdline').read_bytes().rstrip(b'\0').split(b'\0')
        require(len(cmd)==2 and cmd[1]==str(ACTIVE_ENTRY).encode(),'Unexpected approved-location merchant command line')
        node=cmd[0].decode();require(re.fullmatch(r'/[A-Za-z0-9_./-]+/node(?:js)?',node) and Path(node).resolve()==proc.joinpath('exe').resolve(),'Unexpected merchant executable')
        listener=m.run(['ss','-H','-ltnp','sport = :18791']).decode()
        require(len(listener.splitlines())==1 and re.search(r'\bpid='+pid+r'[,)]',listener),'Merchant listener differs')
        require(proc.joinpath('root',str(ACTIVE_ENTRY).lstrip('/')).read_bytes()==entry,'Live approved-location/card entry differs')
        require(objhash(proc.joinpath('root',str(GATE).lstrip('/')).read_bytes())==GATE_HASH,'Merchant gateway namespace source differs')
        require(proc.joinpath('root',str(CARD_RUNTIME).lstrip('/')).read_bytes()==CARD_RUNTIME.read_bytes(),'Card runtime namespace differs')
        return pid,node
    def role_probe():
        r=m.run(['runuser','-u','teyza_commerce_api','--','psql','-X','-w','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1','-c',"SELECT (teyza_registration.native_shop_catalogue(repeat('0',64),NULL,NULL,NULL)->>'status')='401' AND (teyza_registration.native_shop_orders(repeat('0',64))->>'status')='401' AND (teyza_registration.native_shop_order_update(repeat('0',64),NULL,NULL)->>'status')='401';"])
        require(r.strip()==b't','Native shop role denial failed')
    def bind(src,dst):return str(src)+':'+str(dst)+':rbind'
    def bindings(entry):
        expected={bind(GATE_OVERLAY,GATE),bind(entry,ACTIVE_ENTRY)}
        actual=prop('BindReadOnlyPaths').split()
        require(set(actual)==expected and len(actual)==2 and not prop('BindPaths'),'Merchant bind overlay differs')
    if args.mode=='verify':
        role_probe();bindings(NEW_ENTRY);process(NEW_ENTRY.read_bytes());require(health().get('ok') is True and denied(),'Native shop runtime not ready')
        print('NATIVE_SHOP_RUNTIME_READY; NO PRODUCT ORDER OR PAYMENT CHANGE');return
    require(ROOT.resolve()==REAL and prop('User')==prop('Group')=='teyza_commerce_api' and prop('WorkingDirectory')==str(ROOT) and prop('ActiveState')=='active','Existing merchant service differs')
    for p in (REAL,REAL/'commerce',GATE_OVERLAY.parent,ENTRY_OVERLAY.parent):m.safe_dir(p)
    for p in (GATE_OVERLAY,ENTRY_OVERLAY,GATE,CARD_RUNTIME):m.safe_file(p)
    require(objhash(ENTRY_OVERLAY.read_bytes())==ENTRY_HASH and objhash(GATE.read_bytes())=='5b5cbc3d59378ed691eb8c199d13516700935eab','Pinned approved-location/card entry or base gateway differs')
    bindings(ENTRY_OVERLAY)
    old=ENTRY_OVERLAY.read_bytes();pid,node=process(old)
    require(objhash(GATE_OVERLAY.read_bytes())==GATE_HASH,'Pinned listing-chat gateway differs')
    print('Live shopper-card runtime blob:',objhash(CARD_RUNTIME.read_bytes()),flush=True)
    for p in (NEW_ENTRY,ROUTE,INGRESS,DROP):require(not p.exists() and not p.is_symlink(),'Existing native shop stage; inspect first: '+p.name)
    before=health();require(before.get('ok') is True,'Merchant readiness differs')
    role_probe();g=patch(old)
    with tempfile.TemporaryDirectory(prefix='teyza-shop-125-') as d:
        stage=Path(d)
        for name,h in HASHES.items():
            f=stage/name;m.run(['curl','--disable','-fsSL','--max-time','60',BASE+args.ref+'/services/teyza-vps-registration/agent-assist/'+name,'-o',f]);require(objhash(f.read_bytes())==h,'Pinned route source mismatch')
        (stage/'production-card-location-native-125.cjs').write_bytes(g)
        for p in stage.glob('*.cjs'):m.run(['node','--check',p])
        m.run(['node','--test',stage/'native-shop-route.test.cjs',stage/'native-shop-ingress.test.cjs'])
        print('PASS: actual card/location handler anchor, preserved listing-chat gateway, role denial and ingress fixtures',flush=True)
        if args.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        created=[];dirs=[];changed=False
        backup=Path(tempfile.mkdtemp(prefix='teyza-shop-runtime-125-',dir='/root'))
        (backup/'previous-health.json').write_text(json.dumps(before));(backup/'original-card-location-entry.cjs').write_bytes(old)
        print('Private rollback backup:',backup,flush=True)
        require(ENTRY_OVERLAY.read_bytes()==old and process(old)[0]==pid,'Live merchant changed during preflight')
        try:
            for p in (ROUTE.parent,DIR):
                if not p.exists():p.mkdir(mode=0o755);p.chmod(0o755);dirs.append(p)
                else:m.safe_dir(p)
            # Replace only the location entry bind. Keep the listing-chat gateway intact.
            drop=('[Service]\nBindReadOnlyPaths=\nBindReadOnlyPaths='+bind(GATE_OVERLAY,GATE)+' '+bind(NEW_ENTRY,ACTIVE_ENTRY)+'\n').encode()
            for p,b in [(NEW_ENTRY,g),(ROUTE,(stage/'native-shop-route.cjs').read_bytes()),(INGRESS,(stage/'native-shop-ingress.cjs').read_bytes()),(DROP,drop)]:
                m.write_new(p,b);created.append(p)
            changed=True;m.run(['systemctl','daemon-reload']);bindings(NEW_ENTRY);m.run(['systemctl','restart',SERVICE])
            def ready():
                newpid,_=process(g);require(newpid!=pid,'Merchant PID unchanged')
                require(Path('/proc',newpid,'root',str(ROUTE).lstrip('/')).read_bytes()==ROUTE.read_bytes(),'Native route namespace source differs')
                h=health();require(all(h.get(k)==v for k,v in before.items()),'Original merchant health differs');require(denied(),'Native shop HTTP denial differs')
                return True
            m.wait_for(ready,'original location/card health and distinct native shop denial')
            print('NATIVE_SHOP_RUNTIME_READY; NO PRODUCT ORDER OR PAYMENT CHANGE')
        except Exception:
            if changed:
                DROP.unlink(missing_ok=True);m.run(['systemctl','daemon-reload']);bindings(ENTRY_OVERLAY);m.run(['systemctl','restart',SERVICE])
                m.wait_for(lambda:bool(process(old)) and all(health().get(k)==v for k,v in before.items()),'original merchant service restored')
            for p in reversed(created):p.unlink(missing_ok=True)
            for p in reversed(dirs):
                try:p.rmdir()
                except OSError:pass
            m.run(['systemctl','daemon-reload']);raise
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
