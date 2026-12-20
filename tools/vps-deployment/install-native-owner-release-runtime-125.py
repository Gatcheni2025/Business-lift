#!/usr/bin/env python3
"""Install the complete native owner runtime while retaining closed public and pilot gates."""
import argparse,hashlib,json,os,re,stat,subprocess,sys,tempfile,time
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
SOURCES={'native-agent-main.cjs': 'native-owner-release-main.cjs', 'native-pending-runtime.cjs': 'native-pending-runtime.cjs', 'native-registration.cjs': 'native-registration.cjs', 'native-http.cjs': 'native-http.cjs', 'native-owner-pilot-gate.cjs': 'native-owner-pilot-gate.cjs', 'native-owner-pilot-ingress.cjs': 'native-owner-pilot-ingress.cjs', 'twilio-verify.cjs': 'twilio-verify.cjs', 'native-whatsapp.cjs': 'native-whatsapp.cjs', 'native-password-ticket.cjs': 'native-password-ticket.cjs', 'native-owner-release-gate.cjs': 'native-owner-release-gate.cjs'}
WEB={'agent-registration.html': 'agent-pilot-registration-whatsapp-v1.html', 'agent-native-owner.html': 'agent-pilot-owner-review-v5.html', 'js/agent-native-pilot-registration-evidence-v3.mjs': 'js/agent-native-release-registration-v1.mjs', 'js/agent-native-pilot-owner-evidence-v2.mjs': 'js/agent-native-release-owner-v1.mjs'}
TESTS=['native-owner-release-main.test.cjs', 'native-pending-runtime.test.cjs', 'native-owner-release-gate.test.cjs', 'native-owner-pilot-gate.test.cjs', 'native-whatsapp.test.cjs', 'native-password-ticket.test.cjs', 'native-registration.test.cjs']
PINS={'services/teyza-vps-registration/agent-assist/native-owner-release-main.test.cjs': '0ee2d082210d87364167071146409ef0852e81d9', 'services/teyza-vps-registration/agent-assist/native-owner-release-main.cjs': '1783340a36bafa9cc6f97b2701e9539476b10293', 'services/teyza-vps-registration/agent-assist/native-pending-runtime.cjs': 'a20edf07f67b9e7f4ea1959346f6c0a298a02e3e', 'services/teyza-vps-registration/agent-assist/native-registration.cjs': 'bf981989def80f9654242205608e7a7c5161dd2b', 'services/teyza-vps-registration/agent-assist/native-http.cjs': 'bdd509385728b5f576a24e275eed2fb7e89f2e3e', 'services/teyza-vps-registration/agent-assist/native-owner-pilot-gate.cjs': '639c74e9c0e33045c0468f9d2177245827cb00b5', 'services/teyza-vps-registration/agent-assist/native-owner-pilot-ingress.cjs': 'd2b147923f8c4572f04ddcadcb21225280760c42', 'services/teyza-vps-registration/agent-assist/twilio-verify.cjs': '07753da1ee71cd7d246378c9dddde684e50a1695', 'services/teyza-vps-registration/agent-assist/native-whatsapp.cjs': '5a2c648a3cfda2ce38c53eb1cde99ad61a30259a', 'services/teyza-vps-registration/agent-assist/native-password-ticket.cjs': '5242c35977c14151c8840259bfd5865e3e372f61', 'services/teyza-vps-registration/agent-assist/native-owner-release-gate.cjs': 'dca92d8b843e1a9958163cd4580e6d5de5780d72', 'services/teyza-vps-registration/agent-assist/native-pending-runtime.test.cjs': '75c6aafd96820b85e4fc6ca212673bbb71844f59', 'services/teyza-vps-registration/agent-assist/native-owner-release-gate.test.cjs': '13a2370905f1874f82b6ccf8f8d09ce617db9aff', 'services/teyza-vps-registration/agent-assist/native-owner-pilot-gate.test.cjs': '16773664a78b6f3e39785b28370f772b2c309865', 'services/teyza-vps-registration/agent-assist/native-whatsapp.test.cjs': '73964e687c542b00600c1ad86fb09b2f54e337d4', 'services/teyza-vps-registration/agent-assist/native-password-ticket.test.cjs': '54fc75cced4321d57dc400e4ff8bc994772a8878', 'services/teyza-vps-registration/agent-assist/native-registration.test.cjs': '46b335d28c79d6731930e5498aa8ed5d3411a8da', 'web/app-first/public/agent-pilot-registration-whatsapp-v1.html': 'd3938fa58ce0d649574b029acf62f539edd4d5a1', 'web/app-first/public/agent-pilot-owner-review-v5.html': '3688960547842656ac095ee8d066d9fb400881fb', 'web/app-first/public/js/agent-native-release-registration-v1.mjs': '13c047da2fe0a16d6c3795fbbeb625c0770955e1', 'web/app-first/public/js/agent-native-release-owner-v1.mjs': '9a0c281fab040148890a9cbf89189e3399953a11'}
OLD={
 'native-agent-main.cjs':'fd9dc2e43cf860061edb662f0f76430b6500c242',
 'native-pending-runtime.cjs':'50a6e0f06fb3177a46eeb5e3ae0c0aec3f82ca91',
 'native-registration.cjs':'7949eccca2b42ed933d83bc29f8bcf1d4296c9cd',
 'native-http.cjs':'7e7004f1a20929a15ad6b812731a7413ff21417b',
 'native-owner-pilot-gate.cjs':'964258fbd8dfd5deba1d7424f383f5ff8a3360b8',
 'native-owner-pilot-ingress.cjs':'708c69bf0b4c3c6917b892335717d16156c714d6',
 'twilio-verify.cjs':'ccbb06683d9c8b515503e9bc7d3a6c8abc7df7b6',
 'native-whatsapp.cjs':None,'native-password-ticket.cjs':None,'native-owner-release-gate.cjs':None,
 'agent-registration.html':'91116b6146b052b2842b33beb9a92be881290877',
 'agent-native-owner.html':'973e9dce96ea8f74366d22175f0692818458e87a',
 'js/agent-native-pilot-registration-evidence-v3.mjs':'65881f7b2e8bd7f58d5009d85e2872d9c57574e3',
 'js/agent-native-pilot-owner-evidence-v2.mjs':'4935f4533c83aa057af1c92e4141849f513fd5fa'}
