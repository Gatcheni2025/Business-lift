#!/usr/bin/env python3
"""Install authenticated listing chat on the shopper commerce service."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

UNIT = "teyza-commerce.service"
RELEASE = "76ed15bd6c4fba7adca5df7badcb6ec956deee56"
PINS = {"019_listing_chat.sql":"bcf5efe24b391fa58cba5ee42b8d4128016d22d1",
        "merchant-gateway.cjs":"94af1906e2652123d5c52babddcfa44e0c028c7f"}
OLD = "5b5cbc3d59378ed691eb8c199d13516700935eab"
ROOT = Path("/opt/teyza-listing-chat")
CONF = Path("/etc/systemd/system/teyza-commerce.service.d/60-listing-chat.conf")
SIG = "teyza_registration.listing_chat(text,text,text,text,text,jsonb)"
PSQL = ["runuser","-u","postgres","--","psql","-X","-w","-Atq","-v","ON_ERROR_STOP=1","-d","teyza_staff"]


def require(ok,msg):
    if not ok: raise RuntimeError(msg)


def run(cmd, data=None, timeout=60):
    return subprocess.run(cmd,input=data,capture_output=True,check=True,timeout=timeout).stdout


def sql(q):
    return run(PSQL+["-c",q]).decode().strip()


def git_hash(data):
    return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()


def trusted(path):
    require(path.resolve()==path, "Unexpected link: "+str(path))
    for item in (path,*path.parents):
        meta=item.stat()
        require(meta.st_uid==0 and not meta.st_mode & 0o022, "Unexpected permissions: "+str(item))


def write_new(path, data):
    trusted(path.parent)
    if path.exists() or path.is_symlink():
        trusted(path)
        require(path.read_bytes()==data, "A different configuration already exists: "+str(path))
        return
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        tmp=Path(f.name)
        try:
            f.write(data); f.flush(); os.fchmod(f.fileno(),0o644)
            os.link(tmp,path)
        finally: tmp.unlink(missing_ok=True)


def pid():
    return int(run(["systemctl","show",UNIT,"-p","MainPID","--value"]).strip())


def health():
    for base in ("http://127.0.0.1:18791","https://teyza.co.za"):
        data=json.loads(run(["curl","--disable","-fsS","--max-time","15",base+"/api/commerce/v1/health"]))
        require(data.get("ok") is True and data.get("merchantEnabled") is True,"Merchant health unavailable")


def install():
    require(os.geteuid()==0,"Run in the registration VPS root shell")
    active=Path("/opt/teyza-commerce/current/commerce/merchant-gateway.cjs").resolve(strict=True)
    require(active.is_relative_to("/opt/teyza-commerce"),"Unexpected release path");trusted(active)
    require(git_hash(active.read_bytes())==OLD,"Installed merchant gateway differs from the supported release")
    health()
    sources={}
    for name,pin in PINS.items():
        url="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+RELEASE+"/services/teyza-vps-registration/commerce/"+name
        data=run(["curl","--disable","--proto","=https","-fsS","--max-time","45",url])
        require(git_hash(data)==pin,"Release source check failed: "+name)
        sources[name]=data
    previous_pid=pid()
    require(previous_pid>1,"Shopper service is inactive")
    node=Path("/proc")/str(previous_pid)/"exe"
    run([str(node.resolve(strict=True)),"--check","-"],sources["merchant-gateway.cjs"])
    ROOT.mkdir(mode=0o755,exist_ok=True);trusted(ROOT)
    module=ROOT/"merchant-gateway.cjs"
    write_new(module,sources[module.name])
    trusted(CONF.parent)
    mapping=("[Service]\nBindReadOnlyPaths="+str(module)+":"+str(active)+"\n").encode()
    existing=CONF.exists()
    if existing:
        trusted(CONF);require(CONF.read_bytes()==mapping,"A different chat service override exists")
    marker=PINS["019_listing_chat.sql"]
    if sql("SELECT to_regprocedure('"+SIG+"') IS NULL")=="t":
        migration=sources["019_listing_chat.sql"].replace(b"COMMIT;",("COMMENT ON FUNCTION "+SIG+" IS '"+marker+"';\nCOMMIT;").encode())
        run(PSQL,migration)
    require(sql("SELECT obj_description(to_regprocedure('"+SIG+"'),'pg_proc')") == marker,"Unexpected chat migration version")
    require(sql("SELECT has_function_privilege('teyza_commerce_api','"+SIG+"','EXECUTE') AND NOT has_table_privilege('teyza_commerce_api','teyza_registration.listing_chat_messages','SELECT')")=="t","Chat role configuration differs")
    def running_copy(process):
        return Path("/proc",str(process),"root",str(active).lstrip("/")).read_bytes()
    if existing and git_hash(running_copy(previous_pid))==PINS[module.name]:
        print("BUSINESS CHAT VERIFIED LIVE");return
    write_new(CONF,mapping)
    try:
        run(["systemctl","daemon-reload"]);run(["systemctl","restart",UNIT])
        for retry in range(10):
            try: health();break
            except (RuntimeError,subprocess.SubprocessError):
                if retry==9:raise
                time.sleep(1)
        require(git_hash(running_copy(pid()))==PINS[module.name],"Running service did not mount the chat gateway")
    except BaseException:
        if not existing:
            require(CONF.read_bytes()==mapping,"Service override changed during installation")
            CONF.unlink();run(["systemctl","daemon-reload"]);run(["systemctl","restart",UNIT])
        raise
    print("BUSINESS CHAT VERIFIED LIVE")


if __name__=="__main__":
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        install()
