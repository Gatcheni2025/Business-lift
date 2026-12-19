#!/usr/bin/env python3
"""Inspect Twilio and install opt-in native WhatsApp for the controlled owner pilot.
No OTP, invitation, welcome, identity, payment or full-registration enable during installation."""
import argparse,base64,hashlib,json,os,re,stat,subprocess,sys,tempfile,time
from pathlib import Path
from urllib.request import Request,build_opener,HTTPRedirectHandler,ProxyHandler
from urllib.error import HTTPError,URLError
from urllib.parse import urlsplit

ROOT='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
S='services/teyza-vps-registration/agent-assist/'
W='web/app-first/public/'
TARGET=Path('/opt/teyza-agent-native-125')
SITE=Path('/opt/teyza-agent-site-125')
CFG=Path('/etc/teyza-agent-assist/twilio.json')
SERVICE='teyza-agent-native-125.service'
PREFIX='https://teyza.co.za/api/registration/v1/agent-native/'
SENDER_ORIGIN='https://messaging.twilio.com/v2/Channels/Senders'
CONTENT='https://content.twilio.com/v1/Content'
INVITE='teyza_agent_invite_125_v1'
WELCOME='teyza_agent_verified_welcome_125_v1'
INVITE_BODY='You requested to register your business with Teyza through a field agent. Open your private registration link and enter the verification code sent to your own mobile number. Never share the code with anyone.'
WELCOME_BODY='Welcome to Teyza! Your mobile number has been verified. Return to the registration page where you entered your verification code and create your private password. Next time, use your mobile number and password to sign in. Never share your password or verification code.'
INVITE_URL='https://teyza.co.za/agent-native-owner.html#{{1}}'
SPECS={
 INVITE:{'friendly_name':INVITE,'language':'en','variables':{'1':'A'*43},'types':{'twilio/call-to-action':{'body':INVITE_BODY,'actions':[{'type':'URL','title':'Complete registration','url':INVITE_URL}]}}},
 WELCOME:{'friendly_name':WELCOME,'language':'en','types':{'twilio/text':{'body':WELCOME_BODY}}},
}
# Populated with immutable source hashes at release preparation.
TARGETS={'/opt/teyza-agent-native-125/native-registration.cjs': ('services/teyza-vps-registration/agent-assist/native-registration.cjs', 'e0cff8bb9ed49f384d2ee8931428a35a0f217a593bedd54b104af05d19174069'), '/opt/teyza-agent-native-125/twilio-verify.cjs': ('services/teyza-vps-registration/agent-assist/twilio-verify.cjs', 'b0f24c521d2d0c1ebd036d6ef42e842f88f81a5ce86a47bcf37c559e882b6a60'), '/opt/teyza-agent-native-125/native-pending-runtime.cjs': ('services/teyza-vps-registration/agent-assist/native-pending-runtime.cjs', '0cb39e7177e5c3e099b3394e0aee0249c35790923885b606c13738001f71db31'), '/opt/teyza-agent-native-125/native-whatsapp.cjs': ('services/teyza-vps-registration/agent-assist/native-whatsapp.cjs', None), '/opt/teyza-agent-site-125/agent-registration.html': ('web/app-first/public/agent-pilot-registration-whatsapp-v1.html', 'ab36035480cc3d93d0cf48410af6cb5ec839b011ebe75b40fd411b3cf5a12156'), '/opt/teyza-agent-site-125/js/agent-native-pilot-registration-evidence-v3.mjs': ('web/app-first/public/js/agent-native-pilot-registration-whatsapp-v1.mjs', '742ef15d0a3d4ac3a9973b3480d21406f48d48491ba2004d003e051409b5101c')}
PINS={'services/teyza-vps-registration/agent-assist/native-registration.cjs': 'b89daddba1d35404e6791affff8b9f1d8f09b6ccd441bdec3584dd4a42a845f1', 'services/teyza-vps-registration/agent-assist/twilio-verify.cjs': 'cc59994cb63a463df1e7c99fc1acc98d63988777f619bbe6f17cfc5dad8e9431', 'services/teyza-vps-registration/agent-assist/native-pending-runtime.cjs': 'd78933ec6bd05e39ba9bee9d517fba121fd025924de7559380ada166e7a71eec', 'services/teyza-vps-registration/agent-assist/native-whatsapp.cjs': '2e41b62f6274db5cc46d586169daf3c6746caa595b54c0015910f80de97f2336', 'web/app-first/public/agent-pilot-registration-whatsapp-v1.html': 'a2c50906c1b9389b77f8c986d651f79ad683cd71f44bd84a2f29a787994ee4d7', 'web/app-first/public/js/agent-native-pilot-registration-whatsapp-v1.mjs': '25ff13307dd50e673948db3326b4b887a276965d1a60fe5d5da5a57a24ed23a9', 'services/teyza-vps-registration/agent-assist/native-whatsapp.test.cjs': '2cefdcaf83f060bd395d7f57e7fb464209090362bc95cbc8b150b69ff6ab174f', 'services/teyza-vps-registration/agent-assist/case-contract.cjs': 'ae540977bfb2401730fe480203cf303d3478c176cf0aea27177f3067e7c7d94a'}
def req(v,m):
    if not v:raise RuntimeError(m)
