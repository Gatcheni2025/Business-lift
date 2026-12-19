#!/usr/bin/env python3
"""Enable a two-hour, explicitly bound native owner OTP/password test.
No real customer approval, evidence submission, payment or Google Cloud.
"""
import argparse,getpass,hashlib,hmac,json,os,re,runpy,shutil,stat,subprocess,sys,tempfile,time
from pathlib import Path
BASE_REF='a556a4f35e5608024cbdf19602d266c11c8491ec'
BASE_BLOB='bac0a2600f65f6c793fd96f771432c23d642211e'
ROOT='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
S='services/teyza-vps-registration/agent-assist/'
W='web/app-first/public/'
CONFIG=Path('/etc/teyza-agent-assist/owner-pilot.json')
DROP=Path('/etc/systemd/system/teyza-agent-native-125.service.d/60-owner-pilot.conf')
BACKUP=Path('/root/teyza-owner-pilot-125-rollback')
NAMES=['native-owner-pilot-gate.cjs','native-owner-pilot-ingress.cjs','native-owner-pilot-main.cjs']
ACTIONS=('readiness','agent_setup','agent_login','agent_me','agent_logout','agent_list','create','owner_otp','owner_password_setup','owner_password_login','owner_login_otp_start','owner_login_otp_confirm','owner_status','owner_logout')
EXTRA={'agent-native-owner.html':W+'agent-pilot-owner.html','js/agent-native-pilot-registration.mjs':W+'js/agent-native-pilot-registration.mjs','js/agent-native-pilot-owner.mjs':W+'js/agent-native-pilot-owner.mjs'}
FLAGS={'schema':1,'native':True,'agentLoginEnabled':True,'enabled':False,'ownerLoginEnabled':False}
PINS={'services/teyza-vps-registration/agent-assist/native-owner-pilot-gate.cjs': '00122699dc2b7a84747beb49deed89be906bd48c31fd1329b0fb83bbfd79754b', 'services/teyza-vps-registration/agent-assist/native-owner-pilot-ingress.cjs': '273e68984efd5484b56726d123182e8b59c94ece744302f56b1d19cce97cb33d', 'services/teyza-vps-registration/agent-assist/native-owner-pilot-main.cjs': '89ab4f2b609344c326a398b4300a6898dff464bd26d3a233be7b91f05a475dfd', 'services/teyza-vps-registration/agent-assist/native-owner-pilot-gate.sql': 'a3821b1256260987f88ea69f07d4c2cf40bab658d9b8615227aaf3cdb12ab063', 'services/teyza-vps-registration/agent-assist/native-owner-pilot-gate.test.cjs': '6e4614ab6a432868b8ecdc16c8a7dbfbf7158763bbcdd2b45cf3d59aa921d66e', 'web/app-first/public/agent-pilot-registration.html': '8bb4f5b6e0ced9fe2a5ff6bc2afc98885cf9b22cf1c90795093315bbed1f0c53', 'web/app-first/public/agent-pilot-owner.html': 'a35735466b360b9f7732194b290ef7eb1a7639bb517d16a7bcf80a1b23c7ce27', 'web/app-first/public/js/agent-native-pilot-registration.mjs': 'ccb82038474bf3b1cf89f0c8b7668a20341273545152205c62673f880a9a8632', 'web/app-first/public/js/agent-native-pilot-owner.mjs': 'ee073e681e3fcdfcba45d0de2014ebcb19ca28f2bfcd87815d2502be4e76be91'}
def req(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=75):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def fetch(ref,path):
    return run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','150000',ROOT+ref+'/'+path])
def sql(s):
    return run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],s.encode()).decode().strip()
def base(stage):
    p=stage/'base.py';p.write_bytes(fetch(BASE_REF,'tools/vps-deployment/install-native-agent-ingress-125.py'))
    req(run(['git','hash-object',str(p)]).decode().strip()==BASE_BLOB,'Pinned ingress baseline differs')
    return runpy.run_path(str(p))
