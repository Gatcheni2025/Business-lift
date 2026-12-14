#!/usr/bin/env python3
"""Fresh installation for Teyza Local. Preflight by default. Does not touch checkout."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import stat
import subprocess
import tempfile
import time

REF="70d36c7467f99b6e212bb37727b449d8118f5f12"
PINS={"schema.sql": "3d32af8ac938ea6c47cb7d1049042b83bf4df407c821eb70d2dd6e6a5f21db5a", "actions.cjs": "315327557aef9133131216fcc6fb1857ddd927f2b9efd15463f969f72ff25f83", "server.cjs": "d928d4ccba28fc7d2eba7bf8029a81d1b36be944fc426e3a40c9940cf543e686"}
NAME="teyza-local"
USER="teyza_local_api"
ROOT=Path("/opt")/NAME
UNIT=Path("/etc/systemd/system")/(NAME+".service")
SITE=Path("/etc/nginx/sites-enabled/teyza-main-domain.conf")
AUTH=Path("/opt/teyza-commerce/current/owner-auth-compat.cjs")
DB=["runuser","-u","postgres","--","psql","-X","-Aqt","-w","-v","ON_ERROR_STOP=1","-d","teyza_staff","-f","-"]
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+REF+"/services/teyza-vps-registration/benefits/"

def need(condition,message):
    if not condition:
        raise RuntimeError(message)

def run(*args,data=None,ok=True):
    proc=subprocess.run([str(v) for v in args],input=data,capture_output=True,timeout=80)
    if ok and proc.returncode:
        if "psql" in args:
            print(proc.stderr.decode(errors="replace")[-600:])
        raise RuntimeError("Preflight or install command failed: "+str(args[0]))
    return proc

def text(*args,**kw):
    return run(*args,**kw).stdout.decode().strip()

def trusted(path):
    path=path.resolve(strict=True)
    for parent in (path,*path.parents):
        s=parent.stat()
        need(s.st_uid==0 and not s.st_mode&0o022,"Check ownership of "+str(parent))
    return path

def fetch(name):
    data=run("curl","--disable","--proto","=https","-fsS","--max-time","45",
             "--max-filesize","350000",BASE+name).stdout
    need(hashlib.sha256(data).hexdigest()==PINS[name],"File checksum mismatch: "+name)
    return data

def site_config(raw):
    anchor=b"location = /business-growth.html "
    need(raw.count(anchor)==1 and b"/local/" not in raw,"Route or insertion point differs")
    route=b"""location ^~ /local/ {
        client_max_body_size 12m;
        proxy_pass http://127.0.0.1:18813;
        proxy_read_timeout 55s;
        proxy_set_header Host teyza.co.za;
        proxy_set_header Authorization $http_authorization;
        proxy_set_header Origin $http_origin;
        proxy_set_header Cookie "";
        proxy_set_header Connection close;
    }
    """
    return raw.replace(anchor,route+anchor)

def atomic(path,body):
    s=path.stat()
    fd,tmp=tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            os.fchown(f.fileno(),s.st_uid,s.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(s.st_mode))
            f.write(body)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp,path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)

def probe(public):
    options=["--resolve","teyza.co.za:443:127.0.0.1"] if public else []
    url=("https://teyza.co.za" if public else "http://127.0.0.1:18813")+"/local/"
    for i in range(14):
        r=run("curl","--disable","--noproxy","*","-fsS","--max-time","10",*options,url+"health",ok=False)
        if not r.returncode and json.loads(r.stdout)==dict(ok=True,version=1,chargesEnabled=False):
            code=text("curl","--disable","--noproxy","*","-sS","--max-time","10",*options,
                      "-o","/dev/null","-w","%{http_code}","-H","Content-Type: application/json","-d","{}",url+"v1")
            need(code=="401","Unsigned request should fail")
            return
        time.sleep(1)
    raise RuntimeError("Health check failed")

def unit(node,modules,key):
    return f"""[Unit]
