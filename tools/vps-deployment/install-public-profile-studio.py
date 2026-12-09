#!/usr/bin/env python3
"""Upgrade the live Advertising Studio without changing payment admission or receiver.
Requires deployed premium advertising, complimentary studio and dedicated menu.
The database change is transactional and retained if an asset rollout fails.
"""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time

COMMIT="f5f3cd092933d93c4a93d0855a614b66af03206a"
PINS={
    "sql":("services/teyza-vps-registration/commerce/017_public_profile_studio.sql","27b4063754f897c9b5dc38efc8d3da36b28cc968"),
    "prior16":("services/teyza-vps-registration/commerce/016_ad_templates.sql","1708fc615fb44ef7d39c9afb186962d9a95120b7"),
    "studio":("services/teyza-vps-registration/commerce/admin-ad-studio-v4.cjs","76ad29fb616c1ffad2c396bab19c8237694ce4c2"),
    "ui":("services/teyza-vps-registration/commerce/admin-ad-navigation-ui-v4.js","c678a7b11996992afdd7c760fef9fe9cfee912b5"),
}
MANAGER=Path("/opt/teyza-growth-admin/install-address-only-advertising.py")
MANAGER_PIN="0253a07467b7f0ac1b35f48bb632f752f80b1fe2"
OLD_UI="37712c54c586200007c7a0e4b100f5e541eac23c"
OLD_ROUTE=b"/admin/staff-v72-advertising-studio-v3.js"
NEW_ROUTE=b"/admin/staff-v72-advertising-studio-v4.js"
OLD_ASSET="app-advertising-studio-v3.js"
NEW_ASSET="app-advertising-studio-v4.js"
GROWTH=Path("/opt/teyza-business-growth-site")
RUNTIME=Path("/opt/teyza-approved-location/premium-ad-runtime.cjs")
OLD_ASSETS={"studio":"c8eba2163cba6c850915ccf3a53ce03e111e94ae"}
REPLACED={"admin_ad_studio(bytea,integer,text)":"prior16"}
NEW=("admin_public_contacts(bytea,text,boolean,boolean,text,boolean)","admin_public_storefront(bytea,text,uuid,bytea,text,boolean)")
TABLE="admin_public_contact_audit"

def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(raw):return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def trusted(path):
    need(path.is_file() and not path.is_symlink() and path.resolve()==path,"Unexpected source file: "+path.name)
    for p in (path,*path.parents):
        s=p.stat();need(s.st_uid==0 and not s.st_mode&0o022,"Untrusted source path: "+path.name)
    return path.read_bytes()
def fetch(key):
    path,pin=PINS[key];need(re.fullmatch(r"[0-9a-f]{40}",pin) is not None,"Malformed source pin")
    result=subprocess.run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--retry","2","--max-time","45","--max-filesize","500000",
       "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+COMMIT+"/"+path],capture_output=True,timeout=60)
    need(result.returncode==0 and blob(result.stdout)==pin,"Pinned source mismatch: "+key)
    return result.stdout
def load():
    need(blob(trusted(MANAGER))==MANAGER_PIN,"Existing address manager differs")
    spec=importlib.util.spec_from_file_location("address",MANAGER)
    address=importlib.util.module_from_spec(spec);spec.loader.exec_module(address)
    _,g=address.load()
    return address,g
def one(raw,a,b):
    need(raw.count(a)==1,"Existing source anchor differs: "+a[:100].decode("ascii"))
    return raw.replace(a,b,1)
def bundle_candidate(raw,ui):
    pos=raw.rfind(b"\n// Session-bound Admin growth centre.")
    need(pos>=0 and blob(raw[pos+1:])==OLD_UI,"Dedicated Advertising Studio release not found")
    need(b"function isVerificationAdmin(){return !!token&&identity?.role==='admin'&&identity.scope==='full';}" in raw[:pos],"Existing Admin role guard differs")
    return raw[:pos+1]+ui
def gateway_candidate(raw):
    old=b"'"+OLD_ROUTE+b"':['"+OLD_ASSET.encode()+b"','text/javascript; charset=utf-8']"
    new=b"'"+NEW_ROUTE+b"':['"+NEW_ASSET.encode()+b"','text/javascript; charset=utf-8']"
    if new in raw:
        need(raw.count(new)==1 and raw.count(old)==1,"Unexpected versioned gateway mapping")
        return raw
    return one(raw,old,old+b","+new)
