#!/usr/bin/env python3
"""Read-only production dependency report. No OTP, account or payment changes."""
import os,re,subprocess,json,urllib.request,base64
from pathlib import Path
def run(*cmd):
    p=subprocess.run(cmd,capture_output=True,text=True,timeout=20)
    return p.stdout.strip() if p.returncode==0 else ''
def yes(x):return 'YES' if x else 'NO'
def environment(unit):
    pid=run('systemctl','show',unit,'-p','MainPID','--value')
    if not pid.isdigit() or int(pid)<2:return {}
    try:
        return dict(x.split(b'=',1) for x in Path('/proc/'+pid+'/environ').read_bytes().split(b'\0') if b'=' in x)
    except OSError:return {}
def prop(u,k):return run('systemctl','show',u,'-p',k,'--value')
def module(u,name):
    wd=prop(u,'WorkingDirectory')
    if not wd or not Path(wd).is_dir():return False
    try:
        p=subprocess.run(['node','-e','require.resolve(process.argv[1])',name],cwd=wd,capture_output=True,timeout=5)
        return p.returncode==0
    except (OSError,subprocess.SubprocessError):return False
def main():
    if os.geteuid()!=0:raise SystemExit('Run using sudo on the VPS.')
    units=sorted(set(re.findall(r'\bteyza[-a-zA-Z0-9@_.]+\.service\b',run('systemctl','list-units','--type=service','--all','--no-pager','--plain'))))
    direct=[]
    names=[b'TEYZA_TWILIO_ACCOUNT_SID',b'TEYZA_TWILIO_VERIFY_SERVICE_SID',b'TEYZA_TWILIO_API_KEY_SID',b'TEYZA_TWILIO_API_KEY_SECRET']
    for u in units:
        e=environment(u)
        if all(e.get(k) for k in names):
            direct.append((u,e))
            print('Twilio credentials present in active runtime:',u)
        if 'registration' in u or 'evidence' in u or 'contact' in u or 'membership' in u or 'staff' in u:
            print(u,'active='+yes(prop(u,'ActiveState')=='active'),'pg='+yes(module(u,'pg')),
                  'firebase-admin='+yes(module(u,'firebase-admin')),
                  'firebase credential configured='+yes(bool(e.get(b'GOOGLE_APPLICATION_CREDENTIALS')) or bool(re.search(r'firebase',prop(u,'LoadCredential'),re.I))))
    if len(direct)==1:
        _,e=direct[0]
        sid=e[names[1]].decode('ascii')
        basic=base64.b64encode(e[names[2]]+b':'+e[names[3]]).decode('ascii')
        try:
            req=urllib.request.Request('https://verify.twilio.com/v2/Services?PageSize=100',headers={'Authorization':'Basic '+basic,'Accept':'application/json'})
            class NoRedirect(urllib.request.HTTPRedirectHandler):
                def redirect_request(self,*args,**kwargs):return None
            with urllib.request.build_opener(NoRedirect()).open(req,timeout=15) as r:data=json.loads(r.read(200000))
            services=data.get('services',[])
            matches=[x for x in services if x.get('sid')!=sid and re.search(r'teyza.*agent|agent.*teyza',str(x.get('friendly_name','')),re.I)]
            print('Separate Teyza agent Verify services:',len(matches),'(metadata only; no SMS sent)')
            print('Metadata list complete:',yes(not data.get('meta',{}).get('next_page_url')))
        except Exception:print('Twilio metadata check unavailable; no SMS requested.')
    else:print('Twilio runtime binding not uniquely detected.')
    print('Private phone HMAC installed:',yes(Path('/etc/teyza-agent-assist/phone-hmac').is_file()))
    for file in ('public-evidence-runtime.cjs','public-evidence-gateway.cjs','public-contact-runtime.cjs','public-contact-gateway.cjs','real-business-attestation.cjs','real-evidence-location.cjs','owner-auth-compat.cjs'):
        p=Path('/opt/teyza-registration-live-services/services/teyza-vps-registration')/file
        if p.is_file():
            import hashlib
            print(file,hashlib.sha256(p.read_bytes()).hexdigest()[:16])
    q="""BEGIN READ ONLY;
    SELECT 'Phone bridge functions: '||count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='teyza_agent_assist' AND p.proname IN ('bound_intake','admit_verified_phone','request_activation','record_history_clearance');
    SELECT 'Approved agent profiles: '||count(*) FROM teyza_agent_assist.agent_profiles WHERE state='approved';
    SELECT 'Pending agent profiles: '||count(*) FROM teyza_agent_assist.agent_profiles WHERE state='awaiting_password_setup';
    SELECT 'Existing phone owner bindings: '||count(*) FROM teyza_agent_assist.owner_bindings;
    SELECT 'Membership eligibility query accessible: '||has_table_privilege('teyza_registration_payment','teyza_registration.member_eligible','SELECT');
    ROLLBACK;"""
    print(run('runuser','-u','postgres','--','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-c',q) or 'Database readiness query failed.')
    print('READ-ONLY CHECK COMPLETE')
if __name__=='__main__':main()
