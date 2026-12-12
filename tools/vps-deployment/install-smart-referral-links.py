#!/usr/bin/env python3
"""Install one short, OS-aware invitation route without touching referral data.
No APK upload, paid shortener, device fingerprinting, or changes to billing.
Existing association files are preserved; signing identities must be supplied
from the actual Play signing certificate and signed Apple app identity.
"""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import time

DOMAIN="https://teyza.co.za"
PACKAGE="com.asiyedriver.asiye"
APPLE_BUNDLE="za.co.teyza.shopper"
PLAY="https://play.google.com/store/apps/details?id="+PACKAGE
APPLE="https://apps.apple.com/za/app/id6827037733"
SITE=Path("/etc/nginx/sites-enabled/teyza-main-domain.conf")
ANCHOR=b"location = /referral.html "
DAL="/.well-known/assetlinks.json"
AASA="/.well-known/apple-app-site-association"
ROUTE=br'''location ^~ /i/ {
        access_log off;
        add_header Cache-Control "no-store" always;
        add_header Vary "User-Agent" always;
        if ($request_method !~ "^(GET|HEAD)$") { return 405; }
        if ($args != "") { return 400; }
        set $teyza_smart_referrer "";
        if ($uri ~ "^/i/([a-f0-9]{32})$") {
            set $teyza_smart_referrer "&referrer=teyza_invite%3D$1";
        }
        if ($uri !~ "^/i/([a-f0-9]{32})?$") { return 404; }
        if ($http_user_agent ~* "Android") {
            return 302 https://play.google.com/store/apps/details?id=com.asiyedriver.asiye$teyza_smart_referrer;
        }
        if ($http_user_agent ~* "iPhone|iPad|iPod|Macintosh") {
            return 302 https://apps.apple.com/za/app/id6827037733;
        }
        return 302 /download.html;
    }
    '''

def need(ok,msg):
    if not ok: raise RuntimeError(msg)

def run(args,timeout=30):
    p=subprocess.run([str(x) for x in args],capture_output=True,timeout=timeout)
    need(p.returncode==0,"Command failed: "+str(args[0])+" "+str(args[1] if len(args)>1 else ""))
    return p.stdout

def trusted(path):
    path=path.resolve(strict=True)
    for p in [path,*path.parents]:
        st=p.stat()
        need(st.st_uid==0 and not st.st_mode&0o022,"Untrusted path: "+str(p))
    return path

