#!/usr/bin/env python3
"""Publish a dedicated full-Admin Advertising Studio menu and workspace.
Only the staff portal HTML, static asset mapping and a new browser bundle
change. No database migration, merchant, registration or payment restart.
"""
import argparse
import fcntl
import hashlib
import importlib.util
import os
from pathlib import Path
import re
import subprocess
import tempfile

COMMIT="85c42916976627f25b1b1bb1f680b4572a670ac2"
P="services/teyza-vps-registration/commerce/"
PINS={
 "ui":(P+"admin-ad-navigation-ui.js","c1a0801c894d1d4dee9d118ed207204d2f7512b7"),
 "panel":(P+"admin-ad-studio-panel.html","afa193f2917bb266d29988a187b3ad9da39badae"),
}
OLD_UI="19e0362a02b53fc86a74e50750deca8187cbafe6"
MANAGER=Path("/opt/teyza-growth-admin/install-address-only-advertising.py")
MANAGER_PIN="0253a07467b7f0ac1b35f48bb632f752f80b1fe2"
OLD_ROUTE=b"/admin/staff-v72-real-review.js"
NEW_ROUTE=b"/admin/staff-v72-advertising-studio.js"
OLD_ASSET="app-real-review.js"
NEW_ASSET="app-advertising-studio.js"

def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(raw):return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def trusted(path):
    need(path.is_file() and not path.is_symlink() and path.resolve()==path,"Unexpected source file: "+path.name)
    for parent in (path,*path.parents):
        s=parent.stat();need(s.st_uid==0 and not s.st_mode&0o022,"Untrusted source path: "+path.name)
    return path.read_bytes()
def fetch(key):
    path,pin=PINS[key];need(re.fullmatch(r"[0-9a-f]{40}",pin) is not None,"Malformed source hash")
    r=subprocess.run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--retry","2","--max-time","45","--max-filesize","500000",
       "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+COMMIT+"/"+path],capture_output=True,timeout=60)
    need(r.returncode==0 and blob(r.stdout)==pin,"Pinned navigation source differs: "+key)
    return r.stdout
def one(raw,a,b):
    need(raw.count(a)==1,"Existing Admin source anchor differs: "+a[:100].decode("ascii"))
    return raw.replace(a,b,1)
def bundle_candidate(raw,ui):
    pos=raw.rfind(b"\n// Session-bound Admin growth centre.")
    need(pos>=0 and blob(raw[pos+1:])==OLD_UI,"Existing Admin Studio asset is not the accepted release")
    shell=raw[:pos+1]
    # Existing full-Admin-only navigation array; never add NBC access.
    old=b"['business-verification','Business Verification'],['roster','Staff accounts']"
    shell=one(shell,old,b"['business-verification','Business Verification'],['advertising-studio','Advertising Studio'],['roster','Staff accounts']")
    # Existing show() iterates a fixed list of panel IDs.
    old=b"for(const id of ['overview','roster','directory','restricted','nbc-management','operations','performance','email-centre','crm','business-verification'])"
    shell=one(shell,old,old[:-2]+b",'advertising-studio'])")
    # Clear private content on navigation or role/session changes.
    start=b"function show(panel,title){closeMail();closeContact();"
    shell=one(shell,start,start+b"if(panel!=='advertising-studio')resetGrowthAdmin();if(panel==='advertising-studio'&&!isVerificationAdmin())return;")
    # The existing shell activates the target panel before its loading hooks.
    hook=b"if(panel==='business-verification'){loadVerification(0);"
    shell=one(shell,hook,b"if(panel==='advertising-studio'){initGrowthAdmin();void loadGrowthAdmin();}"+hook)
    shell=one(shell,b"organizeRealReviewWorkspace();initGrowthAdmin();",b"organizeRealReviewWorkspace();")
    need(shell.count(b"resetGrowthAdmin();")>=2 and b"function isVerificationAdmin(){return !!token&&identity?.role==='admin'&&identity.scope==='full';}" in shell,"Existing Admin identity or reset guard differs")
    return shell+ui
def gateway_candidate(raw):
    old=b"'"+OLD_ROUTE+b"':['app-real-review.js','text/javascript; charset=utf-8']"
    new=b"'"+NEW_ROUTE+b"':['app-advertising-studio.js','text/javascript; charset=utf-8']"
    if new in raw:
        need(raw.count(new)==1 and raw.count(old)==1,"Unexpected existing advertising asset mapping")
        return raw
    return one(raw,old,old+b","+new)
