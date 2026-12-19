#!/usr/bin/env python3
"""Enable only authenticated Admin native invitation route; no email/account creation."""
import argparse, hashlib, json, os, re, shutil, stat, subprocess, sys, tempfile, time
from pathlib import Path
STAFF=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
SERVICE='teyza-staff.service'
ROLE='teyza_staff_app'
GATEWAY=STAFF/'gateway.cjs'
NEW=STAFF/'agent-native-125'
SOCKET='/run/teyza-agent-mail-125/mail.sock'
BASE='services/teyza-vps-registration/agent-assist/'
FILES={'admin-native-route.cjs': 'c6622ad64937b4d95f41d6ad4303402d1eaabbb94235722bef7552a10b5f7dcf', 'admin-native-route.test.cjs': '5c7761ac1048606b5333d28d2776fd0e173a06d134b6a0ae54507d1033c8ebe2', 'admin-native-invite.cjs': '75271383e73238eb66efe6d5b7f81fa733f86c8a43acb0a67deb35a9c3c1f9b0', 'admin-native-invite.test.cjs': '4704ee4b05608c090ba6c7234c777fd0975d338f7911e2c54773283b15a703b4', 'native-agent-auth.cjs': '9e2784cbeb304bdb8a519f903e8d3da6647e7e5447ed0d502976d5c716cd9951', 'owner-password.cjs': '7e5aa817ad69e46836fc15e84c72db204a07244b0e5e5acd517ab79b70a429fa', 'case-contract.cjs': 'ae540977bfb2401730fe480203cf303d3478c176cf0aea27177f3067e7c7d94a', 'native-agent-mail.cjs': '26bc61e2d22eea3d46c63c03b25529dd505870c8c92409f8bb333c83bc4e5b65'}
SIG='teyza_agent_assist.admin_issue_native_agent_invite(bytea,uuid,text)'
OLD="""   }else if(req.method==='POST'&&['/admin/agent-management/agent-list','/admin/agent-management/agent-create'].includes(req.url)){
      const id=await auth.session(token);requireAdmin(id);
      result=await require('./agent-directory.cjs').createAdminDirectory({db})(id,token,req.url.split('/').pop(),await jsonBody(req));
      if(!same(await auth.session(token),id))throw err(403,'Session changed.');"""
PATCH="""   }else if(req.method==='POST'&&['/admin/agent-management/agent-list','/admin/agent-management/agent-create','/admin/agent-management/agent-invite'].includes(req.url)){
      const id=await auth.session(token);requireAdmin(id);
      const directory=require('./agent-directory.cjs').createAdminDirectory({db});
      result=await require('./agent-native-125/admin-native-route.cjs').createAdminNativeRoute({db,directory})(id,token,req.url.split('/').pop(),await jsonBody(req));
      if(!same(await auth.session(token),id))throw err(403,'Session changed.');"""
def req(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=75):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def out(args):return run(args).decode().strip()
def prop(key):return out(['systemctl','show','--no-pager',SERVICE,'-p',key,'--value'])
def sql(s):
    return run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],s.encode()).decode().strip()
def protected(p):
    st=p.lstat();req(stat.S_ISREG(st.st_mode) and not p.is_symlink() and st.st_uid==0 and not st.st_mode&0o022,'Unsafe source file: '+p.name)
def atom(p,b,mode):
    fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.'+p.name+'.')
    try:
        with os.fdopen(fd,'wb') as f:f.write(b);f.flush();os.fsync(f.fileno())
        os.chmod(tmp,mode);os.chown(tmp,0,0);os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def download(ref,stage):
    for n,expected in FILES.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','120000','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/'+BASE+n])
        req(hashlib.sha256(b).hexdigest()==expected,'Pinned file digest differs: '+n)
        (stage/n).write_bytes(b)
def health():
    req(out(['systemctl','is-active','teyza-agent-mail-125.service'])=='active','Private Zoho relay inactive')
    b=run(['runuser','-u',ROLE,'--','curl','--disable','-fsS','--max-time','5','--unix-socket',SOCKET,'http://localhost/health'])
    req(json.loads(b)=={'ready':True},'Admin cannot reach verified private relay')
def web_status():
    return out(['curl','--disable','--noproxy','*','--resolve','admin.teyza.co.za:443:127.0.0.1','-sS','--max-time','8','-o','/dev/null','-w','%{http_code}','https://admin.teyza.co.za/admin/'])
