#!/usr/bin/env python3
"""Connect owner review only behind existing restricted pilot; no release/payment."""
import argparse, hashlib, json, os, re, stat, subprocess, tempfile, time
from pathlib import Path
ROOT='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
S='services/teyza-vps-registration/agent-assist/'
W='web/app-first/public/'
R=Path('/opt/teyza-agent-native-125')
SITE=Path('/opt/teyza-agent-site-125')
NG=Path('/etc/nginx/teyza-agent-native-125-location.conf')
SERVICE='teyza-agent-native-125.service'
URL='https://teyza.co.za'
PREFIX='/api/registration/v1/agent-native/'
ACTIONS=('owner_review_context','owner_review_submit','owner_free_final_submit')
FUNCS=('native_free_owner_review_context(text)','native_free_owner_review_submit(text,text,text,text,text,boolean,text,boolean,boolean,boolean)','native_free_final_submit(text,integer,text,boolean)')
PINS={'services/teyza-vps-registration/agent-assist/native-owner-review-route.cjs': '295f85835d6543ec4cd922aabdd0c381e90591db8ce42c128b544de924ef5659', 'services/teyza-vps-registration/agent-assist/native-owner-review-route.test.cjs': '0db6b4150601c9469ed9c1c77ba6af114d3bfe8a162d549b086aca97bdf7fd67', 'web/app-first/public/agent-pilot-owner-review-v5.html': '79fdf041e98bde6775f0ae52e48543fd82a6f2e31258f755cc23ee256d8cf930', 'web/app-first/public/js/agent-native-pilot-owner-review-v5.mjs': '02a212d3af007c0e2dafad4a2517ce7dcd4326e5b5bd6377fdab1dc3ed0e5ae5'}
BASE={
 'native-agent-main.cjs':('89ab4f2b609344c326a398b4300a6898dff464bd26d3a233be7b91f05a475dfd',),
 'native-pending-runtime.cjs':('0cb39e7177e5c3e099b3394e0aee0249c35790923885b606c13738001f71db31','d78933ec6bd05e39ba9bee9d517fba121fd025924de7559380ada166e7a71eec'),
 'native-http.cjs':('ae4e9e93b6219f13fa0b3f17e5c666dc8ccf9d10c457bb9a2cdee14e45601a42',),
 'native-owner-pilot-gate.cjs':('00122699dc2b7a84747beb49deed89be906bd48c31fd1329b0fb83bbfd79754b',),
 'native-owner-pilot-ingress.cjs':('273e68984efd5484b56726d123182e8b59c94ece744302f56b1d19cce97cb33d',),
 'agent-native-owner.html':('aed9dbc12e74aae27c90db99dab372dc4b0471b1989871428b7108e65d6ffb8f','1bb3a537e0e149866c9afa199b064c6bb3932231ed061bdefec6d1ab4459bbdc'),
 'agent-native-pilot-owner-evidence-v2.mjs':('1e6774f58ca237bac3426e8b5c6e425a0c9b0e269a555fcf6f096592dbc73e12','1d8eb512560c7e75476cac6aa7e0d2b9740f922839c71c941af645bc810a0c3f')
}
def need(ok,msg):
    if not ok: raise RuntimeError(msg)
def run(args,data=None,timeout=70):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    need(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def sha(b):return hashlib.sha256(b).hexdigest()
def prop(k):return run(['systemctl','show',SERVICE,'-p',k,'--value']).decode().strip()
def sql(q):return run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],q.encode()).decode().strip()
def get(path,post=False,origin=URL):
    a=['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-sS','--max-time','15']
    if post:a+=['-X','POST','-H','Origin: '+origin,'-H','Content-Type: application/json','--data','{}','-w','\n%{http_code}']
    else:a+=['-f']
    return run(a+[URL+path])
def regular(p):
    st=p.lstat();need(stat.S_ISREG(st.st_mode) and st.st_uid==0 and st.st_nlink==1 and p.resolve()==p and not st.st_mode&0o022,'Unexpected file protection: '+p.name)
    return stat.S_IMODE(st.st_mode)
def atom(p,b,mode):
    fd,t=tempfile.mkstemp(dir=p.parent,prefix='.native-review-')
    try:
        with os.fdopen(fd,'wb') as f:f.write(b);f.flush();os.fsync(f.fileno())
        os.chmod(t,mode);os.replace(t,p)
    finally:
        if os.path.exists(t):os.unlink(t)
def replace(b,old,new):
    need(b.count(old.encode())==1,'Unexpected reviewed patch anchor')
    return b.replace(old.encode(),new.encode())
def download(ref):
    found={}
    for p,h in PINS.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','45',ROOT+ref+'/'+p])
        need(sha(b)==h,'Pinned file differs: '+p);found[p]=b
    return found