def index_candidate(raw,panel):
    old=b'src="'+OLD_ROUTE+b'"'
    new=b'src="'+NEW_ROUTE+b'"'
    if new in raw:
        need(raw.count(new)==1 and raw.count(panel)==1 and old not in raw,"Unexpected existing Advertising Studio HTML")
        return raw
    need(b'id="advertising-studio"' not in raw,"Partial Advertising Studio HTML")
    raw=one(raw,b'<section class="card" id="roster" hidden>',panel+b'\n<section class="card" id="roster" hidden>')
    return one(raw,old,new)
def load():
    need(blob(trusted(MANAGER))==MANAGER_PIN,"Existing address manager source differs")
    spec=importlib.util.spec_from_file_location("address",MANAGER)
    address=importlib.util.module_from_spec(spec);spec.loader.exec_module(address)
    _,g=address.load()
    return address,g
def verify(g,html,js,old):
    g.wait_staff()
    actual=g.checked_admin_probe("/admin/",200)
    need(actual==html,"Published Admin HTML differs from installed HTML")
    need(g.checked_admin_probe(NEW_ROUTE.decode(),200)==js,"Versioned Advertising Studio bundle not served")
    need(g.checked_admin_probe(OLD_ROUTE.decode(),200)==old,"Legacy browser bundle changed")
    g.checked_admin_probe("/admin/registrations/real/growth-ad-studio",401,post=True)
    print("PUBLIC ADMIN HTML, NEW MENU BUNDLE AND AUTHENTICATION: VERIFIED",flush=True)
def install(address,g):
    m=g.m
    pay=g.duration.verified_live();state=address.health(g);baseline=m.public_baseline()
    g.wait_review();g.wait_staff()
    pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Staff runtime not active")
    node=m.root_path(Path("/proc")/pid/"exe")
    root=g.STAFF;old_path=root/OLD_ASSET;new_path=root/NEW_ASSET
    gateway=root/"gateway.cjs";index=root/"index.html"
    old=trusted(old_path);data={k:fetch(k) for k in PINS}
    js=bundle_candidate(old,data["ui"])
    old_gateway=trusted(gateway);old_index=trusted(index)
    after_gateway=gateway_candidate(old_gateway);after_index=index_candidate(old_index,data["panel"])
    existing=trusted(new_path) if os.path.lexists(new_path) else None
    need(existing is None or existing==js,"Unexpected versioned browser bundle")
    with tempfile.TemporaryDirectory(prefix="teyza-ad-navigation-check-",dir="/root") as d:
        for name,source in (("gateway.cjs",after_gateway),("browser.cjs",js)):
            f=Path(d)/name;f.write_bytes(source);m.command([node,"--check",f])
    # The existing API must already reject unauthenticated requests.
    g.checked_admin_probe("/admin/registrations/real/growth-ad-studio",401,post=True)
    backup=Path(tempfile.mkdtemp(prefix="teyza-ad-navigation-backup-",dir="/root"))
    plan=[(new_path,existing,js,old_path.stat()),(gateway,old_gateway,after_gateway,gateway.stat()),(index,old_index,after_index,index.stat())]
    for path,before,_,_ in plan:
        if before is not None:m.write_private(backup/path.name,before)
    changed=[];restarted=False
    try:
        need(g.duration.verified_live()==pay and address.health(g)==state and m.public_baseline()==baseline,"Concurrent production change")
        for path,before,after,metadata in plan:
            need((before is None and not os.path.lexists(path)) or (before is not None and path.read_bytes()==before),"Concurrent Admin source change")
            if before==after:continue
            g.atomic(path,after,metadata);changed.append((path,before,after,metadata))
        if changed:
            restarted=True;m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
        verify(g,after_index,js,old)
        need(g.duration.verified_live()==pay and address.health(g)==state and m.public_baseline()==baseline,"Payment, admission or routing changed")
    except BaseException:
        for path,before,after,metadata in reversed(changed):
            need(path.read_bytes()==after,"Concurrent source change; private backup: "+str(backup))
            if before is None:path.unlink()
            else:g.atomic(path,before,metadata)
        if restarted:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
        print("STAFF UI RESTORED; PRIVATE BACKUP:",backup,flush=True)
        raise
    print("ADVERTISING STUDIO MAIN ADMIN MENU: LIVE",flush=True)
    print("CREATE AND MANAGE ADS / PAID SELLER APPROVALS: LIVE",flush=True)
    print("EXISTING PAYMENT AND REGISTRATION SERVICES UNCHANGED",flush=True)
    print("PRIVATE ROLLBACK BACKUP:",backup,flush=True)
def main():
    p=argparse.ArgumentParser();p.add_argument("operation",choices=["install"]);p.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    address,g=load()
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(address,g)
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,subprocess.TimeoutExpired) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
