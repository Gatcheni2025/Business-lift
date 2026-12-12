#!/usr/bin/env python3
"""Fresh, isolated Share & Earn installation. Never changes existing accounts,
billing, payment routes, or Google project/billing settings. Root operator only.
Preflight stops on any partial or existing referral installation."""
import argparse
import fcntl
import grp
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shlex
import shutil
import stat
import subprocess
import tempfile
import time

REPO = "Gatcheni2025/Business-lift"
PREFIX = "services/teyza-vps-registration/"
ROOT = Path("/opt/teyza-referrals")
ETC = Path("/etc/teyza-referrals")
UNIT = "teyza-referrals.service"
UNIT_PATH = Path("/etc/systemd/system") / UNIT
SITE = Path("/etc/nginx/sites-enabled/teyza-main-domain.conf")
SOCKET = Path("/run/teyza-referrals/api.sock")
WORKER = Path("/run/teyza-real-evidence/image.sock")
API = "teyza_referral_api"
REVIEWER = "teyza_referral_reviewer"
ROUTE = "/api/referrals/v1"
PINS = {
 PREFIX+"referrals/001_referral_ledger.sql": "bd3040b7838a99e54eed9209cbe902b738aa0a3d",
 PREFIX+"referrals/002_share10_challenge.sql": "e328317543825b82554e116d6bb9e61f318a6744",
 PREFIX+"referrals/referral-gateway.cjs": "938e74a97223dc542dfd208d53db9ef0fc1b5cfc",
 PREFIX+"referrals/referral-runtime.cjs": "370898d366b3baa39cb78c83494dbe7df48ba1c6",
 PREFIX+"referrals/review-referral-claims.cjs": "cd57fb8dc5f6fad488412114a3d329e9ae6596db",
 PREFIX+"owner-auth-compat.cjs": "2c11f5dfbdd344c5f0c1f62d235275c05d43dc2d",
 PREFIX+"real-evidence-worker-client.cjs": "09ddd81965d4c891cd37a3752677266bc88971bc",
 "web/app-first/public/referral.html": "41467fa0b14a51020670aedbd7ffc54298ee322e",
 "web/app-first/public/referral.css": "5981450a92449be3711d24078acc31f71c38ed7b",
 "web/app-first/public/js/referral-entry.js": "f3d7cb77084e51b3911bb2478b40225039d02e13",
}
PSQL = ["runuser","-u","postgres","--","psql","-X","-w","-Atq","-v","ON_ERROR_STOP=1","-d","teyza_staff"]

def need(ok, message):
    if not ok:
        raise RuntimeError(message)

def run(args, data=None, timeout=60, allow_fail=False):
    result = subprocess.run([str(x) for x in args], input=data, capture_output=True, timeout=timeout)
    if result.returncode and not allow_fail:
        raise RuntimeError("Command failed: " + str(args[0]) + " " + str(args[1] if len(args)>1 else ""))
    return result if allow_fail else result.stdout

def text(args):
    return run(args).decode().strip()

def sql(query):
    return text(PSQL+["-c",query])

def trusted(path):
    path=Path(path).resolve(strict=True)
    for p in [path,*path.parents]:
        meta=p.stat()
        need(meta.st_uid==0 and not meta.st_mode & 0o022,"Untrusted filesystem permissions: "+str(p))
    return path

def blob(data):
    return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()

def sources(commit):
    result={}
    for path, digest in PINS.items():
        data=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2",
                  "-fsS","--max-time","40","--max-filesize","1000000",
                  f"https://raw.githubusercontent.com/{REPO}/{commit}/{path}"],timeout=45)
        need(blob(data)==digest,"Source fingerprint differs: "+path)
        result[path]=data
    return result

def probe(path, method="GET", body=None, origin=None, public=True):
    args=["curl","--disable","--noproxy","*","-sS","--max-time","12","-X",method,"-w","\n%{http_code}"]
    if public:
        args+=["--resolve","teyza.co.za:443:127.0.0.1"]
        url="https://teyza.co.za"+path
    else:
        args+=["--unix-socket",str(SOCKET)]
        url="http://localhost"+path
    if body is not None: args+=["-H","Content-Type: application/json","--data",body]
    if origin is not None: args+=["-H","Origin: "+origin]
    data,code=run(args+[url],timeout=15).rsplit(b"\n",1)
    return int(code),data

