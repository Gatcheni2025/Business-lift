#!/usr/bin/env python3
"""Install only the private loopback agent-auth service. No owner admission,
public routing, agent invites, SMS or payments. Existing services untouched."""
import argparse, hashlib, json, os, re, shutil, socket, stat, subprocess, sys, tempfile, time
from pathlib import Path
from pwd import getpwnam
from grp import getgrnam
DB="teyza_staff"
ROLE="teyza_agent_native"
SERVICE="teyza-agent-native-125.service"
UNIT=Path("/etc/systemd/system")/SERVICE
TARGET=Path("/opt/teyza-agent-native-125")
PRIVATE=Path("/etc/teyza-agent-assist")
BASE="services/teyza-vps-registration/agent-assist/"
FILES={'native-agent-auth.sql': '2c5d8278b039507ae0c514c53e1793e01b15a09b031b734cfc4b7b5c5009dab0', 'native-agent-auth.cjs': '9e2784cbeb304bdb8a519f903e8d3da6647e7e5447ed0d502976d5c716cd9951', 'native-agent-runtime.cjs': '68719589e70066b08e3d187150bc8e3f1dd274ee76db95f45eff6f07b85f9508', 'native-agent-main.cjs': '05cb3b916740770913caff4aef5ada016ac658b1057ce7f646b02f09cd11e026', 'native-session.cjs': 'e302ca5c96837297e415017b5ef9f53d81b0c1955fc08a4237c3bdbb8de54cc7', 'native-registration.cjs': 'e0cff8bb9ed49f384d2ee8931428a35a0f217a593bedd54b104af05d19174069', 'native-http.cjs': 'ae4e9e93b6219f13fa0b3f17e5c666dc8ccf9d10c457bb9a2cdee14e45601a42', 'owner-password.cjs': '7e5aa817ad69e46836fc15e84c72db204a07244b0e5e5acd517ab79b70a429fa', 'case-contract.cjs': 'ae540977bfb2401730fe480203cf303d3478c176cf0aea27177f3067e7c7d94a', 'twilio-verify.cjs': 'b0f24c521d2d0c1ebd036d6ef42e842f88f81a5ce86a47bcf37c559e882b6a60', 'native-agent-auth.test.cjs': '8009e985ea38cb679734e68962b3d64e599bdea91614c998e3381a7bf258e620', 'native-agent-runtime.test.cjs': '3c1a5270b36f3d08775c455c415f20762d276b28573b2d2aac39e2bce0d48a22', 'native-registration.test.cjs': '193c4095ab8f3e51f072b6ed3aec2b0685885500d37f5cbc317741a3b7213ca5', 'native-session.test.cjs': '0edf3897c93d4ea5024c5023295c15e732a61b1711af4876c3973a4ab0110c73'}
FUNCS=(
 "native_agent_reserve_attempt(text,text,text)",
 "native_agent_redeem(text,text,text,text,text)",
 "native_agent_login_lookup(text)",
 "native_agent_eligible(text)",
 "native_agent_session_issue(text,integer,text)",
 "native_agent_session_find(text)",
 "native_agent_session_revoke(text)",
 "native_agent_profile(text)",
)
def check(ok,message):
    if not ok: raise RuntimeError(message)
def run(cmd,data=None,timeout=90):
    p=subprocess.run(cmd,input=data,capture_output=True,timeout=timeout)
    if p.returncode: raise RuntimeError(cmd[0]+" failed ("+str(p.returncode)+")")
    return p.stdout
def out(cmd):return run(cmd).decode().strip()
def sql(text):
    return run(["runuser","-u","postgres","--","psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-d",DB,"-f","-"],text.encode()).decode().strip()
