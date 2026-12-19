#!/usr/bin/env python3
"""Diagnose and repair the native agent Admin creation credential binding.
A mocked database and rolled-back SQL fixture are used; no account/email/SMS.
"""
import argparse, hashlib, os, re, runpy, shutil, stat, subprocess, sys, tempfile, time
from pathlib import Path

REF='ef397faf7bcdba10944f15b11fbbcf39123b5149'
BLOB='3bcaf15a08e5673de83ba96aa2c07e5b3a9a5860'
BASE='tools/vps-deployment/install-native-agent-admin-ui-125.py'
DIR_BLOB='ae196562c81356c34f1db55034aba39285713ba6'
SECRET=Path('/etc/teyza-agent-assist/phone-hmac')
DROP=Path('/etc/systemd/system/teyza-staff.service.d')
CONF=DROP/'125-native-agent-phone-credential.conf'
CREDENTIAL='teyza-agent-phone-hmac'
UNIT=b'[Service]\nLoadCredential=teyza-agent-phone-hmac:/etc/teyza-agent-assist/phone-hmac\n'
OLD="function secret(){const s=fs.readFileSync(secretFile,'utf8').trim();if(!/^[a-f0-9]{64}$/.test(s))throw fail(503);return s;}"
NEW="function secret(){const dir=process.env.CREDENTIALS_DIRECTORY;if(!dir)throw fail(503);let s;try{s=fs.readFileSync(require('node:path').join(dir,'teyza-agent-phone-hmac'),'utf8').trim();}catch{throw fail(503);}if(!/^[a-f0-9]{64}$/.test(s))throw fail(503);return s;}"
LEGACY="""  unmount=mountAgentProvisioning($('real-business-review'),{
    isCurrent:()=>g===generation&&isVerificationAdmin()&&!$('business-verification').hidden&&!$('real-business-review').hidden,
    request:(action,input)=>api('agent-management/'+(action==='admin_list_agents'?'agent-list':'agent-create'),input)
  });"""
RETIRED="  // Legacy agent form retired: use the dedicated Agents navigation panel."
MOCK=r"""
const m=require(process.argv[1]);
(async()=>{
 try{
  let writes=0;
  const handler=m.createAdminDirectory({db:{query:async(sql,args)=>{
   if(!sql.includes('admin_create_agent')||args.length!==8||!Buffer.isBuffer(args[0])||!/^[0-9a-f]{64}$/.test(args[4]))throw Error('Fixture mismatch');
   writes++;return {rows:[{response:{status:201,result:{schema:1,state:'awaiting_password_setup'}}}]};
  }}});
  const r=await handler({role:'admin',scope:'full'},'a'.repeat(64),'agent-create',{name:'Private fixture',email:'fixture@example.invalid',phone:'0710000001',province:'KwaZulu-Natal',area:'Fixture'});
  if(writes!==1||r.state!=='awaiting_password_setup')throw Error('Fixture mismatch');
  console.log('CREATE_ADAPTER_FIXTURE=PASS');
 }catch(e){const c=String(e?.code||e?.status||e?.name||'UNKNOWN');console.log('CREATE_ADAPTER_FIXTURE=FAIL:'+(/^[A-Za-z0-9_]+$/.test(c)?c:'UNKNOWN'));process.exitCode=1;}
})();
"""
def require(ok,msg):
    if not ok:raise RuntimeError(msg)
def process(args, data=None, timeout=65):
    return subprocess.run(args,input=data,capture_output=True,timeout=timeout)
def run(args,data=None,timeout=65):
    p=process(args,data,timeout);require(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')');return p.stdout
def blob(p):return run(['git','hash-object',str(p)]).decode().strip()
def patch_module(s):
    require(s.count(OLD)==1 and NEW not in s,'Unexpected Admin directory adapter source')
    return s.replace(OLD,NEW,1)
def patch_ui(s):
    require(s.count(LEGACY)==1 and RETIRED not in s and 'function nativeAgent125Open(){' in s,'Legacy duplicate form source differs')
    return s.replace(LEGACY,RETIRED,1)
def dependency(folder):
    f=folder/'base.py'
    f.write_bytes(run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','100000','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+REF+'/'+BASE]))
    require(blob(f)==BLOB,'Pinned base installer differs')
    return runpy.run_path(str(f))