DEPS={'case-contract.cjs':'f9b6c644ce06b53e4a8f51cf5bfa46c7188cfbe9','native-agent-auth.cjs':'7045b0b2f4fafc1ebada56fc34b59610e51351b9','native-case-repository.cjs':'2026eb4d10e9c845cfa8e5022c4c4f1fc8d36f5a','native-owner-login.cjs':'855001c0c03f69f22d751c4ad1784c629471a376','native-owner-review-route.cjs':'90da8f80981034b7a386b6e892131aed1b8b605e','native-session.cjs':'02de11713ad02909a31ef2ad5f0dfc0d9b56d839','owner-otp-login.cjs':'58da34d575bb3d9cd62441f21e1dbed7c34060cf','owner-password.cjs':'b0a2ab6c3891ef1b3e6e16e94de7e844177e60c4'}
def need(ok,msg):
    if not ok: raise RuntimeError(msg)
def run(args,data=None,timeout=80):
    p=subprocess.run([str(a) for a in args],input=data,capture_output=True,timeout=timeout)
    need(p.returncode==0,str(args[0])+' failed ('+str(p.returncode)+')')
    return p.stdout
def obj(b):return hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()
def prop(k):return run(['systemctl','show',SERVICE,'-p',k,'--value']).decode().strip()
def regular(p):
    st=p.lstat();need(stat.S_ISREG(st.st_mode) and st.st_uid==0 and p.resolve()==p and not st.st_mode&0o022,'Unexpected file protection: '+p.name);return stat.S_IMODE(st.st_mode)
def atom(p,b,mode):
    fd,t=tempfile.mkstemp(dir=p.parent,prefix='.native-release-')
    try:
        with os.fdopen(fd,'wb') as f:f.write(b);f.flush();os.fsync(f.fileno())
        os.chmod(t,mode);os.replace(t,p)
    finally:
        if os.path.exists(t):os.unlink(t)
def get(path,post=False,origin=URL):
    a=['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-sS','--max-time','15']
    if post:a+=['-X','POST','-H','Origin: '+origin,'-H','Content-Type: application/json','--data','{}','-w','\n%{http_code}']
    else:a+=['-f']
    return run(a+[URL+path])
