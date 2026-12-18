#!/usr/bin/env python3
"""Configure a dedicated Twilio Verify service without changing direct registration.

Only creates a service after explicit local confirmation. No SMS, payment,
Firebase account creation or application changes. Never prints credentials.
"""
import base64, json, os, re, stat, subprocess, sys, urllib.request, urllib.parse, getpass
from pathlib import Path

ROOT=Path('/etc/teyza-agent-assist')
DEST=ROOT/'twilio.json'
FIREBASE=ROOT/'firebase-auth.json'
NAME='Teyza Agent Verification'
BASE='https://verify.twilio.com/v2/Services'
KEYS=['TEYZA_TWILIO_ACCOUNT_SID','TEYZA_TWILIO_VERIFY_SERVICE_SID','TEYZA_TWILIO_API_KEY_SID','TEYZA_TWILIO_API_KEY_SECRET']
class Stop(Exception):pass
def need(ok,message):
    if not ok:raise Stop(message)
def live(unit):
    r=subprocess.run(['systemctl','show',unit,'-p','MainPID','--value'],capture_output=True,text=True,timeout=10)
    pid=r.stdout.strip()
    need(r.returncode==0 and pid.isdigit() and int(pid)>1,'Expected live Twilio service unavailable: '+unit)
    env=dict(x.split(b'=',1) for x in Path('/proc/'+pid+'/environ').read_bytes().split(b'\0') if b'=' in x)
    result=[env.get(k.encode(),b'').decode('ascii') for k in KEYS]
    need(bool(re.fullmatch('AC[0-9a-fA-F]{32}',result[0])) and bool(re.fullmatch('VA[0-9a-fA-F]{32}',result[1])) and bool(re.fullmatch('SK[0-9a-fA-F]{32}',result[2])) and bool(re.fullmatch('[A-Za-z0-9_-]{20,128}',result[3])),'Twilio credential shape mismatch: '+unit)
    return result
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None
def request(auth,url,fields=None):
    need(url==BASE or url.startswith(BASE+'?') or re.fullmatch(re.escape(BASE)+r'/VA[0-9a-fA-F]{32}',url),'Unexpected provider endpoint')
    headers={'Authorization':'Basic '+auth,'Accept':'application/json'}
    data=None
    if fields is not None:
        headers['Content-Type']='application/x-www-form-urlencoded'
        data=urllib.parse.urlencode(fields).encode()
    req=urllib.request.Request(url,headers=headers,data=data)
    try:
        with urllib.request.build_opener(NoRedirect()).open(req,timeout=20) as resp:
            raw=resp.read(250001)
            need(len(raw)<=250000,'Provider response too large')
            return json.loads(raw)
    except urllib.error.HTTPError as exc:raise Stop('Twilio metadata/API HTTP '+str(exc.code)+'; no retry') from None
    except (OSError,ValueError):raise Stop('Twilio response unconfirmed; inspect Verify console before retry') from None
def trusted_service(record,account,excluded):
    sid=record.get('sid','')
    return bool(re.fullmatch('VA[0-9a-fA-F]{32}',sid)) and sid not in excluded and record.get('account_sid')==account and record.get('friendly_name')==NAME and record.get('code_length')==6 and record.get('psd2_enabled') is False and record.get('custom_code_enabled') is False
def check_root():
    need(ROOT.is_dir() and not ROOT.is_symlink() and ROOT.stat().st_uid==0 and not ROOT.stat().st_mode&0o022,'Unexpected private configuration directory')
def secure_write(payload):
    check_root()
    if DEST.exists():
        st=DEST.lstat()
        need(stat.S_ISREG(st.st_mode) and st.st_uid==0 and st.st_nlink==1 and stat.S_IMODE(st.st_mode)==0o600,'Unexpected existing Twilio configuration permissions')
        need(json.loads(DEST.read_text())==payload,'Stored configuration differs; do not overwrite')
        return
    fd=os.open(DEST,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'w') as f:
        json.dump(payload,f);f.write('\n');f.flush();os.fsync(f.fileno())
def credential(path):
    """Accept only a locally protected service-account file for this project."""
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
        with os.fdopen(fd,'rb') as f:
            st=os.fstat(f.fileno())
            if not stat.S_ISREG(st.st_mode) or st.st_uid not in (0,int(os.environ.get('SUDO_UID','0'))) or st.st_nlink!=1 or st.st_mode&0o077 or st.st_size>65536:return None
            raw=f.read(65537)
        data=json.loads(raw)
        if not isinstance(data,dict) or data.get('type')!='service_account' or data.get('project_id')!='business-lift-3c19c' or data.get('token_uri')!='https://oauth2.googleapis.com/token':return None
        if not re.fullmatch(r'[^\s@]+@[^\s@]+\.gserviceaccount\.com',data.get('client_email','')):return None
        key=data.get('private_key','')
        if not isinstance(key,str) or not key.startswith('-----BEGIN PRIVATE KEY-----') or not key.strip().endswith('-----END PRIVATE KEY-----'):return None
        return raw
    except (OSError,ValueError,TypeError):return None
