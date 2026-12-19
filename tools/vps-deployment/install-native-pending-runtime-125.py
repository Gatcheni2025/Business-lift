#!/usr/bin/env python3
"""Upgrade existing private native service to use restricted owner repository.
Public registration and pending-owner pilot remain disabled."""
import argparse,hashlib,json,os,re,shutil,stat,subprocess,sys,tempfile,time
from pathlib import Path
ROLE='teyza_agent_native'
SERVICE='teyza-agent-native-125.service'
DB='teyza_staff'
TARGET=Path('/opt/teyza-agent-native-125')
BASE='services/teyza-vps-registration/agent-assist/'
FILES={'native-case-repository.cjs': '41b5ddffa4b681cec8d262528f4d3fa3b211c469b84e9ca85ac550ceae0c5ed2', 'native-case-repository.test.cjs': '85c8c9f991b7313d5dcd5705e087a5e4c58dbfbd44827f53961c8971725e8472', 'native-pending-runtime.cjs': '0cb39e7177e5c3e099b3394e0aee0249c35790923885b606c13738001f71db31', 'native-pending-runtime.test.cjs': '2cd1fda141b17238635e4b7c0873ab5f40db254ffbfbe28cd4365c39aced0896', 'native-pending-main.cjs': '029ec0b3184500d96ef5698dd1f9c15e01f085c29126e8f5499b60b669148651', 'native-owner-login.cjs': '30f30621c1fe974b579783b02256a5b3c9104d69091888b14148dee4d10f2306', 'native-owner-login.test.cjs': '02fefec7f30223fc539b0f727b6c7eba45b506a2f8c11a9b633b43e478c61c2f', 'owner-otp-login.cjs': 'e09fbc13072d5f276e442c3e66d916979892458a1b5e60e221544393dc5cf806'}
FUNCS=(
 'native_case_create(uuid,text,text,text,text,jsonb)','native_case_sent(uuid,text)','native_case_list(text)',
 'native_case_claim(text)','native_case_release(uuid,uuid)','native_admit_verified_phone(uuid,uuid,text,text,text,text)',
 'native_owner_enabled(text)','native_owner_session_issue(text,uuid,integer,text)','native_owner_session_find(text)',
 'native_owner_session_revoke(text)','native_owner_proof(text,uuid,text)','native_owner_binding(text)',
 'native_owner_phone(text)','native_owner_password_initial(text,uuid,text,text,text,text)','native_owner_login_attempt(text,text)',
 'native_owner_password_lookup(text)','native_owner_login_otp_reserve(text,text,text)','native_owner_login_otp_sent(uuid,text)',
 'native_owner_login_otp_claim(text)','native_owner_login_otp_release(uuid,uuid)','native_owner_login_otp_consume(uuid,uuid,text)',
 'native_owner_final_status(text)')
def req(x,msg):
    if not x:raise RuntimeError(msg)
def run(args,data=None,timeout=75):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def out(args):return run(args).decode().strip()
def prop(k):return out(['systemctl','show','--no-pager',SERVICE,'-p',k,'--value'])
def sql(s):return run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d',DB,'-f','-'],s.encode()).decode().strip()
def grants(commit=False,revoke=False):
    verb='REVOKE EXECUTE ON FUNCTION' if revoke else 'GRANT EXECUTE ON FUNCTION'
    pre=' FROM ' if revoke else ' TO '
    body='\n'.join(verb+' teyza_agent_assist.'+f+pre+ROLE+';' for f in FUNCS)
    check='' if revoke else """
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN ('r','v','m','p','f')
 AND (has_table_privilege('teyza_agent_native',c.oid,'SELECT') OR has_table_privilege('teyza_agent_native',c.oid,'INSERT') OR has_table_privilege('teyza_agent_native',c.oid,'UPDATE') OR has_table_privilege('teyza_agent_native',c.oid,'DELETE')))
 OR has_function_privilege('teyza_agent_native','teyza_agent_assist.admin_issue_native_agent_invite(bytea,uuid,text)','EXECUTE')
 OR has_function_privilege('teyza_agent_native','teyza_agent_assist.admit_verified_phone(uuid,uuid,text,text,text,text)','EXECUTE')
 OR has_function_privilege('teyza_agent_native','teyza_agent_assist.request_activation(text,text,integer,text,boolean)','EXECUTE')
 OR has_function_privilege('teyza_agent_native','teyza_agent_assist.record_history_clearance(bytea,uuid,text,text,text,boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'Native role unexpectedly has broad privileges'; END IF;
END $$;
SET LOCAL ROLE teyza_agent_native;
SELECT teyza_agent_assist.native_owner_enabled('not-an-owner')=false;
SELECT teyza_agent_assist.native_case_list('not-an-agent') IS NULL;
SELECT teyza_agent_assist.native_owner_session_find(repeat('0',64)) IS NULL;
RESET ROLE;
"""
    return 'BEGIN;\n'+body+'\n'+check+('COMMIT;\n' if commit else 'ROLLBACK;\n')