def proxy_candidate(raw):
    anchor=b"location = /business-growth.html "
    need(raw.count(anchor)==1,"Expected existing HTTPS growth-route anchor not found")
    need(ROUTE.encode() not in raw and b"location = /referral.html" not in raw and
         b"location = /referral.css" not in raw and b"location = /js/referral-entry.js" not in raw,
         "Existing referral routes require inspection")
    need(b"limit_req zone=teyza_combined_evidence " in raw and
         b"limit_conn teyza_combined_evidence_connections " in raw,"Existing rate-limit zones differ")
    blocks=[]
    for path,method in [(ROUTE,"POST"),(ROUTE+"/health","GET")]:
        blocks.append(f"""location = {path} {{
        limit_except {method} {{ deny all; }}
        client_max_body_size 5m;
        limit_req zone=teyza_combined_evidence burst=12 nodelay;
        limit_req_status 429;
        limit_conn teyza_combined_evidence_connections 3;
        limit_conn_status 429;
        proxy_http_version 1.1;
        proxy_set_header Host teyza.co.za;
        proxy_set_header Authorization $http_authorization;
        proxy_set_header Origin $http_origin;
        proxy_set_header Cookie "";
        proxy_set_header X-Forwarded-For "";
        proxy_set_header X-Real-IP "";
        proxy_set_header Connection close;
        proxy_connect_timeout 3s;
        proxy_read_timeout 100s;
        proxy_request_buffering on;
        access_log off;
        proxy_pass http://unix:/run/teyza-referrals/api.sock;
    }}""")
    for path,kind in [("/referral.html","text/html"),("/referral.css","text/css"),("/js/referral-entry.js","application/javascript")]:
        blocks.append(f"""location = {path} {{
        limit_except GET {{ deny all; }}
        alias {ROOT}/site{path};
        default_type {kind};
        add_header Referrer-Policy no-referrer always;
        add_header X-Content-Type-Options nosniff always;
        add_header Cache-Control no-store always;
        access_log off;
    }}""")
    return raw.replace(anchor,("\n    ".join(blocks)+"\n    ").encode()+anchor,1)