def configure_firebase():
    if FIREBASE.exists():
        need(FIREBASE.lstat().st_uid==0 and credential(FIREBASE) is not None,'Existing Firebase credential differs or is not private')
        print('AGENT_FIREBASE_KEY_PRESENT (project and file permissions verified; API access not yet tested)')
        return
    # Deliberately limited to known Teyza private service directories. Do
    # not search arbitrary user files or print key material, emails or IDs.
    roots=[ROOT,*Path('/etc').glob('teyza*'),*(p/'private' for p in Path('/opt').glob('teyza*'))]
    candidates=[]
    for root in sorted(set(roots)):
        if not root.is_dir() or root.is_symlink():continue
        for folder,dirs,files in os.walk(root,followlinks=False):
            if len(Path(folder).relative_to(root).parts)>=2:dirs[:]=[]
            dirs[:]=[d for d in dirs if d not in ('node_modules','.git','backup','backups')]
            for f in files:
                if not f.lower().endswith('.json') or not re.search('firebase|service.?account|google|credential',f,re.I):continue
                path=Path(folder)/f
                raw=credential(path)
                if raw is not None:candidates.append((path,raw))
    # A duplicate byte-for-byte configuration is not an ambiguous account.
    unique={}
    for path,raw in candidates:unique.setdefault(raw,path)
    if len(unique)==1:
        raw,path=next(iter(unique.items()))
        print('Found one protected Firebase service-account file for the existing Teyza project.')
        if input('Type USE EXISTING FIREBASE to use it for the new agent service, or Enter to skip: ').strip()!='USE EXISTING FIREBASE':
            print('AGENT_FIREBASE_KEY_NOT_CONFIGURED');return
    else:
        print('No unique protected Firebase key was found in the checked Teyza service directories.')
        name=getpass.getpass('If you already know the protected VPS JSON file path, enter it here; otherwise press Enter: ').strip()
        if not name:
            print('AGENT_FIREBASE_KEY_NOT_CONFIGURED');return
        path=Path(name)
        raw=credential(path)
        need(raw is not None,'Firebase key not a protected service-account JSON for the existing project')
        if input('Type USE EXISTING FIREBASE to confirm, or Enter to skip: ').strip()!='USE EXISTING FIREBASE':
            print('AGENT_FIREBASE_KEY_NOT_CONFIGURED');return
    fd=os.open(FIREBASE,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
    print('AGENT_FIREBASE_KEY_PRESENT (project and file permissions verified; API access not yet tested)')
def main():
    need(os.geteuid()==0 and sys.stdin.isatty(),'Run via sudo in interactive VPS terminal')
    check_root()
    account,direct,key,secret=live('teyza-public-contact.service')
    pilot=live('teyza-identity-pilot.service')
    need(pilot[0]==account,'Pilot and production Twilio accounts differ; review before configuring')
    excluded={direct,pilot[1]}
    auth=base64.b64encode((key+':'+secret).encode()).decode()
    # Verify the selected production credentials actually access their own service.
    existing=request(auth,BASE+'/'+direct)
    need(existing.get('sid')==direct and existing.get('account_sid')==account,'Production Verify service ownership mismatch')
    if pilot[1]!=direct:
        existing=request(auth,BASE+'/'+pilot[1])
        need(existing.get('sid')==pilot[1] and existing.get('account_sid')==account,'Pilot Verify ownership mismatch')
    response=request(auth,BASE+'?PageSize=100')
    need(isinstance(response.get('services'),list) and isinstance(response.get('meta'),dict) and response['meta'].get('next_page_url') is None,'Incomplete service inventory; use Twilio console instead')
    matches=[s for s in response['services'] if s.get('friendly_name')==NAME]
    need(len(matches)<=1,'More than one matching Verify service; review in console')
    if not matches:
        need(not DEST.exists() and not DEST.is_symlink(),'Stored agent configuration exists but the service is missing; review before creating')
        # Never retry an uncertain create. A later run inventories by exact name.
        print('Existing production and pilot Verify services confirmed. No dedicated agent service found.')
        print('This creates one separate six-digit Verify service in the existing Twilio account. No SMS will be sent.')
        if input('Type CREATE AGENT VERIFY to proceed, or Enter to cancel: ').strip()!='CREATE AGENT VERIFY':
            print('Cancelled. No service created.');return
        candidate=request(auth,BASE,{'FriendlyName':NAME,'CodeLength':'6'})
        need(trusted_service(candidate,account,excluded),'New service settings not confirmed; inspect console, do not retry')
        sid=candidate['sid']
    else:
        candidate=matches[0]
        need(trusted_service(candidate,account,excluded),'Existing agent service has unexpected settings or overlaps current registration')
        sid=candidate['sid']
    verified=request(auth,BASE+'/'+sid)
    need(trusted_service(verified,account,excluded),'Agent Verify service confirmation failed')
    # Never display credentials or SID. The future systemd service reads this
    # via LoadCredential; no signal or restart of the existing runtimes.
    secure_write({'accountSid':account,'serviceSid':sid,'username':key,'password':secret,'directVerifyServiceSid':direct,'pilotVerifyServiceSid':pilot[1]})
    print('AGENT_TWILIO_CONFIGURED')
    print('Existing production and pilot services unchanged. No SMS, accounts or payments created.')
    print('Private configuration saved:',DEST)
    configure_firebase()
if __name__=='__main__':
    try:main()
    except (Stop,OSError,ValueError,KeyError,subprocess.SubprocessError) as exc:
        print('STOPPED: '+(str(exc) if isinstance(exc,Stop) else 'Local configuration check failed; no private values displayed.'),file=sys.stderr);sys.exit(1)
