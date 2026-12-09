#!/usr/bin/env python3
"""Update only the public signup GPS step and confirm the served Javascript."""
import argparse
import fcntl
import hashlib
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile
import time

TARGET = Path("/opt/teyza-public-registration-site/registration-release/js/registration-real-evidence.mjs")
PUBLIC = "https://teyza.co.za/registration-release/js/registration-real-evidence.mjs"
BASE = "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/cb51934d7778658abd6eafdbf9e5632d9c36d584/web/app-first/public/js/"
VERSIONS = {
    "registration-real-evidence.mjs": "650661e292dd9928982d18eb1e2a557a603c1685",
    "registration-real-evidence-gps-v2.mjs": "1f94b725cb50db90bd0f43f4fc6b4620211bb01b",
}
START = b"   if(page===3){\n"
END = b"   if(page===4){\n"
OLD = b"let pos;try{pos=await new Promise((resolve,reject)=>geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,maximumAge:0,timeout:20000}));}"
NEW = b"""let pos;
     try {
      const options={enableHighAccuracy:true,maximumAge:0,timeout:20000};
      if(typeof geolocation.watchPosition!=='function'){
       pos=await new Promise((resolve,reject)=>geolocation.getCurrentPosition(resolve,reject,options));
      }else{
       pos=await new Promise((resolve,reject)=>{
        let watch,best,done=false;
        function finish(value,error){
         if(done)return;
         done=true;clearTimeout(timer);
         if(watch!==undefined)geolocation.clearWatch(watch);
         if(error)reject(error);else resolve(value);
        }
        const timer=setTimeout(()=>best?finish(best):finish(null,{code:3}),20000);
        try {
         watch=geolocation.watchPosition(value=>{
          const c=value?.coords,age=Date.now()-value?.timestamp;
          if(!c||!Number.isFinite(c.accuracy)||c.accuracy<=0||!Number.isFinite(age)||age< -30000||age>300000||
             !Number.isFinite(c.latitude)||c.latitude< -35||c.latitude> -22||!Number.isFinite(c.longitude)||c.longitude<16||c.longitude>33)return;
          if(!best||c.accuracy<best.coords.accuracy)best=value;
          if(c.accuracy<=100)finish(value);
         },error=>{
          if(error?.code===1)finish(null,error);
          else if(error?.code===3&&best)finish(best);
         },options);
         if(done)geolocation.clearWatch(watch);
        }catch(error){finish(null,error);}
       });
      }
     }"""
OLD_ERROR = b"catch{notice.textContent='Location could not be captured. Enable browser location permissions and try again, or save your address for Admin assistance.';return;}"
NEW_ERROR = b"""catch(error){
      notice.textContent=error?.code===1?'Location access is blocked. Allow location for teyza.co.za in your browser settings, then try again.':
       'Your phone could not get a location in time. At the shop, turn on precise location and tap the location button again.';
      return;
     }"""


def fetch(url):
    return subprocess.check_output(["curl", "--disable", "--proto", "=https", "-fsS", "--max-time", "25",
                                    "--max-filesize", "500000", "-H", "Cache-Control: no-cache", url],timeout=30)


def step(source):
    if source.count(START)!=1 or source.count(END)!=1:
        raise ValueError("Unrecognized signup steps")
    a,b=source.index(START),source.index(END)
    if a>=b:
        raise ValueError("Unrecognized signup order")
    return source[a:b]


def patched(source, old, v2):
    before=step(source)
    template=step(v2)
    if template.count(OLD)!=1 or template.count(OLD_ERROR)!=1:
        raise ValueError("Unexpected GPS implementation")
    updated=template.replace(OLD,NEW).replace(OLD_ERROR,NEW_ERROR)
    if before not in (step(old),template,updated):
        raise ValueError("The installed signup location step has separate changes requiring review")
    return source.replace(before,updated,1)


def install():
    if os.geteuid()!=0 or TARGET.resolve()!=TARGET:
        raise ValueError("Use the registration VPS root shell and its ordinary signup file")
    for p in (TARGET,*TARGET.parents):
        meta=p.stat()
        if meta.st_uid!=0 or meta.st_mode&0o022:
            raise ValueError("Unexpected ownership or permissions on the signup path")
    versions=[]
    for name,digest in VERSIONS.items():
        data=fetch(BASE+name)
        actual=hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()
        if actual!=digest:
            raise ValueError("Signup release source verification failed")
        versions.append(data)
    original=TARGET.read_bytes()
    candidate=patched(original,*versions)
    def served():
        return fetch(PUBLIC+"?gps_check="+str(time.time_ns()))
    if served()!=original:
        raise ValueError("Public signup is serving a different source than this VPS")
    if candidate==original:
        print("SIGNUP GPS VERIFIED LIVE")
        return
    backup=Path(tempfile.mkdtemp(prefix="teyza-signup-gps-",dir="/root"))/TARGET.name
    shutil.copy2(TARGET,backup)
    print("Signup backup:",backup,flush=True)
    def replace(expected,replacement):
        meta=TARGET.stat()
        with tempfile.NamedTemporaryFile(dir=TARGET.parent,suffix=".mjs",delete=False) as handle:
            temp=Path(handle.name)
        try:
            temp.write_bytes(replacement)
            node=shutil.which("node")
            if node:
                subprocess.run([node,"--check",temp],check=True)
            os.chown(temp,meta.st_uid,meta.st_gid)
            os.chmod(temp,stat.S_IMODE(meta.st_mode))
            if TARGET.read_bytes()!=expected:
                raise ValueError("Concurrent edit to the registration asset")
            os.replace(temp,TARGET)
        finally:
            temp.unlink(missing_ok=True)
    replace(original,candidate)
    try:
        if served()!=candidate:
            raise ValueError("Updated signup asset is not being served")
    except BaseException:
        replace(candidate,original)
        if served()!=original:
            raise ValueError("Recheck the public signup after restoring "+str(backup))
        raise
    print("SIGNUP GPS VERIFIED LIVE")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command",choices=["install"])
    parser.parse_args()
    os.umask(0o077)
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        install()