def sql(s):
    r=process(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-d','teyza_staff','-f','-'],s.encode())
    if r.returncode:
        code=re.search(rb'ERROR:\s+([0-9A-Z]{5}):',r.stderr)
        raise RuntimeError('Database fixture failed; SQLSTATE '+(code.group(1).decode() if code else 'unavailable'))
    return r.stdout.decode().strip()
def database():
    print('Existing agent profiles:',sql('BEGIN READ ONLY; SELECT count(*) FROM teyza_agent_assist.agent_profiles; COMMIT;'),flush=True)
    require(sql("""
BEGIN READ ONLY;
SELECT (
 has_function_privilege('teyza_staff_app','teyza_agent_assist.admin_create_agent(bytea,uuid,text,text,text,text,text,text)','EXECUTE')
 AND has_function_privilege('teyza_staff_app','teyza_agent_assist.admin_agent_list(bytea)','EXECUTE')
 AND NOT has_table_privilege('teyza_staff_app','teyza_agent_assist.agent_profiles','INSERT')
 AND NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='teyza_agent_assist.agent_profiles'::regclass AND NOT tgisinternal)
)::text;
COMMIT;
""")=='true','Existing Agent grants or table triggers differ')
    require(sql("""
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
SET LOCAL ROLE teyza_staff_app;
SELECT (teyza_agent_assist.admin_create_agent(decode(repeat('0',64),'hex'),gen_random_uuid(),'Fixture','fixture@example.invalid',repeat('0',64),'0000','KwaZulu-Natal','Fixture')->>'status'='403')::text;
RESET ROLE;
ROLLBACK;
""")=='true','Unauthenticated creation did not deny')
    # Test the actual profile table shape using synthetic data, no trigger,
    # no email, no SMS, and a transaction that is always rolled back.
    require(sql("""
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
INSERT INTO teyza_agent_assist.agent_profiles(id,name,email,phone_hash,last4,province,area,created_by)
VALUES(gen_random_uuid(),'Private fixture','e2e-'||gen_random_uuid()::text||'@example.invalid',
 replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''),'0000','KwaZulu-Natal','Fixture',gen_random_uuid()::text)
RETURNING (state='awaiting_password_setup')::text;
ROLLBACK;
""")=='true','Agent table fixture did not return expected state')
    print('PASS: existing database grants, unauthenticated denial and rolled-back profile insertion',flush=True)
def credential_env(pid):
    entries=Path('/proc',pid,'environ').read_bytes().split(b'\x00')
    found=[x.split(b'=',1)[1].decode() for x in entries if x.startswith(b'CREDENTIALS_DIRECTORY=')]
    require(len(found)==1 and found[0]=='/run/credentials/teyza-staff.service','Dedicated staff credential directory not found')
    return found[0]
def mock(m,adapter,credential=False,namespace=True):
    pid=m['prop']('MainPID')
    prefix=['nsenter','--target',pid,'--mount','--'] if namespace else []
    args=[*prefix,'runuser','-u',m['ROLE'],'--']
    if credential:args+=['env','CREDENTIALS_DIRECTORY='+credential_env(pid)]
    r=process([*args,m['node'](),'-e',MOCK,str(adapter)])
    line=r.stdout.decode(errors='replace').strip()
    if re.fullmatch(r'CREATE_ADAPTER_FIXTURE=(?:PASS|FAIL:[A-Za-z0-9_]+)',line):return line
    return 'CREATE_ADAPTER_FIXTURE=UNAVAILABLE'
def protected_secret():
    st=SECRET.lstat()
    require(stat.S_ISREG(st.st_mode) and not SECRET.is_symlink() and st.st_uid==0 and st.st_nlink==1 and stat.S_IMODE(st.st_mode) in (0o600,0o640),'Unexpected phone HMAC ownership or permissions')
    require(re.fullmatch(r'[a-f0-9]{64}',SECRET.read_text().strip()),'Existing phone HMAC format differs')
    return SECRET.read_bytes()
def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser();parser.add_argument('mode',choices=('preflight','install','verify'));a=parser.parse_args()
    require(os.geteuid()==0,'Root required')
    with tempfile.TemporaryDirectory(prefix='teyza-agent-create-repair-125-') as f:
        stage=Path(f);m=dependency(stage);p=m['active_asset']();adapter=m['STAFF']/'agent-directory.cjs';m['protected'](adapter)
        key=protected_secret()
        base=m['expected_from_backup'](p)
        changed_ui=patch_ui(base.decode()).encode()
        current=adapter.read_bytes()
        if a.mode=='verify':
            require(NEW.encode() in current and OLD.encode() not in current and CONF.read_bytes()==UNIT and p.read_bytes()==changed_ui,'Installed repair differs')
            require(m['prop']('ActiveState')=='active','Admin service inactive')
            pid=m['prop']('MainPID');directory=credential_env(pid)
            require((Path('/proc',pid,'root')/directory.lstrip('/')/CREDENTIAL).read_bytes()==key,'Runtime phone key differs')
            require(mock(m,adapter,credential=True)=='CREATE_ADAPTER_FIXTURE=PASS','Private runtime adapter fixture did not pass')
            database();m['gate']();m['denial']()
            print('NATIVE_AGENT_CREATE_CREDENTIAL_VERIFIED; LEGACY_FORM_RETIRED; LIVE_TEST_PENDING; NO_ACCOUNT_OR_EMAIL_CREATED');return
        require(blob(adapter)==DIR_BLOB and p.read_bytes()==base,'Existing Admin adapter or active UI source differs')
        require(not CONF.exists() and not CONF.is_symlink(),'Existing credential drop-in differs')
        require(m['prop']('ActiveState')=='active','Admin service inactive')
        before=m['web_status']();gate=m['gate']();m['denial']();database()
        outside=mock(m,adapter,namespace=False);inside=mock(m,adapter)
        print('Staff user outside service:',outside,flush=True)
        print('Staff user in live mount namespace:',inside,flush=True)
        require(inside in ('CREATE_ADAPTER_FIXTURE=FAIL:EACCES','CREATE_ADAPTER_FIXTURE=FAIL:ENOENT','CREATE_ADAPTER_FIXTURE=FAIL:EPERM'),'Credential access failure not demonstrated; do not change production. Send fixture results.')
        changed_adapter=patch_module(current.decode()).encode()
        m['check_source'](changed_adapter);m['check_source'](changed_ui)
        print('PASS: credential access fault identified; exact adapter and legacy form repair validated',flush=True)
        if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        backup=Path(tempfile.mkdtemp(prefix='/root/teyza-agent-create-repair-125-'))
        shutil.copy2(adapter,backup/adapter.name);shutil.copy2(p,backup/p.name)
        print('Private rollback backup:',backup,flush=True)
        am=stat.S_IMODE(adapter.stat().st_mode);pm=stat.S_IMODE(p.stat().st_mode)
        require(adapter.read_bytes()==current and p.read_bytes()==base and not CONF.exists(),'Concurrent Admin change')
        made_dir=False
        try:
            if not DROP.exists():DROP.mkdir(mode=0o755);made_dir=True
            require(DROP.is_dir() and not DROP.is_symlink() and DROP.stat().st_uid==0 and not DROP.stat().st_mode&0o022,'Unexpected staff drop-in directory')
            m['atom'](CONF,UNIT,0o644);m['atom'](adapter,changed_adapter,am);m['atom'](p,changed_ui,pm)
            run(['systemctl','daemon-reload']);run(['systemctl','restart',m['SERVICE']])
            for _ in range(25):
                try:
                    require(m['prop']('ActiveState')=='active' and m['web_status']()==before and m['gate']()==gate,'Admin service recovery pending')
                    pid=m['prop']('MainPID');directory=credential_env(pid)
                    require((Path('/proc',pid,'root')/directory.lstrip('/')/CREDENTIAL).read_bytes()==key,'Runtime credential does not match original key')
                    require(mock(m,adapter,credential=True)=='CREATE_ADAPTER_FIXTURE=PASS','Credential adapter fixture failed')
                    m['denial']();break
                except Exception:time.sleep(1)
            else:raise RuntimeError('Admin or private credential verification not confirmed')
            print('NATIVE_AGENT_CREATE_CREDENTIAL_VERIFIED; LEGACY_FORM_RETIRED; LIVE_TEST_PENDING; NO_ACCOUNT_OR_EMAIL_CREATED',flush=True)
        except Exception:
            try:
                m['atom'](adapter,current,am);m['atom'](p,base,pm);CONF.unlink(missing_ok=True)
                if made_dir: DROP.rmdir()
                run(['systemctl','daemon-reload']);run(['systemctl','restart',m['SERVICE']])
                for _ in range(25):
                    try:
                        require(m['prop']('ActiveState')=='active' and m['web_status']()==before and m['gate']()==gate,'Recovery pending')
                        m['denial']();break
                    except Exception:time.sleep(1)
                else:raise RuntimeError('Rollback verification failed')
                print('ROLLBACK_COMPLETED',file=sys.stderr)
            except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
            raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