def index_candidate(raw):
    old=b'src="'+OLD_ROUTE+b'"';new=b'src="'+NEW_ROUTE+b'"'
    need(raw.count(b'id="advertising-studio"')==1,"Advertising Studio section missing")
    if new in raw:
        need(raw.count(new)==1 and old not in raw,"Mixed Admin asset references")
        return raw
    return one(raw,old,new)
def function_hash(sql,sig):
    name=sig.split("(")[0]
    found=re.findall(rb"CREATE(?: OR REPLACE)? FUNCTION teyza_registration\."+name.encode()+rb"\(.*?AS \$fn\$(.*?)\$fn\$;",sql,re.S)
    need(len(found)==1,"Unexpected SQL definition: "+name)
    return hashlib.sha256(found[0]).hexdigest()
def installed_hash(m,sig):
    return m.psql("SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='teyza_registration."+sig+"'::regprocedure")
def schema(m,data):
    state=m.psql("SELECT (to_regclass('teyza_registration."+TABLE+"') IS NOT NULL)::int,"+",".join("(to_regprocedure('teyza_registration."+sig+"') IS NOT NULL)::int" for sig in NEW))
    if state=="0|0|0":
        for sig,key in REPLACED.items():
            need(installed_hash(m,sig)==function_hash(data[key],sig),"Existing SQL definition differs: "+sig)
        m.command(m.PSQL+["-w","-f","-"],data=data["sql"],timeout=60)
    else:need(state=="1|1|1","Partial public profile migration; review required")
    for sig in (*REPLACED,*NEW):
        need(installed_hash(m,sig)==function_hash(data["sql"],sig),"Installed SQL definition differs: "+sig)
    need(m.psql("SELECT (relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>relowner))::text FROM pg_class WHERE oid='teyza_registration."+TABLE+"'::regclass")=="true","Unexpected public contact audit permissions")
    for sig in NEW:
        need(m.psql("SELECT (p.prosecdef AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND has_function_privilege('teyza_real_review',p.oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee NOT IN (p.proowner,(SELECT oid FROM pg_roles WHERE rolname='teyza_real_review'))))::text FROM pg_proc p WHERE p.oid='teyza_registration."+sig+"'::regprocedure")=="true","Unexpected public profile permission")
    print("AUTHORIZED STOREFRONT AND VERIFIED CONTACT AUDIT SCHEMA: VERIFIED",flush=True)