def atomic(path,data,mode):
    fd,name=tempfile.mkstemp(prefix=".teyza-smart-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            os.fchmod(f.fileno(),mode)
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(name,path)
    finally:
        if os.path.lexists(name):os.unlink(name)

def fingerprint(s):
    raw=s.replace(":","").strip().upper()
    need(re.fullmatch("[0-9A-F]{64}",raw),"Invalid public Android certificate SHA256")
    return ":".join(raw[i:i+2] for i in range(0,64,2))

def android_association(certs):
    return [{"relation":["delegate_permission/common.handle_all_urls"],
             "target":{"namespace":"android_app","package_name":PACKAGE,
             "sha256_cert_fingerprints":list(dict.fromkeys(fingerprint(c) for c in certs))}}]

def apple_association(app_id):
    need(re.fullmatch(r"[A-Z0-9]{10}\."+re.escape(APPLE_BUNDLE),app_id),
         "Use the signed Apple application-identifier, not an App Store numeric ID")
    return {"applinks":{"apps":[],"details":[{"appID":app_id,
             "paths":["/i/*","/referral.html","/referrals.html"]}]}}

def asset_block(path,value):
    body=json.dumps(value,separators=(",",":"),ensure_ascii=True)
    need("'" not in body and "$" not in body,"Unsafe association body")
    return (f"location = {path} {{\n        default_type application/json;\n"
            f'        add_header Cache-Control "no-cache" always;\n'
            f"        return 200 '{body}';\n    }}\n    ").encode()

def add_routes(raw,assets=()):
    need(raw.count(ANCHOR)==1,"Referral route anchor is not unique")
    if ROUTE not in raw:
        need(not re.search(rb"location\s+(?:\^~\s+|=\s+|~\*?\s+)?[\"']?/i/",raw),
             "Existing /i/ route requires inspection")
        raw=raw.replace(ANCHOR,ROUTE+ANCHOR,1)
    for path,body in assets:
        need(path.encode() not in raw,"Existing association must be preserved")
        raw=raw.replace(ANCHOR,asset_block(path,body)+ANCHOR,1)
    return raw

def probe(path,agent="Teyza-operator",method="GET"):
    b=run(["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1",
           "--max-time","12","--silent","--show-error","-A",agent,"-X",method,
           "-w","\n%{http_code}\n%{redirect_url}",DOMAIN+path])
    data,status,url=b.rsplit(b"\n",2)
    return int(status),url.decode(),data

def existing_json(path):
    status,_,body=probe(path)
    if status==404:return None
    if status==200:
        try:return json.loads(body)
        except ValueError:
            # Some sites return an HTML catch-all for nonexistent routes.
            need(body.lstrip().startswith(b"<"),"Unexpected association response")
            return None
    raise RuntimeError("Cannot safely inspect association "+path+": HTTP "+str(status))

def android_matches(actual,expected):
    if not isinstance(actual,list):return False
    wanted=set(expected[0]["target"]["sha256_cert_fingerprints"])
    actual_certs=set()
    for item in actual:
        if not isinstance(item,dict):continue
        target=item.get("target",{})
        if not isinstance(target,dict):continue
        if target.get("namespace")=="android_app" and target.get("package_name")==PACKAGE and \
          "delegate_permission/common.handle_all_urls" in item.get("relation",[]):
            actual_certs.update(fingerprint(c) for c in target.get("sha256_cert_fingerprints",[]))
    return wanted.issubset(actual_certs)

def apple_matches(actual,expected):
    if not isinstance(actual,dict):return False
    identity=expected["applinks"]["details"][0]["appID"]
    for item in actual.get("applinks",{}).get("details",[]):
        if not isinstance(item,dict):continue
        if item.get("appID")==identity and "/i/*" in item.get("paths",[]):return True
        if identity in item.get("appIDs",[]) and any(
            isinstance(c,dict) and c.get("/")=="/i/*" and not c.get("exclude")
            for c in item.get("components",[])):return True
    return False

def verify_routes():
    code="a"*32
    checks=[
        ("/i/"+code,"Mozilla/5.0 (Linux; Android 14)",302,PLAY+"&referrer=teyza_invite%3D"+code),
        ("/i/"+code,"Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)",302,APPLE),
        ("/i/"+code,"Mozilla/5.0 (iPad; CPU OS 18_0)",302,APPLE),
        ("/i/","Android",302,PLAY),
        ("/i/","iPhone",302,APPLE),
        ("/i/bad","Android",404,""),
        ("/i/"+code+"?url=https://example.invalid","Android",400,""),
    ]
    for path,agent,status,target in checks:
        actual,url,_=probe(path,agent)
        need((actual,url)==(status,target),"Smart invitation routing failed: "+agent+" HTTP "+str(actual))
    need(probe("/i/"+code,"Android","POST")[0]==405,"POST not denied")

def health():
    status,_,body=probe("/api/referrals/v1/health")
    value=json.loads(body)
    need(status==200 and value.get("schema") in (2,3) and value.get("referralsEnabled") is True
         and value.get("automaticPayouts") is False,"Referral service is not healthy")
    return value

def wait_for_verification(check, timeout=25, interval=1):
    """A successful systemctl reload only submits the Nginx reload request.
    Allow the new worker generation to begin serving before deciding to roll back.
    Every original acceptance check must still pass.
    """
    deadline=time.monotonic()+timeout
    attempts=0
    while True:
        attempts+=1
        try:
            check()
            if attempts>1:
                print("Live routes verified after Nginx reload settled.",flush=True)
            return
        except (RuntimeError,ValueError,OSError,subprocess.TimeoutExpired) as exc:
            if attempts==1:
                print("Waiting for live Nginx configuration:",str(exc),flush=True)
            remaining=deadline-time.monotonic()
            if remaining<=0:
                raise RuntimeError("Live routing still failed after reload verification window: "+str(exc)) from exc
            time.sleep(min(interval,remaining))

def report_route_status():
    # Report only HTTP statuses using synthetic codes, never customer links,
    # configuration contents, private credentials or unexpected redirect URLs.
    code="a"*32
    for label,path,agent in [
      ("legacy invitation","/referral.html","Android"),
      ("general smart link","/i/","Android"),
      ("Android smart link","/i/"+code,"Android"),
      ("iPhone smart link","/i/"+code,"iPhone"),
      ("Android association",DAL,"Android"),
    ]:
        try:
            status,_,_=probe(path,agent)
            print("LIVE DIAGNOSTIC:",label,"HTTP",status,flush=True)
        except Exception:
            print("LIVE DIAGNOSTIC:",label,"probe unavailable",flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("operation",choices=["preflight","install"])
    parser.add_argument("--android-sha256",action="append",default=[],
        help="Public Play app-signing certificate SHA256; may also include signed APK certificate")
    parser.add_argument("--apple-app-id",default="",
        help="Signed Apple application-identifier, e.g. TEAMID1234.za.co.teyza.shopper")
    args=parser.parse_args()
    os.umask(0o077)
    need(os.geteuid()==0,"Root operator required")
    with open("/run/lock/teyza-referrals-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        site=trusted(SITE)
        original=site.read_bytes();mode=stat.S_IMODE(site.stat().st_mode)
        before=run(["nginx","-T"])
        need(before.count(original)==1,"Active nginx site could not be verified")
        old_health=health()
        assets=[];verify=[]
        if args.android_sha256:
            expected=android_association(args.android_sha256)
            actual=existing_json(DAL)
            if actual is None:assets.append((DAL,expected))
            else:need(android_matches(actual,expected),"Existing Android association needs a safe merge")
            verify.append((DAL,expected,android_matches))
        if args.apple_app_id:
            expected=apple_association(args.apple_app_id)
            actual=existing_json(AASA)
            if actual is None:assets.append((AASA,expected))
            else:need(apple_matches(actual,expected),"Existing Apple association needs a safe merge")
            verify.append((AASA,expected,apple_matches))
        candidate=add_routes(original,assets)
        print("PREFLIGHT PASSED: referral service and managed nginx route verified.",flush=True)
        if args.operation=="preflight":return
        backup=None
        if candidate!=original:
            backup=Path(tempfile.mkdtemp(prefix="teyza-smart-link-backup-",dir="/root"))
            (backup/"nginx.conf").write_bytes(original)
        changed=False
        try:
            if candidate!=original:
                need(site.read_bytes()==original and run(["nginx","-T"])==before,
                     "Concurrent nginx change; aborting")
                atomic(site,candidate,mode);changed=True
                run(["nginx","-t"])
                need(run(["nginx","-T"])==before.replace(original,candidate,1),
                     "Unexpected nginx changes")
                run(["systemctl","reload","nginx"])
            def verify_live():
                verify_routes()
                for path,expected,match in verify:
                    need(match(existing_json(path),expected),"Association verification failed: "+path)
                need(health()==old_health,"Referral service changed")
            wait_for_verification(verify_live)
        except BaseException:
            if changed:
                report_route_status()
                need(site.read_bytes()==candidate,"Concurrent change; inspect backup")
                atomic(site,original,mode)
                run(["nginx","-t"]);run(["systemctl","reload","nginx"])
                print("Original nginx routes restored. Backup:",backup,flush=True)
            raise
        print("SMART REFERRAL STORE REDIRECTS VERIFIED")
        print("ANDROID APP ASSOCIATION:", "VERIFIED" if args.android_sha256 else "NOT CHECKED")
        print("APPLE APP ASSOCIATION:", "VERIFIED" if args.apple_app_id else "NOT CHECKED")
        print("Physical-device app-opening tests remain required.")

if __name__=="__main__":
    try:main()
    except Exception as exc:
        print("STOPPED:",exc)
        raise SystemExit(1)