Description=Teyza Local and merchant benefits
After=network-online.target postgresql.service
[Service]
Type=simple
User={USER}
Group={USER}
WorkingDirectory={ROOT}
Environment=NODE_PATH={modules}
Environment=TEYZA_FIREBASE_WEB_API_KEY={key}
ExecStart={node} {ROOT}/server.cjs
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
PrivateDevices=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
MemoryMax=768M
TasksMax=96
UMask=0077
[Install]
WantedBy=multi-user.target
"""

def main(apply):
    for cmd in ["nginx","curl","systemctl","runuser","psql","useradd","getent","ss"]:
        need(shutil.which(cmd),"Required command missing: "+cmd)
    need(Path("/usr/bin/ffmpeg").is_file(),"Install ffmpeg on the VPS to process photos and video.")
    need("libx264" in text("/usr/bin/ffmpeg","-hide_banner","-encoders"),"ffmpeg needs libx264")
    need(not ROOT.exists() and not UNIT.exists() and not ROOT.is_symlink() and not UNIT.is_symlink(),"Installation already present. Inspect before continuing.")
    need(not text("ss","-H","-ltn","sport = :18813"),"Local port is already in use.")
    for key in ["passwd","group"]:
        need(run("getent",key,USER,ok=False).returncode==2,"Existing OS account needs inspection")
    pid=text("systemctl","show","teyza-commerce.service","-p","MainPID","--value")
    need(pid.isdigit() and int(pid)>1,"Existing commerce server is unavailable")
    node=trusted(Path("/proc")/pid/"exe")
    env=dict(s.split("=",1) for s in shlex.split(text("systemctl","show","teyza-commerce.service","-p","Environment","--value")) if "=" in s)
    modules=trusted(Path(env["NODE_PATH"]))
    auth=trusted(AUTH)
    key=env.get("TEYZA_FIREBASE_WEB_API_KEY","")
    need(re.fullmatch(r"AIza[A-Za-z0-9_-]{30,80}",key),"Commerce sign-in configuration missing")
    need(all(re.fullmatch(r"/opt/[A-Za-z0-9_./-]+",str(p)) for p in (node,modules,auth)),"Unexpected runtime paths")
    need(text("/usr/bin/env","NODE_PATH="+str(modules),node,"-p","typeof require('pg').Pool+typeof require('"+str(auth)+"').createVerifier")=="functionfunction","Authentication or database driver unavailable")
    site=trusted(SITE)
    raw=site.read_bytes()
    config=site_config(raw)
    dump=run("nginx","-T").stdout
    need(dump.count(raw)==1 and b"/local/" not in dump,"Unexpected nginx configuration")
    files={n:fetch(n) for n in PINS}
    for n,body in files.items():
        if n.endswith(".cjs"):
            run(node,"--check","-",data=body)
    sql=files["schema.sql"].strip()
    need(sql.startswith(b"--") and sql.endswith(b"COMMIT;") and sql.count(b"COMMIT;")==1,"Migration must be atomic")
    run(*DB,data=sql[:-7]+b"""
    SET LOCAL ROLE teyza_local_api;
    SELECT count(*) FROM tz_local.shops;
    SELECT * FROM tz_local.stock LIMIT 0;
    SELECT * FROM tz_local.orders LIMIT 0;
    ROLLBACK;""")
    print("Preflight passed. Database test rolled back. No billing or delivery changes.")
    if not apply:
        return
    save=Path(tempfile.mkdtemp(prefix="teyza-local-backup-",dir="/root"))
    (save/"nginx-original.conf").write_bytes(raw)
    print("Private configuration backup:",save)
    need(site.read_bytes()==raw and run("nginx","-T").stdout==dump,"Configuration changed during preflight")
    edited=False
    try:
        run("useradd","--system","--user-group","--no-create-home","--shell","/usr/sbin/nologin",USER)
        ROOT.mkdir()
        ROOT.chmod(0o755)
        for n,body in files.items():
            if n.endswith(".cjs"):
                path=ROOT/n
                path.write_bytes(body)
                path.chmod(0o644)
        run("runuser","-u",USER,"--","env","NODE_PATH="+str(modules),node,"-e","require('pg');require('"+str(AUTH)+"');require('"+str(ROOT/"server.cjs")+"')")
        UNIT.write_text(unit(node,modules,key))
        UNIT.chmod(0o600)
        run(*DB,data=sql)
        need(text("runuser","-u",USER,"--","psql","-X","-w","-h","/var/run/postgresql","-U",USER,"-d","teyza_staff","-Atc","SELECT current_user")==USER,"Dedicated peer authentication failed")
        run("systemctl","daemon-reload")
        run("systemctl","start",UNIT.name)
        probe(False)
        need(site.read_bytes()==raw,"Site changed during install")
        atomic(site,config)
        edited=True
        run("nginx","-t")
        run("systemctl","reload","nginx")
        probe(True)
        run("systemctl","enable",UNIT.name)
    except BaseException:
        if edited and site.read_bytes()==config:
            atomic(site,raw)
            run("nginx","-t")
            run("systemctl","reload","nginx")
        if UNIT.exists():
            run("systemctl","disable","--now",UNIT.name,ok=False)
        print("Install stopped. Existing database records are retained. Inspect the new service before retrying.")
        raise
    print("Teyza Local health and authentication checks passed. Verify on pilot accounts before distribution.")

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("action",choices=["preflight","install"],nargs="?",default="preflight")
    args=parser.parse_args()
    os.umask(0o077)
    need(os.geteuid()==0,"Run on the Ubuntu VPS as root")
    with open("/run/teyza-local-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        main(args.action=="install")