def get_files(ref,stage):
    for name,expected in PINS.items():
        data=fetch(ref,name);req(hashlib.sha256(data).hexdigest()==expected,'Pinned source differs: '+name)
        p=stage/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
def state(m,expect_pilot):
    req(m['prop']('ActiveState')=='active','Native runtime inactive')
    prefix=m['PREFIX']
    code,mime,body=m['http_probe']('https://teyza.co.za'+prefix+'readiness',True)
    req(code==200 and mime.startswith('application/json'),'Public native readiness unavailable')
    flags=json.loads(body)
    req(all(flags.get(k)==v for k,v in FLAGS.items()),'Full public registration must remain disabled')
    if expect_pilot:req(flags.get('pilotEnabled') is True,'Restricted test gate not active')
    else:req(flags.get('pilotEnabled') is not True,'Restricted test unexpectedly active')
    req(m['curl']('http://127.0.0.1:18426'+prefix+'readiness',status=True)==b'403','Proxy secret guard failed')
    req(m['curl']('https://teyza.co.za'+prefix+'agent_me',True,'POST','{}',status=True)==b'401','Unauthenticated agent access did not deny')
    if expect_pilot:
        for action in ('agent_list','create','owner_status','owner_password_setup'):
            code=m['curl']('https://teyza.co.za'+prefix+action,True,'POST','{}',status=True)
            req(code==b'401','Unauthenticated restricted action did not deny: '+action)
        req(m['curl']('https://teyza.co.za'+prefix+'owner_otp',True,'POST','{}',status=True)==b'404','Unbound invitation did not deny')
        req(m['curl']('https://teyza.co.za'+prefix+'owner_login_otp_start',True,'POST','{"mobile":"invalid"}',status=True)==b'403','Unapproved mobile did not deny')
        req(m['curl']('https://teyza.co.za'+prefix+'create',True,'POST','{}','https://example.invalid',True)==b'403','Foreign origin did not deny')
    for action in ('owner_activate','evidence_upload','payment'):
        req(m['curl']('https://teyza.co.za'+prefix+action,True,'POST','{}',status=True)==b'404','Unfinished route exposed: '+action)
def original(m):
    req(not any(p.exists() or p.is_symlink() for p in (CONFIG,DROP,BACKUP)),'Existing pilot or rollback directory; inspect or disable first')
    m['verify_public']()
    req(m['digest'](m['ENTRY'])=='70fec9523529f19efce916d2a313ba11a44533b1f3955d7611bfc6b7db1c54fd','Existing native entrypoint differs')
    key=m['SECRET'].read_text().strip()
    req(m['INCLUDE'].read_bytes()==m['render_include'](key),'Exact installed ingress location binding differs')
    req(all(not (m['TARGET']/n).exists() for n in NAMES) and all(not (m['SITE']/n).exists() for n in EXTRA),'Partial pilot files detected')
    req(sql("SELECT (to_regprocedure('teyza_agent_assist.native_pilot_case_matches(text,text,text)') IS NULL AND to_regprocedure('teyza_agent_assist.native_pilot_otp_matches(text,text)') IS NULL)::text;")=='true','Pilot functions already exist')
    return key
def selected_agent():
    data=sql("""SELECT coalesce(jsonb_agg(jsonb_build_object('uid',auth_uid,'phoneHash',phone_hash)),'[]'::jsonb)
FROM teyza_agent_assist.agent_profiles WHERE name='Testing Ndlovu' AND state='approved' AND teyza_agent_assist.native_agent_eligible(auth_uid);""")
    a=json.loads(data)
    req(len(a)==1 and re.fullmatch(r'teyza-native-agent-[0-9a-f-]{36}',a[0].get('uid','')) and re.fullmatch(r'[a-f0-9]{64}',a[0].get('phoneHash','')),'Exactly one approved test agent named Testing Ndlovu required')
    return a[0]