def run(args,data=None,timeout=45):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    req(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def prop(k):return run(['systemctl','show',SERVICE,'-p',k,'--value']).decode().strip()
def sha(b):return hashlib.sha256(b).hexdigest()
def regular(p,private=False):
    s=p.lstat();req(stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1 and p.resolve()==p and (not s.st_mode&0o077 if private else not s.st_mode&0o022),'Unexpected protected source: '+p.name)
    return s
def credentials():
    regular(CFG,True)
    c=json.loads(CFG.read_bytes())
    req(all(re.fullmatch('VA[0-9a-fA-F]{32}',c.get(k,'')) for k in ('serviceSid','directVerifyServiceSid','pilotVerifyServiceSid')) and c['serviceSid'] not in (c['directVerifyServiceSid'],c['pilotVerifyServiceSid']),'Dedicated Verify service not confirmed')
    req(re.fullmatch('AC[0-9a-fA-F]{32}',c.get('accountSid','')) and re.fullmatch('(AC|SK)[0-9a-fA-F]{32}',c.get('username','')) and isinstance(c.get('password'),str) and bool(c['password']),'Private Twilio credentials unavailable')
    return c
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None
OPENER=build_opener(ProxyHandler({}),NoRedirect())
def provider(c,url,data=None,allow_404=False):
    u=urlsplit(url);req(u.scheme=='https' and u.hostname in ('verify.twilio.com','messaging.twilio.com','content.twilio.com') and u.port is None and not u.username and not u.password,'Unexpected provider origin')
    auth=base64.b64encode((c['username']+':'+c['password']).encode()).decode()
    request=Request(url,data=json.dumps(data).encode() if data is not None else None,headers={'Authorization':'Basic '+auth,'Accept':'application/json',**({'Content-Type':'application/json'} if data is not None else {})})
    try:
        with OPENER.open(request,timeout=18) as r:
            b=r.read(2_000_001);req(len(b)<=2_000_000,'Provider metadata too large');return json.loads(b)
    except HTTPError as e:
        if e.code==404 and allow_404:return None
        raise RuntimeError('Provider '+u.hostname+' returned HTTP '+str(e.code)+'; no automatic retry')
    except URLError:raise RuntimeError('Provider transport not confirmed; no automatic retry')
def collect(c,url,key,path):
    items=[]
    for _ in range(20):
        x=provider(c,url);req(isinstance(x.get(key),list),'Unexpected provider collection')
        items.extend(x[key]);url=x.get('meta',{}).get('next_page_url')
        if not url:return items
        u=urlsplit(url);req(u.scheme=='https' and u.hostname==path[0] and u.path==path[1],'Unexpected provider pagination')
    raise RuntimeError('Provider collection too large; narrow scope manually')
def service_metadata(c):
    x=provider(c,'https://verify.twilio.com/v2/Services/'+c['serviceSid'])
    req(x.get('sid')==c['serviceSid'] and x.get('account_sid')==c['accountSid'] and x.get('code_length')==6 and x.get('custom_code_enabled') is not True and x.get('psd2_enabled') is not True,'Dedicated six-digit Verify service not confirmed')
    print('Dedicated Verify service:',c['serviceSid'],flush=True)
def senders(c):
    a=collect(c,SENDER_ORIGIN+'?Channel=whatsapp&PageSize=50','senders',('messaging.twilio.com','/v2/Channels/Senders'))
    matched=[]
    for x in a:
        sid=x.get('sid','');sender=x.get('sender_id','')
        if not re.fullmatch('XE[0-9a-fA-F]{32}',sid) or not re.fullmatch(r'whatsapp:\+[1-9][0-9]{7,14}',sender):continue
        status=x.get('status','UNKNOWN');status=status if re.fullmatch('[A-Z:_]{1,40}',str(status)) else 'UNKNOWN'
        print('WhatsApp sender:',sid,'phone ending',sender[-4:],'status',status,flush=True)
        if status=='ONLINE':matched.append(x)
    print('Online WhatsApp senders:',len(matched),flush=True)
    return matched
def approval(c,sid):
    a=provider(c,CONTENT+'/'+sid+'/ApprovalRequests',allow_404=True)
    if a is None:return 'unsubmitted',''
    req(a.get('sid')==sid and a.get('account_sid')==c['accountSid'],'Template approval ownership differs')
    w=a.get('whatsapp') or {}
    v=w.get('status','unsubmitted');cat=w.get('category','')
    req(isinstance(v,str) and re.fullmatch('[a-z_]{1,40}',v) and isinstance(cat,str) and (not cat or re.fullmatch('[A-Za-z_]{1,40}',cat)),'Unexpected template approval state')
    return v,cat.upper()
def content_matches(name,x):
    expected=SPECS[name]
    if x.get('friendly_name')!=name or x.get('language')!='en':return False
    actual=x.get('types',{})
    if name==WELCOME:return actual==expected['types']
    t=actual.get('twilio/call-to-action') or {}
    a=t.get('actions')
    return t.get('body')==INVITE_BODY and isinstance(a,list) and len(a)==1 and a[0].get('type')=='URL' and a[0].get('title')=='Complete registration' and a[0].get('url')==INVITE_URL
def templates(c,submit=False):
    a=collect(c,CONTENT+'?PageSize=500','contents',('content.twilio.com','/v1/Content'))
    ids={}
    for name,spec in SPECS.items():
        found=[x for x in a if x.get('friendly_name')==name]
        req(len(found)<=1,'Ambiguous existing template: '+name)
        if not found:
            if not submit:
                print(name+': MISSING',flush=True);continue
            x=provider(c,CONTENT,spec)
        else:x=found[0]
        sid=x.get('sid','');req(re.fullmatch('HX[0-9a-fA-F]{32}',sid) and x.get('account_sid')==c['accountSid'] and content_matches(name,x),'Exact template source differs: '+name)
        status,category=approval(c,sid)
        if submit and status=='unsubmitted':
            response=provider(c,CONTENT+'/'+sid+'/ApprovalRequests/WhatsApp',{'name':name,'category':'UTILITY'})
            req(response.get('name')==name and response.get('category')=='UTILITY','Template submission outcome not confirmed; inspect console before retrying')
            status,category=approval(c,sid)
        print(name+':',status,category or '(no category)',flush=True)
        if status=='approved' and category=='UTILITY':ids[name]=sid
    return ids
def select_sender(a,selected):
    if selected:a=[x for x in a if x.get('sid')==selected]
    req(len(a)==1,'Select exactly one online Teyza sender; use --sender-sid if multiple')
    return a[0]
def config(c,sender_sid):
    service_metadata(c)
    s=select_sender(senders(c),sender_sid)
    ids=templates(c);req(set(ids)=={INVITE,WELCOME},'Both exact UTILITY templates must be approved before installation')
    return {'senderSid':s['sid'],'sender':s['sender_id'],'inviteContentSid':ids[INVITE],'welcomeContentSid':ids[WELCOME],'verifyWhatsAppConfirmed':True,'verifySmsFallbackConfirmed':True}
def http(url,method=None,body=None,status=False):
    args=['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','--proto','=https','-sS','--max-time','12']
    if status:args+=['-o','/dev/null','-w','%{http_code}']
    else:args+=['-f']
    if method:args+=['-X',method,'-H','Content-Type: application/json','-H','Origin: https://teyza.co.za','--data',body]
    return run(args+[url])
def gates():
    req(prop('WorkingDirectory')==str(TARGET) and prop('User')=='teyza_agent_native' and prop('ActiveState')=='active','Unexpected native service binding')
    flags=json.loads(http(PREFIX+'readiness'))
    req(flags.get('native') is True and flags.get('agentLoginEnabled') is True and flags.get('enabled') is False and flags.get('ownerLoginEnabled') is False and type(flags.get('pilotEnabled')) is bool,'Full release must remain closed')
    req(http(PREFIX+'agent_me','POST','{}',True)==b'401','Agent authentication gate differs')
    req(http(PREFIX+'owner_evidence_status','POST','{}',True)==b'401','Owner evidence gate differs')
    req(http(PREFIX+'owner_activate','POST','{}',True)==b'404','Unfinished payment route unexpectedly exposed')
    return flags
def stage(ref,tmp):
    for src,digest in PINS.items():
        data=run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','150000',ROOT+ref+'/'+src])
        req(sha(data)==digest,'Pinned source differs: '+src)
        p=tmp/src;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
    node=os.readlink('/proc/'+prop('MainPID')+'/exe')
    run([node,'--test',str(tmp/(S+'native-whatsapp.test.cjs'))])
    for src in PINS:
        if src.endswith(('.cjs','.mjs')):run([node,'--check',str(tmp/src)])
    return node
def state():
    checks=[]
    for dest,(src,old) in TARGETS.items():
        p=Path(dest)
        if not p.exists():
            req(old is None and not p.is_symlink(),'Expected source missing: '+p.name);checks.append(False);continue
        regular(p);b=p.read_bytes();h=sha(b);req(h==old or h==PINS[src],'Unexpected source: '+p.name)
        if str(p).startswith(str(SITE)+'/'):
            req(http('https://teyza.co.za/'+str(p.relative_to(SITE)))==b,'Live asset differs: '+p.name)
        checks.append(h==PINS[src])
    req(all(checks) or not any(checks),'Partially changed WhatsApp runtime')
    return all(checks)
def node_check(node,stage_dir,c):
    script="const fs=require('node:fs');const c=JSON.parse(fs.readFileSync(0,'utf8'));const {createWhatsAppNotifications}=require(process.argv[1]);(async()=>{const w=createWhatsAppNotifications({...c,config:c.whatsapp});if(!await w.preflight())process.exit(1);console.log('SENDER_AND_TEMPLATES_VERIFIED');})().catch(()=>process.exit(1));"
    req(run([node,'-e',script,str(stage_dir/(S+'native-whatsapp.cjs'))],json.dumps(c).encode(),timeout=55).strip()==b'SENDER_AND_TEMPLATES_VERIFIED','Pinned provider preflight did not pass')
def atom(p,data,mode,gid=0):
    fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.native-whatsapp-')
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.chmod(tmp,mode);os.chown(tmp,0,gid);os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def live_marker():
    pid=prop('MainPID');req(pid.isdigit() and int(pid)>1,'Native process missing')
    b=run(['journalctl','-u',SERVICE,'_PID='+pid,'--no-pager','-o','cat','-n','30'])
    return b'Native WhatsApp templates and sender verified; Verify manages SMS fallback.' in b
def main():
    os.umask(0o077)
    ap=argparse.ArgumentParser();ap.add_argument('mode',choices=('audit','submit-templates','preflight','install','verify'));ap.add_argument('--ref');ap.add_argument('--sender-sid');a=ap.parse_args()
    req(os.geteuid()==0,'Root required')
    c=credentials()
    if a.mode in ('audit','submit-templates'):
        service_metadata(c);online=senders(c)
        if a.mode=='submit-templates':
            s=select_sender(online,a.sender_sid)
            req(input('Submit two Teyza transactional templates for approval (no messages)? Type SUBMIT TEMPLATES: ').strip()=='SUBMIT TEMPLATES','Template submission not confirmed')
        templates(c,a.mode=='submit-templates')
        print('TWILIO_METADATA_CHECK_COMPLETE; NO_OTP_OR_MESSAGE_SENT; PRODUCTION_UNCHANGED');return
    req(re.fullmatch('[a-f0-9]{40}',a.ref or ''),'Immutable ref required');gates();done=state()
    if a.mode=='verify':
        req(done and c.get('whatsapp') and live_marker(),'Installed WhatsApp binding not verified')
        print('NATIVE_WHATSAPP_PROVIDER_READY; SMS_FALLBACK_CONFIGURED; LIVE_DELIVERY_TEST_PENDING; FULL_REGISTRATION_DISABLED');return
    proposed=config(c,a.sender_sid)
    if done:
        req(c.get('whatsapp')==proposed and live_marker(),'Installed configuration differs')
        print('ALREADY_INSTALLED; FULL_REGISTRATION_DISABLED');return
    req('whatsapp' not in c,'Existing WhatsApp binding differs; inspect before modifying')
    with tempfile.TemporaryDirectory(prefix='teyza-native-whatsapp-') as dirname:
        tmp=Path(dirname);node=stage(a.ref,tmp)
        updated={**c,'whatsapp':proposed};node_check(node,tmp,updated)
        print('PASS: pinned local fixtures, online WhatsApp sender, approved utility templates, dedicated Verify service, existing restricted gates',flush=True)
        if a.mode=='preflight':
            print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        print('Confirm this sender is Teyza, its approved Copy Code Authentication template is connected to the dedicated Verify service above, and SMS fallback is enabled in Verify (not a Messaging Service toggle).')
        req(input('Type ENABLE TEYZA WHATSAPP to confirm: ').strip()=='ENABLE TEYZA WHATSAPP','Verify sender/fallback not confirmed')
        req(not state() and credentials()==c,'Concurrent source/config change');gates()
        backup=Path(tempfile.mkdtemp(prefix='teyza-whatsapp-125-',dir='/root'))
        all_files=[Path(d) for d in TARGETS]+[CFG]
        meta={}
        for i,p in enumerate(all_files):
            if p.exists():
                st=regular(p,p==CFG);b=p.read_bytes();(backup/str(i)).write_bytes(b);meta[str(p)]={'backup':str(i),'mode':stat.S_IMODE(st.st_mode),'gid':st.st_gid}
            else:meta[str(p)]=None
        (backup/'metadata.json').write_text(json.dumps(meta));print('Private rollback backup:',backup,flush=True)
        stopped=False
        try:
            run(['systemctl','stop',SERVICE]);stopped=True
            for dest,(src,_) in TARGETS.items():
                m=meta[dest];atom(Path(dest),(tmp/src).read_bytes(),m['mode'] if m else 0o644,m['gid'] if m else 0)
            atom(CFG,json.dumps(updated).encode()+b'\n',meta[str(CFG)]['mode'],meta[str(CFG)]['gid'])
            run(['systemctl','start',SERVICE],timeout=90);stopped=False
            for _ in range(45):
                try:
                    gates()
                    if state() and live_marker():break
                except Exception:pass
                time.sleep(1)
            else:raise RuntimeError('WhatsApp readiness not confirmed in live runtime')
            print('NATIVE_WHATSAPP_PROVIDER_READY; SMS_FALLBACK_CONFIGURED; LIVE_DELIVERY_TEST_PENDING; FULL_REGISTRATION_DISABLED',flush=True)
        except Exception:
            try:
                if not stopped:run(['systemctl','stop',SERVICE])
                for p in all_files:
                    m=meta[str(p)]
                    if m is None:p.unlink(missing_ok=True)
                    else:atom(p,(backup/m['backup']).read_bytes(),m['mode'],m['gid'])
                run(['systemctl','start',SERVICE],timeout=90)
                print('PREVIOUS_SMS_RUNTIME_RESTORED',flush=True)
            except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
            raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