def readiness():
    need(prop('WorkingDirectory')==str(R) and prop('User')=='teyza_agent_native' and prop('ActiveState')=='active','Unexpected native service binding')
    f=json.loads(get(PREFIX+'readiness'))
    need(f.get('agentLoginEnabled') is True and f.get('enabled') is False and f.get('ownerLoginEnabled') is False and f.get('pilotEnabled') is False,'Full registration and pilot must remain closed')
    need(get(PREFIX+'agent_me',True).endswith(b'\n401') and get(PREFIX+'owner_activate',True).endswith(b'\n404'),'Existing authentication/payment gate differs')
def grant_sql(verb='GRANT'):
    return '\n'.join(verb+' EXECUTE ON FUNCTION teyza_agent_assist.'+f+(' TO ' if verb=='GRANT' else ' FROM ')+'teyza_agent_native;' for f in FUNCS)
def grant_checks():
    return """SET LOCAL ROLE teyza_agent_native;
DO $$ BEGIN
 IF (teyza_agent_assist.native_free_owner_review_context(repeat('0',64))->>'status') IS DISTINCT FROM '401'
 OR (teyza_agent_assist.native_free_owner_review_submit(repeat('0',64),repeat('a',64),'spaza','spaza_shop','none',false,'agent-free-owner-review-v1',true,true,true)->>'status') IS DISTINCT FROM '401'
 OR (teyza_agent_assist.native_free_final_submit(repeat('0',64),1,'agent-free-listing-v1',true)->>'status') IS DISTINCT FROM '401'
 OR has_table_privilege(current_user,'teyza_agent_assist.native_free_owner_declarations','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'Owner review privilege or denial differs'; END IF;
END $$;
RESET ROLE;
"""
def verify_grants():
    sql('BEGIN;'+grant_checks()+'ROLLBACK;')
def patch_nginx(b):
    s=b.decode()
    marker='location = '+PREFIX+'agent_me {'
    need(s.count(marker)==1,'Existing ingress anchor differs')
    start=s.index(marker);end=s.index('\n}',start)+2;template=s[start:end]
    for fragment in ('proxy_pass http://127.0.0.1:18426;','proxy_set_header X-Teyza-Agent-Source $remote_addr;','proxy_set_header X-Teyza-Agent-Ingress ','limit_req zone=teyza_agent_native_125','access_log off;','client_max_body_size 8k;'):
        need(fragment in template,'Existing ingress protection differs')
    fallback='location ^~ '+PREFIX+' { return 404; }'
    need(s.count(fallback)==1 and all(PREFIX+a not in s for a in ACTIONS),'Existing owner review ingress differs')
    return s.replace(fallback,'\n\n'.join(template.replace(PREFIX+'agent_me',PREFIX+a) for a in ACTIONS)+'\n\n'+fallback).encode()
def prepare(src):
    old={};new={}
    for n,hashes in BASE.items():
        p=(SITE/'js'/n if n.endswith('.mjs') else SITE/n if n.endswith('.html') else R/n)
        mode=regular(p);b=p.read_bytes();need(sha(b) in hashes,'Unexpected installed source: '+n+' SHA256='+sha(b));old[p]=(b,mode)
    need(get('/agent-native-owner.html')==old[SITE/'agent-native-owner.html'][0],'Published owner HTML differs')
    need(get('/js/agent-native-pilot-owner-evidence-v2.mjs')==old[SITE/'js/agent-native-pilot-owner-evidence-v2.mjs'][0],'Published owner script differs')
    def change(n,fn):p=R/n;new[p]=(fn(old[p][0]),old[p][1])
    change('native-agent-main.cjs',lambda b:replace(b,'pendingPilotReady:()=>Date.now()<config.expiresAt,','pendingPilotReady:()=>Date.now()<config.expiresAt,ownerReviewReady:()=>Date.now()<config.expiresAt,'))
    def runtime(b):
        b=replace(b,'const {createNativeHttp}',"const {createOwnerReviewRoute,ownerReviewActions}=require('./native-owner-review-route.cjs');\nconst {createNativeHttp}")
        b=replace(b,'pendingPilotReady=()=>false,requestSource','pendingPilotReady=()=>false,ownerReviewReady=()=>false,requestSource')
        return replace(b,' let ownerHashBusy=0;\n const handle=async request=>{',' const review=createOwnerReviewRoute({pool,sessions,ready:()=>ready()&&ownerReviewReady()===true});\n let ownerHashBusy=0;\n const handle=async request=>{\n  if(ownerReviewActions.has(request?.action))return review(request);')
    change('native-pending-runtime.cjs',runtime)
    actions=','.join(repr(a) for a in ACTIONS)
    for n in ('native-http.cjs','native-owner-pilot-ingress.cjs','native-owner-pilot-gate.cjs'):
        change(n,lambda b:replace(b,"'owner_status','owner_logout']);","'owner_status','owner_logout',"+actions+"]);"))
    p=R/'native-owner-review-route.cjs';need(not p.exists() and not p.is_symlink(),'Review module already present');new[p]=(src[S+'native-owner-review-route.cjs'],0o644)
    p=SITE/'agent-native-owner.html';new[p]=(replace(src[W+'agent-pilot-owner-review-v5.html'],'/js/agent-native-pilot-owner-review-v5.mjs','/js/agent-native-pilot-owner-evidence-v2.mjs'),old[p][1])
    p=SITE/'js/agent-native-pilot-owner-evidence-v2.mjs';new[p]=(src[W+'js/agent-native-pilot-owner-review-v5.mjs'],old[p][1])
    old[NG]=(NG.read_bytes(),regular(NG));new[NG]=(patch_nginx(old[NG][0]),old[NG][1])
    return old,new