def migration(stage,commit):
    data=(stage/(S+'native-owner-pilot-gate.sql')).read_text()
    req(data.count('COMMIT;')==1 and data.rstrip().endswith('COMMIT;'),'Unexpected migration transaction')
    checks="""
SET LOCAL ROLE teyza_agent_native;
SELECT (NOT teyza_agent_assist.native_pilot_case_matches(repeat('0',64),'invalid',repeat('0',64)) AND NOT teyza_agent_assist.native_pilot_otp_matches(repeat('0',64),repeat('0',64)))::text;
RESET ROLE;
"""
    req(sql(data.replace('COMMIT;',checks+('COMMIT;' if commit else 'ROLLBACK;')))=='true','Restricted pilot role fixture failed')
def render(m,key):
    fn=m['render_include'];g=fn.__globals__
    g['STATIC']={**g['STATIC'],'agent-native-owner.html':'text/html','js/agent-native-pilot-registration.mjs':'application/javascript','js/agent-native-pilot-owner.mjs':'application/javascript'}
    g['ACTIONS']=ACTIONS
    return fn(key).replace(b'location = /agent-registration.html {\n',b'location = /agent-registration.html {\n  add_header Permissions-Policy "geolocation=(self), camera=(), microphone=()" always;\n',1)
def drop_functions():
    sql('BEGIN; DROP FUNCTION IF EXISTS teyza_agent_assist.native_pilot_case_matches(text,text,text); DROP FUNCTION IF EXISTS teyza_agent_assist.native_pilot_otp_matches(text,text); COMMIT;')
def restore(m,drop_sql=True):
    req(BACKUP.is_dir() and not BACKUP.is_symlink() and BACKUP.stat().st_uid==0,'Private rollback backup missing')
    for dest,name,mode in [(m['ENTRY'],'native-agent-main.cjs',0o644),(m['INCLUDE'],'ingress.conf',0o600),(m['SITE']/'agent-registration.html','agent-registration.html',0o644)]:
        m['atom'](dest,(BACKUP/name).read_bytes(),mode)
    DROP.unlink(missing_ok=True);CONFIG.unlink(missing_ok=True)
    for n in NAMES:(m['TARGET']/n).unlink(missing_ok=True)
    for n in EXTRA:(m['SITE']/n).unlink(missing_ok=True)
    run(['nginx','-t']);run(['systemctl','daemon-reload']);run(['systemctl','restart',m['SERVICE']]);run(['systemctl','reload','nginx'])
    for _ in range(30):
        try:
            state(m,False);break
        except Exception:time.sleep(1)
    else:raise RuntimeError('Agent-only rollback not confirmed')
    if drop_sql:drop_functions()
    print('AGENT_ONLY_RESTORED; CONTROLLED_OWNER_TEST_CLOSED; NO_OWNER_DATA_DELETED',flush=True)