def pending_disabled():
    req(prop('ActiveState')=='active','Private native service not active')
    a=json.loads(run(['curl','--disable','--noproxy','*','-fsS','--max-time','5','http://127.0.0.1:18425/api/registration/v1/agent-native/readiness']))
    req(a=={'schema':1,'native':True,'agentLoginEnabled':True,'enabled':False,'ownerLoginEnabled':False},'Private runtime readiness differs')
    for action,expected in [('agent_me','401'),('create','503'),('owner_status','503')]:
        code=out(['curl','--disable','--noproxy','*','-sS','--max-time','5','-o','/dev/null','-w','%{http_code}','-H','Content-Type: application/json','--data','{}','http://127.0.0.1:18425/api/registration/v1/agent-native/'+action])
        req(code==expected,'Private route denial differs: '+action)
def fetch(ref,stage):
    for n,digest in FILES.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','50000','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/'+BASE+n])
        req(hashlib.sha256(b).hexdigest()==digest,'Pinned file digest differs: '+n)
        (stage/n).write_bytes(b)
def atom(p,b):
    fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.'+p.name+'.')
    try:
        with os.fdopen(fd,'wb') as f:f.write(b);f.flush();os.fsync(f.fileno())
        os.chmod(tmp,0o644);os.chown(tmp,0,0);os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser();p.add_argument('mode',choices=('preflight','install','verify'));p.add_argument('--ref',required=True);a=p.parse_args()
    req(os.geteuid()==0 and re.fullmatch(r'[a-f0-9]{40}',a.ref),'Root and immutable ref required')
    if a.mode=='verify':
        pending_disabled()
        req((TARGET/'native-pending-runtime.cjs').is_file(),'Pending runtime upgrade missing')
        print('PRIVATE_NATIVE_PENDING_RUNTIME_VERIFIED; OWNER_PILOT_AND_PUBLIC_REGISTRATION_DISABLED');return
    pending_disabled()
    req(prop('User')==ROLE and prop('WorkingDirectory')==str(TARGET),'Unexpected private service identity')
    req(hashlib.sha256((TARGET/'native-agent-main.cjs').read_bytes()).hexdigest()=='05cb3b916740770913caff4aef5ada016ac658b1057ce7f646b02f09cd11e026','Existing entrypoint differs; upgrade may already be installed')
    req(not (TARGET/'native-pending-runtime.cjs').exists(),'Partial runtime upgrade detected')
    for f in FUNCS:
        req(sql("SELECT has_function_privilege('teyza_agent_native','teyza_agent_assist."+f+"','EXECUTE')::text;")=='false','Unexpected existing grant or partial schema')
    node=Path(os.readlink('/proc/'+prop('MainPID')+'/exe'))
    req(node.is_file(),'Existing Node runtime unavailable')
    with tempfile.TemporaryDirectory(prefix='teyza-native-pending-125-') as d:
        stage=Path(d)
        for n in ('native-session.cjs','native-agent-auth.cjs','native-registration.cjs','native-http.cjs','case-contract.cjs','owner-password.cjs','twilio-verify.cjs'):
            shutil.copyfile(TARGET/n,stage/n)
        fetch(a.ref,stage)
        run([str(node),'--test',*[str(stage/n) for n in FILES if n.endswith('.test.cjs')]])
        sql(grants(False));print('PASS: pinned native pending runtime tests and restricted role rollback')
        if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        backup=Path(tempfile.mkdtemp(prefix='/root/teyza-native-runtime-125-'))
        names=['native-case-repository.cjs','native-pending-runtime.cjs','native-owner-login.cjs','owner-otp-login.cjs']
        req(all(not (TARGET/n).exists() for n in names),'Partial files detected')
        shutil.copy2(TARGET/'native-agent-main.cjs',backup/'native-agent-main.cjs')
        print('Private runtime backup:',backup)
        changed=False
        try:
            sql(grants(True));changed=True
            for n in names:atom(TARGET/n,(stage/n).read_bytes())
            atom(TARGET/'native-agent-main.cjs',(stage/'native-pending-main.cjs').read_bytes())
            run(['systemctl','restart',SERVICE])
            for _ in range(30):
                try:pending_disabled();break
                except Exception:time.sleep(1)
            else:raise RuntimeError('Updated private runtime did not verify')
            print('PRIVATE_NATIVE_PENDING_RUNTIME_VERIFIED; OWNER_PILOT_AND_PUBLIC_REGISTRATION_DISABLED')
        except Exception:
            atom(TARGET/'native-agent-main.cjs',(backup/'native-agent-main.cjs').read_bytes())
            for n in names:(TARGET/n).unlink(missing_ok=True)
            if changed:
                try:sql(grants(True,True))
                except Exception:print('REVIEW REQUIRED: native grants cleanup incomplete',file=sys.stderr)
            subprocess.run(['systemctl','restart',SERVICE],capture_output=True)
            raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+str(e),file=sys.stderr);sys.exit(1)