def validate(src,new):
    node=os.readlink('/proc/'+prop('MainPID')+'/exe')
    with tempfile.TemporaryDirectory() as d:
        root=Path(d)
        for p,(b,_) in new.items():
            if p.suffix in ('.cjs','.mjs'):
                q=root/p.name;q.write_bytes(b);run([node,'--check',str(q)])
        q=root/'native-owner-review-route.test.cjs';q.write_bytes(src[S+'native-owner-review-route.test.cjs']);run([node,'--test',str(q)])
    need(sql("SELECT bool_and(NOT has_function_privilege('teyza_agent_native',f,'EXECUTE')) FROM unnest(ARRAY["+','.join("'teyza_agent_assist."+f+"'" for f in FUNCS)+"]) f;")=='t','Review grants already present or missing')
    sql('BEGIN;'+grant_sql()+grant_checks()+'ROLLBACK;')
def installed(src):
    readiness();verify_grants()
    need((R/'native-owner-review-route.cjs').read_bytes()==src[S+'native-owner-review-route.cjs'],'Review module differs')
    need(get('/agent-native-owner.html')==replace(src[W+'agent-pilot-owner-review-v5.html'],'/js/agent-native-pilot-owner-review-v5.mjs','/js/agent-native-pilot-owner-evidence-v2.mjs'),'Owner page differs')
    need(get('/js/agent-native-pilot-owner-evidence-v2.mjs')==src[W+'js/agent-native-pilot-owner-review-v5.mjs'],'Owner script differs')
    for a in ACTIONS:
        r=get(PREFIX+a,True);need(r.endswith(b'\n503') and json.loads(r.rsplit(b'\n',1)[0]).get('schema')==1,'Expired pilot review gate differs: '+a)
        need(get(PREFIX+a,True,'https://example.invalid').endswith(b'\n403'),'Cross-origin denial failed')
def main():
    os.umask(0o077);p=argparse.ArgumentParser();p.add_argument('mode',choices=('preflight','install','verify'));p.add_argument('--ref',required=True);a=p.parse_args()
    need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and pinned ref required')
    src=download(a.ref)
    if a.mode=='verify':installed(src);print('RESTRICTED_OWNER_REVIEW_ROUTES_VERIFIED; PUBLIC_REGISTRATION_CLOSED');return
    readiness();old,new=prepare(src);validate(src,new)
    print('PASS: exact installed sources, role denial in rollback, route fixtures, closed registration',flush=True)
    if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
    backup=Path(tempfile.mkdtemp(prefix='teyza-owner-review-runtime-125-',dir='/root'))
    for i,(p,(b,mode)) in enumerate(old.items()):(backup/str(i)).write_bytes(b)
    (backup/'manifest.json').write_text(json.dumps([{'path':str(p),'mode':mode,'copy':str(i)} for i,(p,(b,mode)) in enumerate(old.items())]))
    print('Private rollback backup:',backup,flush=True)
    need(all(p.read_bytes()==b for p,(b,_) in old.items()),'Concurrent file change')
    granted=False
    try:
        sql('BEGIN;'+grant_sql()+grant_checks()+'COMMIT;');granted=True
        run(['systemctl','stop',SERVICE])
        for p,(b,mode) in new.items():atom(p,b,mode)
        run(['nginx','-t']);run(['systemctl','start',SERVICE]);run(['systemctl','reload','nginx'])
        for _ in range(30):
            try:installed(src);break
            except Exception:time.sleep(1)
        else:raise RuntimeError('Restricted live verification failed')
    except Exception:
        try:
            run(['systemctl','stop',SERVICE])
            for p,(b,mode) in old.items():atom(p,b,mode)
            (R/'native-owner-review-route.cjs').unlink(missing_ok=True)
            if granted:sql('BEGIN;'+grant_sql('REVOKE')+'COMMIT;')
            run(['nginx','-t']);run(['systemctl','start',SERVICE]);run(['systemctl','reload','nginx'])
            print('PREVIOUS_RUNTIME_RESTORED',flush=True)
        except Exception:print('ROLLBACK_REVIEW_REQUIRED',flush=True)
        raise
    print('RESTRICTED_OWNER_REVIEW_ROUTES_VERIFIED; PUBLIC_REGISTRATION_CLOSED')
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__));raise SystemExit(1)