def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser();parser.add_argument('mode',choices=('preflight','install','verify','disable'));parser.add_argument('--ref',required=True)
    a=parser.parse_args();req(os.geteuid()==0 and re.fullmatch(r'[a-f0-9]{40}',a.ref),'Root and immutable ref required')
    with tempfile.TemporaryDirectory(prefix='teyza-owner-pilot-125-') as d:
        stage=Path(d);m=base(stage)
        if a.mode=='disable':restore(m);return
        if a.mode=='verify':
            state(m,True)
            print('CONTROLLED_OWNER_PILOT_READY; FULL_REGISTRATION_DISABLED; LIVE_OTP_TEST_PENDING');return
        key=original(m);agent=selected_agent()
        get_files(a.ref,stage)
        node=Path(os.readlink('/proc/'+m['prop']('MainPID')+'/exe'));req(node.is_file(),'Node runtime missing')
        for n in ('case-contract.cjs','native-http.cjs'):
            shutil.copyfile(m['TARGET']/n,stage/S/n)
        run([str(node),'--test',str(stage/S/'native-owner-pilot-gate.test.cjs')])
        for n in NAMES:run([str(node),'--check',str(stage/S/n)])
        for n in [W+'js/agent-native-pilot-registration.mjs',W+'js/agent-native-pilot-owner.mjs']:run([str(node),'--check',str(stage/n)])
        migration(stage,False)
        print('PASS: verified test agent, exact ingress, restricted test fixtures, schema rollback, full release closed',flush=True)
        if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        req(getpass.getpass('Type ENABLE ONE OWNER TEST to confirm consent and the two-hour window: ').strip()=='ENABLE ONE OWNER TEST','Test not authorised')
        mobile=getpass.getpass('Consenting TEST OWNER mobile (not the agent mobile; hidden): ').strip()
        mobile=re.sub(r'[ ()-]','',mobile)
        if re.fullmatch(r'0[0-9]{9}',mobile):mobile='+27'+mobile[1:]
        req(re.fullmatch(r'\+27[1-9][0-9]{8}',mobile),'Invalid South African owner mobile')
        secret=Path('/etc/teyza-agent-assist/phone-hmac').read_text().strip()
        req(re.fullmatch(r'[a-f0-9]{64}',secret),'Existing private phone hash key differs')
        phone_hash=hmac.new(secret.encode(),mobile.encode(),hashlib.sha256).hexdigest()
        req(not hmac.compare_digest(phone_hash,agent['phoneHash']),'Test owner must use a different mobile number than agent')
        req(phone_hash!='' and re.fullmatch(r'[a-f0-9]{64}',phone_hash),'Invalid test binding')
        config={'agentUid':agent['uid'],'phoneHash':phone_hash,'expiresAt':int(time.time()*1000)+7200000}
        req(m['prop']('ActiveState')=='active' and m['INCLUDE'].read_bytes()==m['render_include'](key),'Concurrent ingress change')
        updated=render(m,key)
        BACKUP.mkdir(mode=0o700)
        for src,name in [(m['ENTRY'],'native-agent-main.cjs'),(m['INCLUDE'],'ingress.conf'),(m['SITE']/'agent-registration.html','agent-registration.html')]:
            shutil.copy2(src,BACKUP/name);(BACKUP/name).chmod(0o600)
        committed=False
        try:
            migration(stage,True);committed=True
            m['atom'](CONFIG,json.dumps(config).encode()+b'\n',0o600)
            m['atom'](DROP,b'[Service]\nEnvironment=TEYZA_NATIVE_PENDING_PILOT=restricted-owner-test\nLoadCredential=owner-pilot.json:/etc/teyza-agent-assist/owner-pilot.json\n',0o644)
            for n in NAMES:m['atom'](m['TARGET']/n,(stage/S/n).read_bytes(),0o644)
            m['atom'](m['ENTRY'],(stage/S/'native-owner-pilot-main.cjs').read_bytes(),0o644)
            for dest,src in EXTRA.items():m['atom'](m['SITE']/dest,(stage/src).read_bytes(),0o644)
            m['atom'](m['SITE']/'agent-registration.html',(stage/W/'agent-pilot-registration.html').read_bytes(),0o644)
            m['atom'](m['INCLUDE'],updated,0o600)
            run(['nginx','-t']);run(['systemctl','daemon-reload']);run(['systemctl','restart',m['SERVICE']]);run(['systemctl','reload','nginx'])
            for _ in range(30):
                try:
                    state(m,True)
                    for n in ('agent-registration.html',*EXTRA):req(m['curl']('https://teyza.co.za/'+n,True)==(m['SITE']/n).read_bytes(),'Published pilot asset differs')
                    break
                except Exception:time.sleep(1)
            else:raise RuntimeError('Protected owner test readiness not confirmed')
            print('CONTROLLED_OWNER_PILOT_READY; FULL_REGISTRATION_DISABLED; LIVE_OTP_TEST_PENDING; NO_EMAIL_SMS_OR_PAYMENT_SENT',flush=True)
        except Exception:
            try:restore(m,committed)
            except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
            raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