def preflight(commit):
    need(os.geteuid()==0,"Authorized root operator required")
    need(re.fullmatch(r"[a-f0-9]{40}",commit),"Use an exact reviewed release commit")
    for exe in ["curl","runuser","psql","pg_dump","systemctl","systemd-analyze","nginx","useradd","getent"]:
        need(shutil.which(exe),exe+" is missing")
    for unit in ["nginx.service","postgresql.service","teyza-commerce.service","teyza-real-evidence-worker.socket"]:
        need(text(["systemctl","is-active",unit])=="active",unit+" not active")
    code,body=probe(ROUTE+"/health")
    print("Existing referral health HTTP:",code,flush=True)
    schema=sql("SELECT to_regnamespace('teyza_referrals') IS NOT NULL")
    print("Existing referral schema:",schema,flush=True)
    need(schema=="f","Existing referral schema: use a reviewed in-place migration, not the fresh installer")
    need(sql("SELECT count(*) FROM pg_roles WHERE rolname IN ('teyza_referral_api','teyza_referral_reviewer')")=="0",
         "Existing referral DB roles require inspection")
    for p in [ROOT,ETC,UNIT_PATH,SOCKET.parent]:
        need(not os.path.lexists(p),"Existing referral path requires inspection: "+str(p))
    for role in [API,REVIEWER]:
        for database in ["passwd","group"]:
            need(run(["getent",database,role],allow_fail=True).returncode==2,"Existing OS account/group requires inspection: "+role)
    m=WORKER.stat()
    need(stat.S_ISSOCK(m.st_mode) and m.st_uid==0 and m.st_gid==grp.getgrnam("teyza_real_evidence").gr_gid
         and stat.S_IMODE(m.st_mode)==0o660,"Private evidence socket configuration differs")
    pid=text(["systemctl","show","teyza-commerce.service","-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Existing commerce process unavailable")
    node=trusted(Path("/proc")/pid/"exe")
    need(re.fullmatch(r"v22\.\d+\.\d+",text([node,"--version"])),"Expected existing Node 22")
    env=dict(x.split("=",1) for x in shlex.split(text(["systemctl","show","teyza-commerce.service","-p","Environment","--value"])) if "=" in x)
    key=env.get("TEYZA_FIREBASE_WEB_API_KEY","")
    need(re.fullmatch(r"AIza[A-Za-z0-9_-]{30,80}",key),"Existing Firebase web auth key not found; no billing changes attempted")
    module=trusted(Path(env.get("NODE_PATH","/nonexistent")))
    need(re.fullmatch(r"/opt/[A-Za-z0-9_./-]+",str(module)) and module.name=="node_modules","Existing shared PG dependency path differs")
    need(text(["/usr/bin/env","NODE_PATH="+str(module),node,"-e","process.stdout.write(typeof require('pg').Pool)"])=="function","Shared PG dependency unavailable")
    site=trusted(SITE)
    raw=site.read_bytes()
    dump=run(["nginx","-T"])
    need(dump.count(raw)==1 and ROUTE.encode() not in dump,"Referral routing already exists or site file differs")
    need(re.search(rb"(?m)^\s*user\s+www-data\s*;",dump),"Expected nginx www-data identity")
    candidate=proxy_candidate(raw)
    for path in ["/download.html","/assets/app/wordmark-light.svg"]:
        need(probe(path)[0]==200,"Existing Teyza download or artwork unavailable: "+path)
    size=int(sql("SELECT pg_database_size('teyza_staff')"))
    need(shutil.disk_usage("/root").free>size*2+100_000_000,"Insufficient private backup space")
    files=sources(commit)
    for p,data in files.items():
        if p.endswith(".cjs"):run([node,"--check","-"],data)
    print("REFERRAL PREFLIGHT PASSED: source pins, auth configuration, DB, scanner and route anchor.",flush=True)
    return node,module,key,site,raw,dump,candidate,files

def atomic(path,data,mode):
    fd,name=tempfile.mkstemp(prefix=".teyza-referrals-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            os.fchmod(f.fileno(),mode);f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(name,path)
    finally:
        if os.path.lexists(name):os.unlink(name)

def health(public):
    code,raw=probe(ROUTE+"/health",public=public)
    data=json.loads(raw)
    need(code==200 and data.get("schema")==2 and data.get("share10") is True
         and data.get("referralsEnabled") is True and data.get("automaticPayouts") is False,"Referral health is not accepted")
    need(probe(ROUTE,"POST","{}",public=public)[0]==401,"Unsigned requests were not denied")
    need(probe(ROUTE,"POST","{}","https://example.invalid",public)[0]==403,"Untrusted browser origin was not denied")

def install(commit):
    node,module,key,site,raw,dump,candidate,files=preflight(commit)
    backup=Path(tempfile.mkdtemp(prefix="teyza-referrals-backup-",dir="/root"))
    (backup/"nginx-original.conf").write_bytes(raw)
    with (backup/"teyza_staff.dump").open("wb") as f:
        result=subprocess.run(["runuser","-u","postgres","--","pg_dump","-Fc","-d","teyza_staff"],stdout=f,stderr=subprocess.PIPE,timeout=900)
        need(result.returncode==0,"Database backup failed")
    print("Private rollback backup:",backup,flush=True)
    changed_proxy=False
    try:
        for role in [API,REVIEWER]:
            run(["useradd","--system","--user-group","--no-create-home","--shell","/usr/sbin/nologin",role])
        ROOT.mkdir(mode=0o755);ROOT.chmod(0o755)
        ETC.mkdir(mode=0o750)
        os.chown(ETC,0,grp.getgrnam(REVIEWER).gr_gid);ETC.chmod(0o750)
        keyfile=ETC/"referral-key"
        keyfile.write_bytes(secrets.token_bytes(32))
        os.chown(keyfile,0,grp.getgrnam(REVIEWER).gr_gid);keyfile.chmod(0o640)
        for path,data in files.items():
            relative=path.removeprefix(PREFIX) if path.startswith(PREFIX) else "site/"+path.removeprefix("web/app-first/public/")
            target=ROOT/relative
            for parent in reversed(target.parents):
                if parent==ROOT or ROOT in parent.parents:
                    parent.mkdir(mode=0o755,exist_ok=True);parent.chmod(0o755)
            target.write_bytes(data);target.chmod(0o644)
        for migration in ["001_referral_ledger.sql","002_share10_challenge.sql"]:
            run(PSQL,files[PREFIX+"referrals/"+migration])
        run(PSQL,b"ALTER ROLE teyza_referral_api LOGIN; ALTER ROLE teyza_referral_reviewer LOGIN;")
        for role in [API,REVIEWER]:
            need(text(["runuser","-u",role,"--","psql","-X","-w","-h","/var/run/postgresql","-U",role,"-d","teyza_staff","-Atc","SELECT current_user"])==role,"Dedicated peer authentication failed")
        need(sql("SELECT has_function_privilege('teyza_referral_api','teyza_referrals.challenge_request(text,text,timestamptz,text,jsonb,bytea,text)','EXECUTE') AND NOT has_table_privilege('teyza_referral_api','teyza_referrals.challenge_claims','SELECT') AND NOT has_function_privilege('teyza_referral_api','teyza_referrals.challenge_review(uuid,text,text,text,text,text,text)','EXECUTE')")=="t","Referral API role isolation failed")
        service=f"""[Unit]
Description=Teyza isolated Share & Earn referral service
After=network-online.target postgresql.service teyza-real-evidence-worker.socket
Wants=network-online.target
Requires=teyza-real-evidence-worker.socket
[Service]
Type=simple
User={API}
Group=www-data
SupplementaryGroups=teyza_real_evidence
WorkingDirectory={ROOT}
RuntimeDirectory=teyza-referrals
RuntimeDirectoryMode=0750
Environment=NODE_PATH={module}
Environment=TEYZA_REFERRALS_ACCEPTED=true
Environment=TEYZA_FIREBASE_WEB_API_KEY={key}
LoadCredential=referral-key:{keyfile}
ExecStart={node} {ROOT}/referrals/referral-runtime.cjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0077
[Install]
WantedBy=multi-user.target
"""
        UNIT_PATH.write_text(service);UNIT_PATH.chmod(0o644)
        run(["systemd-analyze","verify",str(UNIT_PATH)])
        run(["systemctl","daemon-reload"]);run(["systemctl","start",UNIT])
        for i in range(12):
            try:health(False);break
            except (RuntimeError,ValueError,subprocess.TimeoutExpired):
                if i==11:raise
                time.sleep(2)
        need(site.read_bytes()==raw and run(["nginx","-T"])==dump,"Existing nginx configuration changed during preflight")
        atomic(site,candidate,stat.S_IMODE(site.stat().st_mode));changed_proxy=True
        run(["nginx","-t"])
        need(run(["nginx","-T"])==dump.replace(raw,candidate,1),"Unexpected nginx diff")
        run(["systemctl","reload","nginx"]);time.sleep(2)
        health(True)
        for path in ["/referral.html","/referral.css","/js/referral-entry.js"]:
            code,data=probe(path)
            need(code==200 and data==files["web/app-first/public"+path],"Public invitation asset mismatch: "+path)
        run(["systemctl","enable",UNIT])
    except BaseException:
        if changed_proxy:
            need(site.read_bytes()==candidate,"Concurrent nginx change: recover from private backup manually")
            atomic(site,raw,stat.S_IMODE(site.stat().st_mode))
            run(["nginx","-t"]);run(["systemctl","reload","nginx"])
        run(["systemctl","disable","--now",UNIT],allow_fail=True)
        print("Installation stopped; public routes restored. Private staged data retained for inspection; do not delete or rerun blindly.",flush=True)
        raise
    print("SHARE & EARN: REFERRAL HEALTH AND INVITATION PAGE VERIFIED ON VPS.",flush=True)
    print("No automatic reward payouts. Real signed-in sharing and proof claims still require device acceptance.",flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("operation",choices=["preflight","install"])
    parser.add_argument("--commit",required=True)
    args=parser.parse_args()
    os.umask(0o077)
    need(os.geteuid()==0,"Root required")
    with open("/run/lock/teyza-referrals-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if args.operation=="preflight":preflight(args.commit)
        else:install(args.commit)

if __name__=="__main__":
    try:main()
    except Exception as error:
        print("STOPPED:",error)
        raise SystemExit(1)
