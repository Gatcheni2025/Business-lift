#!/usr/bin/env python3
"""Upgrade the running Share & Earn schema 2 deployment, preserving its key and data.
Run only after the exact candidate passes CI. Does not modify nginx, commerce or billing.
"""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import stat
import subprocess
import tempfile
import time

REPO = "Gatcheni2025/Business-lift"
OLD = "bf824d2f2d753117d5158a55bdc2618dc0695f5b"
HELPER = "tools/vps-deployment/install-share10-referrals.py"
HELPER_HASH = "3baa33c51daaba56243543df623db4e0bd7bc184"
PREFIX = "services/teyza-vps-registration/"
MIGRATION = PREFIX+"referrals/003_continuing_rewards.sql"
PINS = {
    MIGRATION: "87312a862e461343a3a22467652c33895b40b1f2",
    PREFIX+"referrals/referral-gateway.cjs": "bcce5024bd8800d378d73e25cf1bc72483713826",
    PREFIX+"referrals/referral-runtime.cjs": "b2bd6e839b940132b5c7c1ba23ef9eed396175da",
    PREFIX+"referrals/review-referral-claims.cjs": "bb78d1c96be5282c967b0279dfbf6b99b96ef6e6",
    "web/app-first/public/referral.html": "0c4bf120e450695c950b14d1757dccd8689c82c8",
    "web/app-first/public/js/referral-entry.js": "5d43a56d85135c49f392378ff63e552f0a1194a7",
}

def need(ok, message):
    if not ok:
        raise RuntimeError(message)

def blob(data):
    return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()

def download(commit, path, digest):
    data = subprocess.check_output(["curl","--disable","--noproxy","*","--proto","=https",
        "-fsS","--max-time","40","--max-filesize","1000000",
        f"https://raw.githubusercontent.com/{REPO}/{commit}/{path}"],timeout=45)
    need(blob(data)==digest,"Source fingerprint differs: "+path)
    return data

def installed(path):
    return path.removeprefix(PREFIX) if path.startswith(PREFIX) else "site/"+path.removeprefix("web/app-first/public/")

def verify_health(m,version):
    for public in (False,True):
        code,body=m["probe"]("/api/referrals/v1/health",public=public)
        r=json.loads(body)
        need(code==200 and r.get("ok") is True and r.get("schema")==version
          and r.get("referralsEnabled") is True and r.get("share10") is True
          and r.get("automaticPayouts") is False,"Referral health did not match schema "+str(version))
        if version==3:
            need(r.get("continuingRewards") is True,"Continuing rewards unavailable")

def wait_health(m,version):
    for i in range(15):
        try:
            verify_health(m,version)
            return
        except (RuntimeError,ValueError,OSError):
            if i==14:
                raise
            time.sleep(2)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("operation",choices=["preflight","install"])
    parser.add_argument("--commit",required=True)
    args=parser.parse_args()
    os.umask(0o077)
    os.chdir("/")
    need(os.geteuid()==0,"Root required")
    need(re.fullmatch(r"[a-f0-9]{40}",args.commit),"Exact reviewed commit required")
    with open("/run/lock/teyza-referrals-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        with tempfile.TemporaryDirectory(prefix="teyza-referrals-v3-",dir="/root") as tmp:
            helper=Path(tmp)/"helper.py"
            helper.write_bytes(download(OLD,HELPER,HELPER_HASH))
            m=runpy.run_path(str(helper))
            run,sql,text=m["run"],m["sql"],m["text"]
            root=m["ROOT"]
            need(text(["systemctl","is-active",m["UNIT"]])=="active","Existing referral runtime is not active")
            verify_health(m,2)
            need(sql("SELECT count(*) FROM pg_tables WHERE schemaname='teyza_referrals'")=="9",
                 "Existing referral schema differs; inspect rather than reinstall")
            key=m["trusted"](m["ETC"]/"referral-key")
            need(key.stat().st_size==32 and stat.S_IMODE(key.stat().st_mode)==0o640,
                 "Existing encryption credential differs")
            for path,digest in m["PINS"].items():
                target=m["trusted"](root/installed(path))
                need(blob(target.read_bytes())==digest,"Installed file differs: "+installed(path))
            candidates={path:download(args.commit,path,digest) for path,digest in PINS.items()}
            pid=text(["systemctl","show",m["UNIT"],"-p","MainPID","--value"])
            node=m["trusted"](Path("/proc")/pid/"exe")
            for path,data in candidates.items():
                if path.endswith((".js",".cjs")):
                    run([node,"--check","-"],data)
            print("SCHEMA 2 LIVE; EXISTING FILES, ENCRYPTION KEY AND UPGRADE PINS VERIFIED.",flush=True)
            if args.operation=="preflight":
                return
            backup=Path(tempfile.mkdtemp(prefix="teyza-referrals-v3-backup-",dir="/root"))
            # Preserve only the files that change, plus the referral namespace.
            old={}
            for path in candidates:
                if path==MIGRATION:
                    continue
                target=root/installed(path)
                data=target.read_bytes()
                old[target]=(data,stat.S_IMODE(target.stat().st_mode))
                dest=backup/installed(path)
                dest.parent.mkdir(parents=True,exist_ok=True)
                dest.write_bytes(data)
            print("Private rollback backup:",backup,flush=True)
            migrated=False
            stopped=False
            try:
                run(["systemctl","stop",m["UNIT"]])
                stopped=True
                with (backup/"referrals.dump").open("wb") as out:
                    proc=subprocess.run(["runuser","-u","postgres","--","pg_dump",
                        "-Fc","-n","teyza_referrals","-d","teyza_staff"],stdout=out,stderr=subprocess.PIPE,timeout=300)
                need(proc.returncode==0 and (backup/"referrals.dump").stat().st_size>0,
                     "Referral database backup failed")
                run(m["PSQL"],candidates[MIGRATION],timeout=120)
                migrated=True
                for path,data in candidates.items():
                    if path!=MIGRATION:
                        target=root/installed(path)
                        m["atomic"](target,data,old[target][1])
                run(["systemctl","start",m["UNIT"]])
                wait_health(m,3)
                for path in ["/referral.html","/js/referral-entry.js"]:
                    code,body=m["probe"](path)
                    need(code==200 and body==candidates["web/app-first/public"+path],
                         "Public referral landing page did not update: "+path)
                for service in ["nginx.service","teyza-commerce.service","teyza-staff.service"]:
                    need(text(["systemctl","is-active",service])=="active",service+" unavailable")
            except BaseException:
                if stopped:
                    run(["systemctl","stop",m["UNIT"]],allow_fail=True)
                    for target,(data,mode) in old.items():
                        m["atomic"](target,data,mode)
                    run(["systemctl","start",m["UNIT"]],allow_fail=True)
                    try:
                        wait_health(m,2)
                        print("Original referral runtime restored.",flush=True)
                    except Exception:
                        print("Original runtime could not be verified; inspect service status.",flush=True)
                if migrated:
                    print("Additive migration retained to prevent data loss. Do not reinstall or retry blindly.",flush=True)
                raise
            print("SHARE & EARN SCHEMA 3 LIVE. R50 UNLOCKS R1; AUTOMATIC PAYOUTS DISABLED.",flush=True)

if __name__=="__main__":
    try:
        main()
    except Exception as exc:
        print("STOPPED:",str(exc))
        raise SystemExit(1)