def closed():
    need(prop('WorkingDirectory')==str(R) and prop('User')=='teyza_agent_native' and prop('ActiveState')=='active','Unexpected native service binding')
    f=json.loads(get(PREFIX+'readiness'))
    need(f.get('native') is True and f.get('agentLoginEnabled') is True and all(f.get(k) is False for k in ('enabled','ownerLoginEnabled','pilotEnabled')),'Public registration and pilot must remain closed')
    need(get(PREFIX+'agent_me',True).endswith(b'\n401') and get(PREFIX+'owner_activate',True).endswith(b'\n404'),'Agent or payment boundary differs')
    q="SELECT NOT enabled AND NOT owner_flow_verified AND NOT whatsapp_fallback_verified AND NOT shop_verified FROM teyza_agent_assist.native_release_control WHERE singleton"
    r=run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1','-c',q])
    need(r.strip()==b't','Unexpected release control state')
    q="SELECT NOT teyza_agent_assist.native_public_release_ready() AND NOT teyza_agent_assist.native_password_ticket_matches(repeat('0',64),repeat('0',64))"
    r=run(['runuser','-u','teyza_agent_native','--','psql','-X','-w','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1','-c',q])
    need(r.strip()==b't','Owner role denial failed')
def nginx_patch(b):
    s=b.decode();marker='location = '+PREFIX+'agent_me {'
    need(s.count(marker)==1,'Existing ingress anchor differs')
    start=s.index(marker);end=s.index('\n}',start)+2;template=s[start:end]
    for fragment in ('proxy_pass http://127.0.0.1:18426;','proxy_set_header X-Teyza-Agent-Source $remote_addr;','proxy_set_header X-Teyza-Agent-Ingress ','limit_req zone=teyza_agent_native_125','access_log off;','client_max_body_size 8k;'):
        need(fragment in template,'Existing ingress protection differs')
    fallback='location ^~ '+PREFIX+' { return 404; }'
    need(s.count(fallback)==1 and PREFIX+'owner_password_ticket' not in s,'Password ingress differs')
    return s.replace(fallback,template.replace(PREFIX+'agent_me',PREFIX+'owner_password_ticket')+'\n\n'+fallback).encode()
def download(ref):
    src={}
    for path,digest in PINS.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','45',ROOT+ref+'/'+path]);need(obj(b)==digest,'Pinned source differs: '+path);src[path]=b
    return src
def targets(src):
    new={R/name:src[S+path] for name,path in SOURCES.items()}
    for name,path in WEB.items():
        b=src[W+path]
        if name=='agent-registration.html':
            b=b.replace(b'/js/agent-native-pilot-registration-whatsapp-v1.mjs',b'/js/agent-native-pilot-registration-evidence-v3.mjs').replace(b'Controlled test: capture',b'Capture').replace(b'Business approval and payment remain disabled.',b'Business listing is free after independent Admin approval. Selling is optional.').replace(b'Controlled test agent',b'Authorised field agent').replace(b'Send test owner OTP',b'Send owner OTP')
            need(b'/js/agent-native-pilot-registration-evidence-v3.mjs' in b,'Registration HTML script anchor differs')
        elif name=='agent-native-owner.html':
            b=b.replace(b'/js/agent-native-pilot-owner-review-v5.mjs',b'/js/agent-native-pilot-owner-evidence-v2.mjs')
            need(b'/js/agent-native-pilot-owner-evidence-v2.mjs' in b,'Owner HTML script anchor differs')
        new[SITE/name]=b
    return new