def install(address,g):
    m=g.m;merchant=m.UNITS[0];pay=g.duration.verified_live();state=address.health(g);baseline=m.public_baseline();merchant_pid=m.output(["systemctl","show",merchant,"-p","MainPID","--value"])
    g.wait_review();g.wait_staff();g.duration.verify_merchant()
    pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Staff service not active")
    node=m.root_path(Path("/proc")/pid/"exe")
    data={k:fetch(k) for k in PINS}
    root=g.STAFF;old_path=root/OLD_ASSET;new_path=root/NEW_ASSET
    old=trusted(old_path);js=bundle_candidate(old,data["ui"])
    gateway=root/"gateway.cjs";index=root/"index.html"
    old_gateway=trusted(gateway);old_index=trusted(index)
    after_gateway=gateway_candidate(old_gateway);after_index=index_candidate(old_index)
    existing=trusted(new_path) if os.path.lexists(new_path) else None
    need(existing is None or existing==js,"Unexpected new browser bundle")
    paths={"studio":g.REVIEW_ROOT/"commerce/admin-ad-studio.cjs"}
    plan={}
    for key,path in paths.items():
        before=trusted(path)
        need(blob(before) in (OLD_ASSETS[key],PINS[key][1]),"Unexpected installed advertising source: "+key)
        plan[key]=(path,before,data[key],path.stat())
    plan.update({"browser":(new_path,existing,js,old_path.stat()),"gateway":(gateway,old_gateway,after_gateway,gateway.stat()),"index":(index,old_index,after_index,index.stat())})
    with tempfile.TemporaryDirectory(prefix="teyza-public-profile-check-",dir="/root") as d:
        for key in ("studio","browser","gateway"):
            p=Path(d)/(key+(".mjs" if key=="js" else ".cjs"));p.write_bytes(plan[key][2]);m.command([node,"--check",p])
    g.checked_admin_probe("/admin/registrations/real/growth-ad-studio",401,post=True)
    g.duration.checked_probe("/api/commerce/v1/ad-builder",401,True,"POST","{}")
    backup=Path(tempfile.mkdtemp(prefix="teyza-public-profile-backup-",dir="/root"))
    for key,(path,before,_,_) in plan.items():
        if before is not None:m.write_private(backup/key,before)
    m.write_private(backup/"manifest.json",json.dumps({k:str(v[0]) for k,v in plan.items()}).encode())
    changed=[];restarted=[]
    try:
        need(g.duration.verified_live()==pay and address.health(g)==state and m.public_baseline()==baseline,"Concurrent production change")
        schema(m,data)
        for key in ("studio","browser","gateway","index"):
            path,before,after,metadata=plan[key]
            need((before is None and not os.path.lexists(path)) or (before is not None and path.read_bytes()==before),"Concurrent source change: "+key)
            if before==after:continue
            g.atomic(path,after,metadata);changed.append(key)
        for unit,keys in ((g.REVIEW_UNIT,("studio",)),(g.STAFF_UNIT,("browser","gateway","index"))):
            if any(key in changed for key in keys):
                restarted.append(unit);m.command(["systemctl","restart",unit],timeout=60)
        for attempt in range(15):
            try:g.location.verify_merchant(False);break
            except (RuntimeError,ValueError,OSError):
                if attempt==14:raise
                time.sleep(2)
        g.wait_review();g.wait_staff();g.duration.verify_merchant()
        need(g.checked_admin_probe("/admin/",200)==after_index,"New Admin HTML not served")
        need(g.checked_admin_probe(NEW_ROUTE.decode(),200)==js,"New Admin browser bundle not served")
        need(g.checked_admin_probe(OLD_ROUTE.decode(),200)==old,"Previous browser bundle changed")
        g.checked_admin_probe("/admin/registrations/real/growth-ad-studio",401,post=True)
        g.checked_admin_probe("/internal/registration-review/growth-ad-studio",403,post=True,socket=g.SOCKET,invalid=True)
        g.duration.checked_probe("/api/commerce/v1/ad-builder",401,True,"POST","{}")
        empty="00000000-0000-4000-8000-000000000000"
        g.duration.checked_probe("/api/commerce/v1/ad-image?id="+empty+"&v="+empty,404)
        feed=json.loads(g.duration.checked_probe("/api/commerce/v1/ads?latitude=-29.85&longitude=31.02&radius=3000",200))
        need(feed.get("ok") is True and feed.get("schema")==1 and isinstance(feed.get("ads"),list) and len(feed["ads"])<=8 and all(x.get("publicationState")=="published" and x.get("campaignType") in ("paid_seller","admin_promotion") and x.get("templateKey") in ("classic_teyza","corporate_blue","retail_sale","food_dark","food_bright","training_workshop") for x in feed["ads"]),"Public approved ad feed differs")
        need(g.duration.verified_live()==pay and address.health(g)==state and m.public_baseline()==baseline and m.output(["systemctl","show",merchant,"-p","MainPID","--value"])==merchant_pid,"Payment, admission, routing or merchant service changed")
    except BaseException:
        for key in reversed(changed):
            path,before,after,metadata=plan[key]
            need(path.read_bytes()==after,"Concurrent source change; private backup: "+str(backup))
            if before is None:path.unlink()
            else:g.atomic(path,before,metadata)
        for unit in restarted:m.command(["systemctl","restart",unit],timeout=60)
        print("AD ASSETS RESTORED; COMMITTED DATABASE MIGRATION RETAINED; PRIVATE BACKUP:",backup,flush=True)
        raise
    print("AUTHORIZED PUBLIC BUSINESS PROFILE CONTROLS: LIVE",flush=True)
    print("STOREFRONT PHOTO AND VERIFIED CONTACT PUBLICATION: LIVE",flush=True)
    print("SAVED BUSINESS ADDRESS MAP LOOKUP: LIVE",flush=True)
    print("PUBLISHED CAMPAIGNS AT FIXED TEST LOCATION:",len(feed["ads"]),flush=True)
    print("PAYSTACK RECEIVER, PAYMENT ADMISSION AND HISTORICAL ACCOUNTS UNCHANGED",flush=True)
    print("PRIVATE ROLLBACK BACKUP:",backup,flush=True)

def main():
    parser=argparse.ArgumentParser();parser.add_argument("operation",choices=["install"]);parser.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    address,g=load()
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(address,g)
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,subprocess.TimeoutExpired) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