def denied_status(action):
    return out(['curl','--disable','--noproxy','*','--resolve','admin.teyza.co.za:443:127.0.0.1','-sS','--max-time','8','-o','/dev/null','-w','%{http_code}','-H','Content-Type: application/json','--data','{}','https://admin.teyza.co.za/admin/agent-management/'+action])
def direct_denial(action):
    pid=prop('MainPID');req(pid.isdigit() and int(pid)>1,'Admin service PID missing')
    marker=re.compile(r'pid='+re.escape(pid)+r'(?:,|\))')
    choices=[]
    for line in out(['ss','-H','-lntp']).splitlines():
        if not marker.search(line):continue
        fields=line.split()
        address=fields[3] if len(fields)>3 else ''
        if re.fullmatch(r'127\.0\.0\.1:[0-9]{1,5}',address):choices.append(([], 'http://'+address))
    for line in out(['ss','-H','-lxnp']).splitlines():
        if not marker.search(line):continue
        fields=line.split()
        address=fields[4] if len(fields)>4 else ''
        if re.fullmatch(r'/run/teyza[-A-Za-z0-9_./]+',address) and Path(address).is_socket():
            choices.append((['--unix-socket',address],'http://localhost'))
    req(len(choices)==1,'Admin direct listener is not uniquely identified; inspect before deployment')
    extra,base=choices[0]
    return out(['curl','--disable','--noproxy','*','-sS','--max-time','8','-o','/dev/null','-w','%{http_code}','-H','Host: admin.teyza.co.za','-H','Content-Type: application/json','--data','{}',*extra,base+'/admin/agent-management/'+action])
def grant_sql(commit):
    return """BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $$ BEGIN
 IF NOT (SELECT prosecdef FROM pg_proc WHERE oid='"""+SIG+"""'::regprocedure)
 OR EXISTS(SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='"""+SIG+"""'::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected native invitation function security'; END IF;
 IF EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='teyza_agent_assist' AND c.relname IN ('native_agent_invites','native_agent_credentials','native_sessions','native_agent_invite_deliveries') AND
 (has_table_privilege('teyza_staff_app',c.oid,'SELECT') OR has_table_privilege('teyza_staff_app',c.oid,'INSERT') OR has_table_privilege('teyza_staff_app',c.oid,'UPDATE') OR has_table_privilege('teyza_staff_app',c.oid,'DELETE')))
 THEN RAISE EXCEPTION 'Unexpected direct credential table privilege'; END IF;
END $$;
GRANT EXECUTE ON FUNCTION """+SIG+""" TO teyza_staff_app;
SET LOCAL ROLE teyza_staff_app;
SELECT (teyza_agent_assist.admin_issue_native_agent_invite(decode(repeat('0',64),'hex'),'00000000-0000-0000-0000-000000000000',repeat('0',64))->>'status'='403')::text;
RESET ROLE;
"""+('COMMIT;' if commit else 'ROLLBACK;')
def has_grant():return sql("SELECT has_function_privilege('teyza_staff_app','"+SIG+"','EXECUTE')::text;")
def verify():
    req(prop('ActiveState')=='active','Admin service inactive')
    health();req(has_grant()=='true','Native Admin invitation grant absent')
    req(GATEWAY.read_text().count(PATCH)==1,'Expected authenticated invitation route missing')
    for n,digest in FILES.items():
        if n.endswith('.test.cjs'):continue
        protected(NEW/n);req(hashlib.sha256((NEW/n).read_bytes()).hexdigest()==digest,'Admin module differs: '+n)
    # The public device gate may deny before the staff gateway. Both outcomes
    # deny an unauthenticated request; staff session enforcement is tested independently.
    for action in ('agent-list','agent-create','agent-invite'):
        req(direct_denial(action) in ('401','403'),'Direct unauthenticated Admin route did not deny: '+action)
        req(denied_status(action) in ('401','403'),'Public unauthenticated Admin route did not deny: '+action)
    print('ADMIN_NATIVE_INVITATION_ROUTE_VERIFIED; UI_CONNECTION_PENDING; NO_EMAIL_SENT',flush=True)