def verify(new):
    closed()
    for p,b in new.items():
        need(p.read_bytes()==b,'Installed source differs: '+p.name)
        if p.is_relative_to(SITE):need(get('/'+str(p.relative_to(SITE)))==b,'Published asset differs: '+p.name)
    for a in ('owner_password_ticket','owner_review_context','owner_free_final_submit'):
        need(get(PREFIX+a,True).endswith(b'\n503'),'Closed gate differs: '+a)
    need(get(PREFIX+'owner_password_ticket',True,'https://example.invalid').endswith(b'\n403'),'Cross-origin ticket denial differs')
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser();p.add_argument('mode',choices=('preflight','install','verify'));p.add_argument('--ref',required=True);a=p.parse_args()
    need(os.geteuid()==0 and re.fullmatch('[0-9a-f]{40}',a.ref),'Root and pinned ref required')
    src=download(a.ref);new=targets(src)
    if a.mode=='verify':verify(new);print('OWNER_RELEASE_RUNTIME_STAGED; REGISTRATION_CLOSED');return
    closed()
    old={}
    for name,digest in OLD.items():
        p=(R/name if name.endswith('.cjs') else SITE/name)
        if digest is None:
            need(not p.exists() and not p.is_symlink(),'Unexpected existing module: '+name);continue
        mode=regular(p);b=p.read_bytes();need(obj(b)==digest,'Unexpected installed source: '+name);old[p]=(b,mode)
    for name,digest in DEPS.items():
        p=R/name;regular(p);need(obj(p.read_bytes())==digest,'Unexpected dependency: '+name)
    p=SITE/'js/agent-native-api.mjs';regular(p);need(obj(p.read_bytes())=='2ef33cdaee0fa6e4e7f7d68e4f60ea86a07c2cf5','Owner web API differs')
    old[NG]=(NG.read_bytes(),regular(NG));new[NG]=nginx_patch(old[NG][0])
    pid=prop('MainPID');node=os.readlink('/proc/'+pid+'/exe')
    need((Path('/proc')/pid/'cmdline').read_bytes().rstrip(b'\0').split(b'\0')[-1]==str(R/'native-agent-main.cjs').encode(),'Unexpected active entry')
    env=dict(x.split(b'=',1) for x in (Path('/proc')/pid/'environ').read_bytes().split(b'\0') if b'=' in x)
    need(all(env.get(k)==v for k,v in {b'TEYZA_NATIVE_STAGE':b'loopback-only',b'TEYZA_NATIVE_AGENT_INGRESS':b'agent-only',b'TEYZA_NATIVE_PENDING_PILOT':b'restricted-owner-test'}.items()),'Actual systemd restricted pilot binding differs')
    del env
    with tempfile.TemporaryDirectory() as d:
        stage=Path(d)
        for name in DEPS:(stage/name).write_bytes((R/name).read_bytes())
        for name in SOURCES:(stage/name).write_bytes(new[R/name])
        for name in TESTS:(stage/name).write_bytes(src[S+name])
        (stage/'native-owner-release-main.cjs').write_bytes(new[R/'native-agent-main.cjs'])
        for p in stage.glob('*.cjs'):run([node,'--check',p])
        run([node,'--test',*[stage/n for n in TESTS]])
        for name in WEB:
            if name.endswith('.mjs'):
                f=stage/Path(name).name;f.write_bytes(new[SITE/name]);run([node,'--check',f])
    print('PASS: exact owner sources, closed gates, safe ingress patch, native runtime fixtures',flush=True)
    if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
    backup=Path(tempfile.mkdtemp(prefix='teyza-owner-release-125-',dir='/root'))
    for i,(p,(b,mode)) in enumerate(old.items()):(backup/str(i)).write_bytes(b)
    (backup/'manifest.json').write_text(json.dumps([{'path':str(p),'mode':mode,'copy':str(i)} for i,(p,(b,mode)) in enumerate(old.items())]))
    print('Private rollback backup:',backup,flush=True)
    need(all(p.read_bytes()==b for p,(b,_) in old.items()) and prop('MainPID')==pid,'Concurrent service or source change')
    created=[]
    try:
        run(['systemctl','stop',SERVICE])
        for p,b in new.items():
            if p not in old:need(not p.exists() and not p.is_symlink(),'New source exists: '+p.name);created.append(p)
            atom(p,b,old[p][1] if p in old else 0o644)
        run(['nginx','-t']);run(['systemctl','start',SERVICE]);run(['systemctl','reload','nginx'])
        for _ in range(30):
            try:verify(new);break
            except Exception as exc:last=exc;time.sleep(1)
        else:raise RuntimeError('Closed owner runtime verification failed: '+str(last)+'; service result='+prop('Result')+'; main exit status='+prop('ExecMainStatus'))
    except Exception:
        run(['systemctl','stop',SERVICE])
        for p,(b,mode) in old.items():atom(p,b,mode)
        for p in created:p.unlink(missing_ok=True)
        run(['nginx','-t']);run(['systemctl','start',SERVICE]);run(['systemctl','reload','nginx'])
        print('PREVIOUS_OWNER_RUNTIME_RESTORED',flush=True);raise
    print('OWNER_RELEASE_RUNTIME_STAGED; REGISTRATION_CLOSED; NO MESSAGE OR PAYMENT SENT')
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
