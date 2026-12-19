#!/usr/bin/env python3
"""Install private agent invitation mail relay only. No email sends, public routes,
Admin gateway modifications, payments or customer creation."""
import argparse, getpass, hashlib, json, os, re, shlex, stat, subprocess, sys, tempfile, time
from pathlib import Path
from pwd import getpwnam
from grp import getgrnam
ROLE='teyza_agent_mail_native'
SERVICE='teyza-agent-mail-125.service'
SOURCE='teyza-mail-live.service'
DB='teyza_staff'
TARGET=Path('/opt/teyza-agent-mail-125')
UNIT=Path('/etc/systemd/system')/SERVICE
SOCKET_UNIT=Path('/etc/systemd/system/teyza-agent-mail-125.socket')
SOCKET=Path('/run/teyza-agent-mail-125/mail.sock')
ROOT='services/teyza-vps-registration/agent-assist/'
DEDICATED=Path('/etc/teyza-agent-assist/zoho-agent-125.json')
FILES={'native-agent-mail.cjs': '26bc61e2d22eea3d46c63c03b25529dd505870c8c92409f8bb333c83bc4e5b65', 'native-agent-mail-main.cjs': 'd54caeeac0ef4abd49967cdd66de34d0198f3cdef2df83e18771e493a437c375', 'native-agent-mail.test.cjs': '47a105b51c33c049fad8fa40827860123f8b9148bdfaa37af4ce82ad569e4756', 'native-agent-zoho-renew.cjs': '70737d4e49321c9edf5185f2939bdb8e43ed6d4b34d6c37da2edc339181d9bc6', 'native-agent-zoho-renew.test.cjs': '2d6a773c004f9c078e6ef582c0174a917f0c97daf6ea3c35139704bbed94b9a4'}
FUNCS=('native_agent_invite_claim_delivery(text,text)','native_agent_invite_finish_delivery(text,text)')
def req(x,m):
    if not x: raise RuntimeError(m)