def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser();parser.add_argument('mode',choices=('preflight','install','verify'));parser.add_argument('--ref',required=True);a=parser.parse_args()
    req(os.geteuid()==0 and re.fullmatch(r'[a-f0-9]{40}',a.ref),'Root and immutable candidate required')
    if a.mode=='verify':verify();return
    req(prop('ActiveState')=='active' and prop('User')==ROLE and prop('Group')==ROLE and prop('WorkingDirectory')==str(STAFF),'Existing Admin service binding differs')
    st=STAFF.lstat();req(STAFF.resolve()==STAFF and stat.S_ISDIR(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,'Admin directory unsafe')
    protected(GATEWAY);protected(STAFF/'agent-directory.cjs')
    req(not os.path.lexists(NEW),'Existing Admin invitation module directory; inspect first')
    prior=GATEWAY.read_bytes();mode=stat.S_IMODE(GATEWAY.stat().st_mode);source=prior.decode()
    req(out(['git','hash-object',str(GATEWAY)])=='05f2478f454a2acff5a671d16dc096bf2e23655e' and source.count(OLD)==1 and PATCH not in source,'Live Admin gateway differs from reviewed exact source')
    req(has_grant()=='false','Existing Admin grant; inspect before installing')
    health();before=web_status();req(before in ('200','302','401','403'),'Existing Admin HTTPS unavailable')
    req(denied_status('agent-list') in ('401','403') and direct_denial('agent-list') in ('401','403'),'Existing agent route unauthenticated denial differs')
    node=Path(os.readlink('/proc/'+prop('MainPID')+'/exe'));req(node.is_file() and node.name in ('node','nodejs'),'Existing Node runtime unavailable')
    with tempfile.TemporaryDirectory(prefix='teyza-admin-native-125-') as td:
        stage=Path(td);download(a.ref,stage)
        patched=source.replace(OLD,PATCH,1).encode()
        (stage/'gateway-check.cjs').write_bytes(patched)
        run([str(node),'--check',str(stage/'gateway-check.cjs')])
        run([str(node),'--test',str(stage/'admin-native-route.test.cjs'),str(stage/'admin-native-invite.test.cjs')])
        req(sql(grant_sql(False))=='true','Admin grant rollback denial fixture failed')
        print('PASS: exact Admin gateway, restricted grant rollback, mail health and native invite fixtures',flush=True)
        if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        backup=Path(tempfile.mkdtemp(prefix='/root/teyza-agent-admin-125-'))
        shutil.copy2(GATEWAY,backup/'gateway.cjs');print('Private Admin rollback backup:',backup,flush=True)
        req(GATEWAY.read_bytes()==prior and has_grant()=='false','Concurrent Admin gateway or grant change')
        installed=False;granted=False;changed=False
        try:
            NEW.mkdir(mode=0o755);installed=True;NEW.chmod(0o755)
            for n in FILES:
                if not n.endswith('.test.cjs'):atom(NEW/n,(stage/n).read_bytes(),0o644)
            test="const p=require(process.argv[1]); if(typeof p.createAdminNativeRoute!=='function')process.exit(1)"
            run(['runuser','-u',ROLE,'--',str(node),'-e',test,str(NEW/'admin-native-route.cjs')])
            granted=True;req(sql(grant_sql(True))=='true','Admin grant validation failed')
            changed=True;atom(GATEWAY,patched,mode)
            run(['systemctl','restart',SERVICE])
            for _ in range(30):
                try:
                    req(prop('ActiveState')=='active' and web_status()==before and direct_denial('agent-list') in ('401','403'),'Admin restart pending')
                    break
                except Exception:time.sleep(1)
            else:raise RuntimeError('Existing Admin website did not recover')
            verify()
        except Exception:
            ok=True
            try:
                if changed:atom(GATEWAY,prior,mode)
                if granted:sql('BEGIN; REVOKE EXECUTE ON FUNCTION '+SIG+' FROM '+ROLE+'; COMMIT;')
                if installed:shutil.rmtree(NEW)
                if changed:run(['systemctl','restart',SERVICE])
                if changed:
                    for _ in range(30):
                        try:
                            if prop('ActiveState')=='active' and web_status()==before and direct_denial('agent-list') in ('401','403'):break
                        except Exception:pass
                        time.sleep(1)
                    else:raise RuntimeError('Admin recovery unconfirmed')
            except Exception:ok=False
            print('ROLLBACK_'+('COMPLETED' if ok else 'REVIEW_REQUIRED'),file=sys.stderr);raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