def pg_role_sql(migration,commit):
    check(migration.count("BEGIN;")==1 and migration.strip().endswith("COMMIT;"),"Unexpected migration form")
    grants=";\n".join("GRANT EXECUTE ON FUNCTION teyza_agent_assist."+f+" TO "+ROLE for f in FUNCS)+";\n"
    return migration.strip()[:-len("COMMIT;")]+"""
CREATE ROLE teyza_agent_native LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION CONNECTION LIMIT 8;
ALTER ROLE teyza_agent_native IN DATABASE teyza_staff SET search_path=pg_catalog;
GRANT CONNECT ON DATABASE teyza_staff TO teyza_agent_native;
GRANT USAGE ON SCHEMA teyza_agent_assist TO teyza_agent_native;
"""+grants+"""
DO $guard$
BEGIN
 IF EXISTS(SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%'
  AND c.relkind IN ('r','v','m','p','f')
  AND (has_table_privilege('teyza_agent_native',c.oid,'SELECT')
    OR has_table_privilege('teyza_agent_native',c.oid,'INSERT')
    OR has_table_privilege('teyza_agent_native',c.oid,'UPDATE')
    OR has_table_privilege('teyza_agent_native',c.oid,'DELETE')))
 THEN RAISE EXCEPTION 'Native role unexpectedly has table privileges'; END IF;
 IF has_function_privilege('teyza_agent_native','teyza_agent_assist.admin_issue_native_agent_invite(bytea,uuid,text)','EXECUTE')
 OR has_function_privilege('teyza_agent_native','teyza_agent_assist.admit_verified_phone(uuid,uuid,text,text,text,text)','EXECUTE')
 OR has_function_privilege('teyza_agent_native','teyza_agent_assist.request_activation(text,text,integer,text,boolean)','EXECUTE')
 OR has_function_privilege('teyza_agent_native','teyza_agent_assist.record_history_clearance(bytea,uuid,text,text,text,boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'Native role has an out-of-scope privilege'; END IF;
END $guard$;
SET LOCAL ROLE teyza_agent_native;
SELECT teyza_agent_assist.native_agent_eligible('not-an-agent');
SELECT teyza_agent_assist.native_agent_session_find(repeat('0',64)) IS NULL;
RESET ROLE;
"""+("COMMIT;\n" if commit else "ROLLBACK;\n")
def protected(path,approved_group=None):
    s=path.lstat()
    mode=stat.S_IMODE(s.st_mode)
    permitted=mode==0o600 or (approved_group is not None and approved_group!=0 and s.st_gid==approved_group and mode==0o640)
    check(stat.S_ISREG(s.st_mode) and not path.is_symlink() and s.st_uid==0 and permitted and s.st_nlink==1,"Private configuration permissions differ: "+path.name)
def staff_group():
    user=out(["systemctl","show","teyza-staff.service","-p","User","--value"])
    group=out(["systemctl","show","teyza-staff.service","-p","Group","--value"])
    check(user not in ("","root"),"Unsafe staff service identity")
    gid=(int(group) if group.isdigit() else getgrnam(group).gr_gid) if group else getpwnam(user).pw_gid
    check(gid!=0,"Unsafe staff service group")
    return gid