def run(args,data=None,timeout=75):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    if p.returncode: raise RuntimeError(args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def out(args):return run(args).decode().strip()
def prop(unit,key):return out(['systemctl','show','--no-pager',unit,'-p',key,'--value'])
def sql(s):return run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d',DB,'-f','-'],s.encode()).decode().strip()
def protected(p):
    s=p.lstat()
    req(stat.S_ISREG(s.st_mode) and not p.is_symlink() and s.st_uid==0 and not s.st_mode&0o022,'Existing credential source permissions need review')
def find_config(prefer_dedicated=True):
    req(prop(SOURCE,'ActiveState')=='active','Existing live mail service is not active')
    pid=prop(SOURCE,'MainPID')
    req(pid.isdigit() and int(pid)>1,'Existing mail process unavailable')
    env={}
    for x in Path('/proc',pid,'environ').read_bytes().split(b'\0'):
        if b'=' in x:
            k,v=x.split(b'=',1)
            if k==b'CREDENTIALS_DIRECTORY':env[k.decode()]=v.decode()
    folder=Path(env.get('CREDENTIALS_DIRECTORY',''))
    req(folder.is_absolute() and str(folder).startswith('/run/credentials/'),'Existing private credential directory not found')
    folder=Path('/proc',pid,'root')/folder.relative_to('/')
    req(folder.is_dir(),'Running mail credential directory unavailable')
    names=[]
    for p in folder.iterdir():
        if not p.is_file() or p.stat().st_size>65536:continue
        try:c=json.loads(p.read_text())
        except (ValueError,UnicodeError,OSError):continue
        if isinstance(c,dict) and c.get('sender','').lower()=='support@teyza.co.za' and all(k in c for k in ('region','accountId','inboxId','clientId','clientSecret','refreshToken')):names.append(p.name)
    req(len(names)==1,'Dedicated Zoho JSON credential not uniquely identified')
    name=names[0]
    req(re.fullmatch(r'[A-Za-z0-9_.-]{1,100}',name) and name not in ('.','..'),'Credential name invalid')
    # Read the live unit privately, never print its configuration or contents.
    definitions=run(['systemctl','cat','--no-pager',SOURCE]).decode()
    found=[]
    for line in definitions.splitlines():
        m=re.match(r'^\s*(LoadCredential(?:Encrypted)?)\s*=\s*(.*)$',line)
        if not m:continue
        for item in shlex.split(m.group(2)):
            key,sep,source=item.partition(':')
            if key==name and sep and source.startswith('/'):found.append((m.group(1),Path(source)))
    req(len(found)==1,'Existing credential source mapping is not uniquely identified')
    directive,source=found[0]
    req(re.fullmatch(r'/[A-Za-z0-9_./-]+',str(source)) and source.is_file(),'Credential source path needs review')
    protected(source)
    if directive=='LoadCredential':
        req(hashlib.sha256(source.read_bytes()).digest()==hashlib.sha256((folder/name).read_bytes()).digest(),'Existing credential source differs from running configuration')
    provider=Path(prop(SOURCE,'WorkingDirectory'))/'live-mail.cjs'
    req(re.fullmatch(r'/opt/teyza-staff-v6-communications-[a-f0-9]+/live-mail\.cjs',str(provider)) and provider.is_file(),'Unexpected mail provider path')
    code=provider.read_text()
    req(all(x in code for x in ("send:(job,a)=>", "job.subject.endsWith('[Teyza '+job.id+']')", "mailFormat:'plaintext'", 'module.exports={provider,validate,linked,plain,makeWorker}')),'Live mail provider interface differs')
    staff=Path(prop('teyza-staff.service','WorkingDirectory'))
    req(re.fullmatch(r'/opt/teyza-staff-[A-Za-z0-9-]+',str(staff)) and (staff/'gateway.cjs').is_file(),'Existing staff pg runtime unavailable')
    req(prop('teyza-staff.service','User')=='teyza_staff_app' and prop('teyza-staff.service','Group')=='teyza_staff_app','Unexpected staff runtime identity')
    node=Path(os.readlink('/proc/'+pid+'/exe'))
    req(node.is_file() and node.name in ('node','nodejs'),'Existing Node executable unavailable')
    run([str(node),'-e',"const p=require(process.argv[1]);if(typeof p.provider!=='function'||typeof p.validate!=='function')process.exit(1);const {createRequire}=require('node:module');if(typeof createRequire(process.argv[2])('pg').Pool!=='function')process.exit(1)",str(provider),str(staff/'gateway.cjs')])
    original=json.loads((folder/name).read_bytes())
    if prefer_dedicated:
        req(DEDICATED.is_file(),'Dedicated Zoho authorization absent; run authorize first')
        protected(DEDICATED)
        req(stat.S_IMODE(DEDICATED.stat().st_mode)==0o600,'Dedicated Zoho credential must be root-only')
        current=json.loads(DEDICATED.read_bytes())
        req(all(current.get(k)==original.get(k) for k in ('region','accountId','inboxId','sender')),'Dedicated Zoho mailbox differs from existing binding')
        name,directive,source='agent-zoho.json','LoadCredential',DEDICATED
        run([str(node),'-e',"const fs=require('fs');require(process.argv[1]).validate(JSON.parse(fs.readFileSync(process.argv[2],'utf8')))",str(provider),str(source)])
    return name,directive,source,provider,staff,node,original
def authorize(ref,replace=False):
    req(not DEDICATED.exists() or replace,'Dedicated authorization already exists; use verify or explicit --replace-authorization')
    req(not UNIT.exists() and not TARGET.exists() and not SOCKET_UNIT.exists(),'Stop: existing relay must be reviewed before authorization replacement')
    name,directive,source,provider,staff,node,original=find_config(False)
    directory=DEDICATED.parent
    st=directory.lstat()
    req(stat.S_ISDIR(st.st_mode) and directory.resolve()==directory and st.st_uid==0 and not st.st_mode&0o022,'Dedicated credential directory is not protected')
    config=original.copy()
    with tempfile.TemporaryDirectory(prefix='teyza-zoho-authorize-') as d:
        stage=Path(d);fetch(ref,stage)
        run([str(node),'--test',str(stage/'native-agent-zoho-renew.test.cjs')])
        print('Existing Zoho region: '+str(config['region']) if re.fullmatch(r'[A-Za-z0-9_.-]{1,20}',str(config['region'])) else 'Existing Zoho region configured')
        print('Existing client ID ends with: '+str(config['clientId'])[-6:] if re.fullmatch(r'[A-Za-z0-9_.-]{8,256}',str(config['clientId'])) else 'Existing client ID configured')
        print('Generate a grant code in the matching Zoho API Console Self Client.')
        print('Scope: ZohoMail.messages.CREATE; select the support@teyza.co.za mailbox.')
        print('Use a new Self Client only if the existing client cannot generate a code.')
        choice=input('Use existing OAuth client [Enter] or new Self Client [n]? ').strip().lower()
        req(choice in ('','n'),'Authorization cancelled')
        if choice=='n':
            config['clientId']=getpass.getpass('New Self Client ID (hidden): ').strip()
            config['clientSecret']=getpass.getpass('New Self Client Secret (hidden): ').strip()
        code=getpass.getpass('Paste the fresh grant code (hidden): ').strip()
        req(all(isinstance(config[k],str) and 8<len(config[k])<4096 for k in ('clientId','clientSecret')) and 8<len(code)<4096,'Invalid authorization input')
        proc=subprocess.run([str(node),str(stage/'native-agent-zoho-renew.cjs'),str(provider)],input=json.dumps({'config':config,'code':code}).encode(),capture_output=True,timeout=55)
        if proc.returncode:
            marker=proc.stderr.decode(errors='replace').strip()
            raise RuntimeError('Zoho authorization failed: '+(marker if re.fullmatch(r'[A-Za-z0-9_]{1,64}',marker) else 'UNCONFIRMED'))
        new=json.loads(proc.stdout)
        req(isinstance(new,dict) and all(new.get(k)==config.get(k) for k in config if k!='refreshToken') and isinstance(new.get('refreshToken'),str) and new['refreshToken']!=config['refreshToken'],'Unexpected authorization response')
        fd,tmp=tempfile.mkstemp(prefix='.zoho-agent-',dir=directory)
        try:
            with os.fdopen(fd,'wb') as f:
                f.write(json.dumps(new).encode());f.flush();os.fsync(f.fileno())
            os.chmod(tmp,0o600)
            if replace:os.replace(tmp,DEDICATED)
            else:os.link(tmp,DEDICATED)
        finally:
            if os.path.exists(tmp):os.unlink(tmp)
    print('DEDICATED_ZOHO_AUTHORIZATION_VERIFIED; NO_EMAIL_SENT; EXISTING_MAIL_UNCHANGED')
def role_sql(commit=False):
    grants='\n'.join('GRANT EXECUTE ON FUNCTION teyza_agent_assist.'+f+' TO '+ROLE+';' for f in FUNCS)
    return '''BEGIN;
CREATE ROLE teyza_agent_mail_native LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION CONNECTION LIMIT 4;
ALTER ROLE teyza_agent_mail_native IN DATABASE teyza_staff SET search_path=pg_catalog;
GRANT CONNECT ON DATABASE teyza_staff TO teyza_agent_mail_native;
GRANT USAGE ON SCHEMA teyza_agent_assist TO teyza_agent_mail_native;
'''+grants+'''
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN ('r','v','m','p','f')
 AND (has_table_privilege('teyza_agent_mail_native',c.oid,'SELECT') OR has_table_privilege('teyza_agent_mail_native',c.oid,'INSERT') OR has_table_privilege('teyza_agent_mail_native',c.oid,'UPDATE') OR has_table_privilege('teyza_agent_mail_native',c.oid,'DELETE')))
 OR has_function_privilege('teyza_agent_mail_native','teyza_agent_assist.admin_issue_native_agent_invite(bytea,uuid,text)','EXECUTE')
 OR has_function_privilege('teyza_agent_mail_native','teyza_agent_assist.native_agent_login_lookup(text)','EXECUTE')
 OR has_function_privilege('teyza_agent_mail_native','teyza_agent_assist.native_admit_verified_phone(uuid,uuid,text,text,text,text)','EXECUTE')
 THEN RAISE EXCEPTION 'Mail role unexpectedly has broad access'; END IF;
END $$;
SET LOCAL ROLE teyza_agent_mail_native;
SELECT teyza_agent_assist.native_agent_invite_claim_delivery(repeat('0',64),'invalid@example.invalid')=false;
RESET ROLE;
'''+('COMMIT;\n' if commit else 'ROLLBACK;\n')
def fetch(ref,stage):
    for n,h in FILES.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','50000','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/'+ROOT+n])
        req(hashlib.sha256(b).hexdigest()==h,'Pinned file digest differs: '+n)
        (stage/n).write_bytes(b)
def verify():
    req(SOCKET.is_socket(),'Private mail relay socket is absent')
    # Service activation may need OAuth refresh before accepting inherited socket.
    for _ in range(12):
        try:
            result=out(['runuser','-u','teyza_staff_app','--','curl','--disable','-fsS','--unix-socket',str(SOCKET),'--max-time','3','http://localhost/health'])
            if json.loads(result)=={'ready':True} and prop(SERVICE,'ActiveState')=='active':break
        except Exception:time.sleep(1)
    else:
        # Only controlled error markers are printed, never provider errors or secrets.
        logs=subprocess.run(['journalctl','-u',SERVICE,'-n','30','--no-pager','-o','cat'],capture_output=True,text=True).stdout
        stages=re.findall(r'Private agent mail relay startup failed at ([a-z-]+); no credentials displayed\.',logs)
        if stages:raise RuntimeError('Private mail readiness failed at '+stages[-1])
        if 'CHDIR' in logs:raise RuntimeError('Private mail service working directory inaccessible')
        raise RuntimeError('Private mail socket health check timed out; no email submitted')
    print('PRIVATE_AGENT_MAIL_RELAY_VERIFIED; NO_EMAIL_SENT; ADMIN_INVITES_NOT_ENABLED')
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser();p.add_argument('mode',choices=('authorize','preflight','install','verify'));p.add_argument('--ref',required=True);p.add_argument('--replace-authorization',action='store_true');a=p.parse_args()
    req(os.geteuid()==0 and re.fullmatch(r'[a-f0-9]{40}',a.ref),'Root and immutable candidate ref required')
    if a.mode=='authorize':authorize(a.ref,a.replace_authorization);return
    req(not a.replace_authorization,'Credential replacement is applicable only to authorize')
    if a.mode=='verify':verify();return
    req(not TARGET.exists() and not UNIT.exists() and not SOCKET_UNIT.exists() and not SOCKET.exists(),'Mail relay already or partially installed; use verify or inspect')
    try:getpwnam(ROLE)
    except KeyError:pass
    else:raise RuntimeError('Dedicated OS account already exists')
    req(sql("SELECT (to_regclass('teyza_agent_assist.native_agent_invite_deliveries') IS NOT NULL AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname='teyza_agent_mail_native'))::text;")=='true','Invitation mail schema missing or role already exists')
    name,directive,source,provider,staff,node,_=find_config()
    with tempfile.TemporaryDirectory(prefix='teyza-agent-mail-125-') as d:
        stage=Path(d);fetch(a.ref,stage)
        run([str(node),'--test',str(stage/'native-agent-mail.test.cjs')])
        sql(role_sql(False));print('PASS: pinned invitation mail tests, existing Zoho binding and restricted role rollback check')
        if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        installed_role=False;installed_user=False
        try:
            run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',ROLE]);installed_user=True
            # The dedicated user must be able to read the existing modules (not credentials).
            try:run(['runuser','-u',ROLE,'--',str(node),'-e',"const p=require(process.argv[1]);const {createRequire}=require('node:module');if(typeof p.provider!=='function'||typeof createRequire(process.argv[2])('pg').Pool!=='function')process.exit(1)",str(provider),str(staff/'gateway.cjs')])
            except Exception:raise RuntimeError('Dedicated mail account cannot read the existing provider or database module')
            sql(role_sql(True));installed_role=True
            try:req(out(['runuser','-u',ROLE,'--','psql','-X','-w','-qAt','-h','/var/run/postgresql','-d',DB,'-c','SELECT current_user'])==ROLE,'Unexpected private mail database role')
            except Exception:raise RuntimeError('Dedicated mail peer database login failed; no pg_hba changes made')
            TARGET.mkdir(mode=0o755);TARGET.chmod(0o755)
            for n in ('native-agent-mail.cjs','native-agent-mail-main.cjs'):
                (TARGET/n).write_bytes((stage/n).read_bytes());os.chmod(TARGET/n,0o644)
            UNIT.write_text(f"""[Unit]
Description=Teyza private native agent invitation mail relay
After=network-online.target postgresql.service teyza-agent-mail-125.socket
Wants=network-online.target
Requires=teyza-agent-mail-125.socket
[Service]
Type=simple
User={ROLE}
Group={ROLE}
WorkingDirectory={TARGET}
UMask=0077
{directive}={name}:{source}
Environment=TEYZA_ZOHO_CRED_NAME={name}
Environment=TEYZA_ZOHO_PROVIDER={provider}
Environment=TEYZA_PG_MODULE_ROOT={staff}
ExecStart={node} {TARGET}/native-agent-mail-main.cjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
MemoryMax=128M
TasksMax=32
[Install]
WantedBy=multi-user.target
""");os.chmod(UNIT,0o644)
            SOCKET_UNIT.write_text("""[Unit]
Description=Teyza private agent invitation socket
[Socket]
ListenStream=/run/teyza-agent-mail-125/mail.sock
SocketUser=teyza_agent_mail_native
SocketGroup=teyza_staff_app
SocketMode=0660
DirectoryMode=0711
Accept=no
RemoveOnStop=yes
[Install]
WantedBy=sockets.target
""");os.chmod(SOCKET_UNIT,0o644)
            run(['systemctl','daemon-reload']);run(['systemctl','enable','--now','teyza-agent-mail-125.socket']);run(['systemctl','start',SERVICE])
            for _ in range(60):
                if SOCKET.is_socket():break
                time.sleep(1)
            verify()
        except Exception:
            subprocess.run(['systemctl','disable','--now',SERVICE,'teyza-agent-mail-125.socket'],capture_output=True)
            UNIT.unlink(missing_ok=True);SOCKET_UNIT.unlink(missing_ok=True)
            if TARGET.is_dir():
                for x in TARGET.iterdir():x.unlink()
                TARGET.rmdir()
            subprocess.run(['systemctl','daemon-reload'],capture_output=True)
            if installed_role:
                try:sql('BEGIN; DROP OWNED BY '+ROLE+'; DROP ROLE '+ROLE+'; COMMIT;')
                except Exception:print('REVIEW REQUIRED: isolated mail role cleanup incomplete.',file=sys.stderr)
            if installed_user:subprocess.run(['userdel',ROLE],capture_output=True)
            raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+str(e),file=sys.stderr);sys.exit(1)