def fetch(ref,stage):
    for n,h in FILES.items():
        b=run(["curl","--disable","--proto","=https","-fsS","--max-time","40","--max-filesize","50000","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+ref+"/"+BASE+n])
        check(hashlib.sha256(b).hexdigest()==h,"Pinned file checksum mismatch: "+n)
        (stage/n).write_bytes(b)
def staff_runtime():
    service="teyza-staff.service"
    check(out(["systemctl","is-active",service])=="active","Existing staff runtime not active")
    pid=out(["systemctl","show",service,"-p","MainPID","--value"])
    check(pid.isdigit() and int(pid)>1,"Staff PID unavailable")
    node=Path(os.readlink("/proc/"+pid+"/exe"));root=Path(out(["systemctl","show",service,"-p","WorkingDirectory","--value"]))
    check(node.is_file() and node.name in ("node","nodejs") and root.is_dir() and str(root).startswith("/opt/teyza-staff-"),"Unexpected existing Node/pg runtime")
    check((root/"gateway.cjs").is_file(),"Expected staff gateway missing")
    code="const {createRequire}=require('node:module');const p=createRequire(process.argv[1])('pg');if(typeof p.Pool!=='function')process.exit(1);"
    run([str(node),"-e",code,str(root/"gateway.cjs")])
    return node,root,code
def db_preflight():
    check(sql("""SELECT (to_regclass('teyza_agent_assist.native_sessions') IS NOT NULL
      AND to_regclass('teyza_agent_assist.native_agent_credentials') IS NOT NULL
      AND to_regclass('teyza_agent_assist.native_agent_invites') IS NULL
      AND to_regclass('teyza_agent_assist.native_agent_auth_attempts') IS NULL
      AND to_regprocedure('teyza_agent_assist.native_agent_eligible(text)') IS NULL
      AND NOT EXISTS(SELECT FROM pg_roles WHERE rolname='teyza_agent_native'))::text;""")=="true","Native DB phase already applied, partial, or prerequisite missing")
def port_free():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1",18425))
def readiness():
    b=run(["curl","--disable","--noproxy","*","-fsS","--max-time","5","http://127.0.0.1:18425/api/registration/v1/agent-native/readiness"])
    a=json.loads(b)
    check(a=={"schema":1,"native":True,"agentLoginEnabled":True,"enabled":False,"ownerLoginEnabled":False},"Unexpected private readiness")
    return a
def smoke(action,expected):
    code=out(["curl","--disable","--noproxy","*","-sS","--max-time","5","-o","/dev/null","-w","%{http_code}","-H","Content-Type: application/json","--data","{}","http://127.0.0.1:18425/api/registration/v1/agent-native/"+action])
    check(code==str(expected),"Private route denial differs: "+action)
def main():
    os.umask(0o077)
    a=argparse.ArgumentParser();a.add_argument("mode",choices=["preflight","install","verify"]);a.add_argument("--ref",required=True);args=a.parse_args()
    check(os.geteuid()==0 and re.fullmatch("[a-f0-9]{40}",args.ref),"Root and immutable commit required")
    if args.mode=="verify":
        check(out(["systemctl","is-active",SERVICE])=="active","Private service not active")
        print(json.dumps(readiness(),sort_keys=True));smoke("agent_me",401);smoke("create",503)
        print("PRIVATE_NATIVE_AUTH_VERIFIED; PUBLIC_REGISTRATION_DISABLED");return
    check(not UNIT.exists() and not TARGET.exists(),"Private runtime already or partially installed; use verify")
    try:getpwnam(ROLE)
    except KeyError:pass
    else:raise RuntimeError("Dedicated OS user already exists; inspect before retry")
    protected(PRIVATE/"phone-hmac",staff_group());protected(PRIVATE/"twilio.json")
    check(re.fullmatch("[a-f0-9]{64}",(PRIVATE/"phone-hmac").read_text().strip()),"Phone HMAC format invalid")
    t=json.loads((PRIVATE/"twilio.json").read_text());check(all(re.fullmatch("VA[0-9a-fA-F]{32}",t.get(k,"")) for k in ("serviceSid","directVerifyServiceSid","pilotVerifyServiceSid")) and t["serviceSid"] not in (t["directVerifyServiceSid"],t["pilotVerifyServiceSid"]),"Dedicated Twilio service not distinct")
    node,modroot,pgcode=staff_runtime();port_free();db_preflight()
    with tempfile.TemporaryDirectory(prefix="teyza-native-125-") as tmp:
        stage=Path(tmp);fetch(args.ref,stage)
        testfiles=[str(stage/n) for n in FILES if n.endswith(".test.cjs")]
        run([str(node),"--test",*testfiles],timeout=90)
        print("PASS: pinned local auth and runtime fixtures",flush=True)
        migration=(stage/"native-agent-auth.sql").read_text()
        sql(pg_role_sql(migration,False))
        print("PASS: live-schema migration and limited role rollback test",flush=True)
        if args.mode=="preflight":print("PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE");return
        # Backup and create dedicated OS identity. No existing service or
        # PostgreSQL authentication configuration is edited.
        fd,backup=tempfile.mkstemp(prefix="teyza-agent-125-runtime-schema-",suffix=".sql",dir="/root")
        with os.fdopen(fd,"wb") as stream:
            stream.write(run(["runuser","-u","postgres","--","pg_dump","-w","-d",DB,"--schema=teyza_agent_assist","--schema-only"]))
        check(Path(backup).stat().st_size>0,"Schema backup failed")
        print("Private schema backup saved: "+backup,flush=True)
        run(["useradd","--system","--no-create-home","--shell","/usr/sbin/nologin",ROLE])
        run(["runuser","-u",ROLE,"--",str(node),"-e",pgcode,str(modroot/"gateway.cjs")])
        sql(pg_role_sql(migration,True))
        check(out(["runuser","-u",ROLE,"--","psql","-X","-w","-qAt","-h","/var/run/postgresql","-d",DB,"-c","SELECT current_user"])==ROLE,"Dedicated peer DB login failed; do not change pg_hba")
        TARGET.mkdir(mode=0o755);TARGET.chmod(0o755)
        for n in FILES:
            if n.endswith(".cjs") and not n.endswith(".test.cjs"):
                shutil.copyfile(stage/n,TARGET/n);(TARGET/n).chmod(0o644)
        unit=f"""[Unit]
Description=Teyza VPS-native agent authentication (private 125 runtime)
After=network-online.target postgresql.service
[Service]
Type=simple
User={ROLE}
WorkingDirectory={TARGET}
ExecStart={node} {TARGET}/native-agent-main.cjs
Environment=TEYZA_NATIVE_STAGE=loopback-only
Environment=TEYZA_PG_MODULE_ROOT={modroot}
LoadCredential=phone-hmac:{PRIVATE}/phone-hmac
LoadCredential=twilio.json:{PRIVATE}/twilio.json
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
MemoryMax=384M
TasksMax=64
[Install]
WantedBy=multi-user.target
"""
        UNIT.write_text(unit);UNIT.chmod(0o644)
        run(["systemctl","daemon-reload"]);run(["systemctl","enable","--now",SERVICE])
        for _ in range(20):
            try:
                print(json.dumps(readiness(),sort_keys=True));break
            except Exception:time.sleep(1)
        else:raise RuntimeError("Private readiness unavailable; inspect service status without exposing credentials")
        smoke("agent_me",401);smoke("create",503)
        check(out(["systemctl","is-active","teyza-staff.service"])=="active","Existing staff service not active")
        print("PRIVATE_NATIVE_AUTH_VERIFIED; PUBLIC_REGISTRATION_DISABLED",flush=True)
if __name__=="__main__":
    try:main()
    except Exception as exc:
        # Exceptions contain only fixed operation descriptions. No provider or DB output.
        print("STOPPED: "+(str(exc) if isinstance(exc,RuntimeError) else type(exc).__name__),file=sys.stderr)
        sys.exit(1)
