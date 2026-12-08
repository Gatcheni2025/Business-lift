#!/usr/bin/env python3
"""Deploy the premium advertising studio without restarting Paystack.
Pinned release sources; private backup; scoped scanner access; rollback of
runtime, website, Admin asset and nginx. Additive SQL is legacy compatible.
"""
import argparse
import fcntl
import grp
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import stat
import struct
import subprocess
import tempfile
import time
import zlib

COMMIT="e3f6c382303e675c7f1ad93e1725a35a98addcfe"
P="services/teyza-vps-registration/"
W="web/app-first/public/"
MANAGER=Path("/opt/teyza-growth-admin/install-address-only-advertising.py")
MANAGER_PIN="0253a07467b7f0ac1b35f48bb632f752f80b1fe2"
ENTRY=Path("/opt/teyza-approved-location/approved-location-entry.cjs")
GROWTH=Path("/opt/teyza-business-growth-site")
SOCKET=Path("/run/teyza-real-evidence/image.sock")
SCANNER_GROUP="teyza_real_evidence"
GROUP_CONF=Path("/etc/systemd/system/teyza-commerce.service.d/20-ad-scanner.conf")
GROUP_BYTES=b"[Service]\nSupplementaryGroups=teyza_real_evidence\n"
BUILDER="/api/commerce/v1/ad-builder"
IMAGE="/api/commerce/v1/ad-image"
PINS={
 "sql":(P+"commerce/013_premium_ad_builder.sql","0744cff7f947d10ed7c376763ffde661214cf6ab"),
 "prior":(P+"commerce/012_address_only_advertising.sql","a153085917de601afcca1186b3e836e6f636005b"),
 "runtime":(P+"commerce/premium-ad-runtime.cjs","4734bb19040bf3876cb6597e161869d8abaf9442"),
 "entry":(P+"commerce/approved-location-entry.cjs","c29f5d954c9f571bf4f20a16d6b84ddf9899f383"),
 "worker":(P+"real-evidence-worker-client.cjs","09ddd81965d4c891cd37a3752677266bc88971bc"),
 "admin":(P+"commerce/growth-admin-ui.js","78559c01efd489fcdf4defdfb2d6bfc15f3556be"),
 "page":(W+"business-growth.html","cdfbb882f2b96e03f4d3eb8f0eb3d928ab38e41c"),
 "css":(W+"assets/business-growth.css","540d7312132b59a37424a3d015c22972a93de421"),
 "js":(W+"js/business-growth.mjs","f05d4306e360f243ab840357637c3b95e88ddc6f"),
}
ASSETS={
 "entry":(ENTRY,"6f4fa32c1cbe50d89906602de15414e43c199dd7"),
 "runtime":(ENTRY.parent/"premium-ad-runtime.cjs",None),
 "worker":(ENTRY.parent/"real-evidence-worker-client.cjs",None),
 "page":(GROWTH/"growth-page","4f70288c49832eb5cb0fa5f4ece17de43fb9a08e"),
 "css":(GROWTH/"growth-css","6beaff2e8f8702cce271cc01fbe9a86e374511ae"),
 "js":(GROWTH/"growth-js","9943849a63d7a78edb8fd81a6183a9f56ea17999"),
}
OLD_ADMIN="7b50a9fd3c87cef9b0f73e59380b7c8646c5c714"
REPLACED=("commerce_growth_claim(text,text,text,text,text,integer,uuid,text)",
 "commerce_publish_ad(uuid)","commerce_public_ads(double precision,double precision,integer)",
 "approved_growth_admin_queue(bytea)")
NEW=("owner_ad_creative_read(text,text,text,text,text)",
 "owner_ad_creative_save(text,text,text,text,text,integer,jsonb,bytea,boolean)",
 "public_paid_ad_image(uuid)")
TABLE="teyza_registration.ad_creative_assets"

def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(raw):return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def trusted(path,mode=None):
    need(path.is_file() and not path.is_symlink() and path.resolve()==path,"Untrusted source: "+path.name)
    for parent in (path,*path.parents):
        s=parent.stat();need(s.st_uid==0 and not s.st_mode&0o022,"Untrusted path ownership or permissions")
    if mode is not None:need(stat.S_IMODE(path.stat().st_mode)==mode,"Unexpected file mode: "+path.name)
    return path.read_bytes()
def load():
    need(blob(trusted(MANAGER,0o600))==MANAGER_PIN,"Existing address manager differs")
    spec=importlib.util.spec_from_file_location("address",MANAGER)
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
    _,g=mod.load()
    return mod,g
def source(m,key):
    rel,pin=PINS[key]
    raw=m.command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000",
        "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+COMMIT+"/"+rel],timeout=50).stdout
    need(blob(raw)==pin,"Release source differs: "+key)
    return raw
def function_hash(sql,sig):
    name=sig.split("(")[0]
    found=re.findall(rb"CREATE(?: OR REPLACE)? FUNCTION teyza_registration\."+name.encode()+rb"\(.*?AS \$fn\$(.*?)\$fn\$;",sql,re.S)
    need(len(found)==1,"Unexpected SQL source: "+name)
    return hashlib.sha256(found[0]).hexdigest()
def installed_hash(m,sig):
    return m.psql("SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='teyza_registration."+sig+"'::regprocedure")
def schema(m,data):
    state=m.psql("SELECT (to_regclass('"+TABLE+"') IS NOT NULL)::int,"+",".join("(to_regprocedure('teyza_registration."+sig+"') IS NOT NULL)::int" for sig in NEW))
    if state=="0|0|0|0":
        for sig in REPLACED:need(installed_hash(m,sig)==function_hash(data["prior"],sig),"Existing function differs: "+sig)
        m.command(m.PSQL+["-w","-f","-"],data=data["sql"],timeout=45)
    else:need(state=="1|1|1|1","Partial creative schema; manual review required")
    for sig in (*NEW,*REPLACED):need(installed_hash(m,sig)==function_hash(data["sql"],sig),"Creative function differs: "+sig)
    need(m.psql("SELECT (relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>relowner))::text FROM pg_class WHERE oid='"+TABLE+"'::regclass")=="true","Unexpected private creative table access")
    for sig in NEW:
        need(m.psql("SELECT (p.prosecdef AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND has_function_privilege('teyza_commerce_api',p.oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee NOT IN (p.proowner,(SELECT oid FROM pg_roles WHERE rolname='teyza_commerce_api'))))::text FROM pg_proc p WHERE p.oid='teyza_registration."+sig+"'::regprocedure")=="true","Unexpected creative function privilege")
    print("IMMUTABLE CAMPAIGN CREATIVE AND PRIVATE STORAGE: VERIFIED",flush=True)
def candidate(raw):
    found=re.findall(rb"location = /api/commerce/v1/location \{\n.*?\n    \}",raw,re.S)
    need(len(found)==1 and b"proxy_pass http://127.0.0.1:18791;" in found[0] and b"client_max_body_size 2k;" in found[0] and b"limit_except POST" in found[0] and b"proxy_read_timeout 35s;" in found[0],"Existing authenticated commerce route differs")
    builder=found[0].replace(b"/api/commerce/v1/location",BUILDER.encode(),1).replace(b"client_max_body_size 2k;",b"client_max_body_size 800k;",1).replace(b"proxy_read_timeout 35s;",b"proxy_read_timeout 65s;",1)
    image=found[0].replace(b"/api/commerce/v1/location",IMAGE.encode(),1).replace(b"limit_except POST",b"limit_except GET",1).replace(b"proxy_set_header Authorization $http_authorization;",b'proxy_set_header Authorization "";',1)
    if BUILDER.encode() in raw or IMAGE.encode() in raw:
        need(raw.count(builder)==1 and raw.count(image)==1 and raw.count(BUILDER.encode())==1 and raw.count(IMAGE.encode())==1,"Unexpected creative routing")
        return raw
    return raw.replace(found[0],found[0]+b"\n    "+builder+b"\n    "+image,1)
def admin_candidate(raw,after):
    if raw.endswith(b"\n"+after):return raw
    pos=raw.rfind(b"\n// Session-bound Admin growth centre.")
    need(pos>=0 and blob(raw[pos+1:])==OLD_ADMIN,"Existing Admin growth asset differs")
    return raw[:pos+1]+after
def png_fixture():
    def chunk(kind,data):return struct.pack(">I",len(data))+kind+data+struct.pack(">I",zlib.crc32(kind+data)&0xffffffff)
    return b"\x89PNG\r\n\x1a\n"+chunk(b"IHDR",struct.pack(">IIBBBBB",800,500,8,2,0,0,0))+chunk(b"IDAT",zlib.compress((b"\0"+bytes([31,105,73])*800)*500))+chunk(b"IEND",b"")
def scan_fixture(m):
    st=SOCKET.lstat();gid=grp.getgrnam(SCANNER_GROUP).gr_gid
    need(stat.S_ISSOCK(st.st_mode) and st.st_uid==0 and st.st_gid==gid and stat.S_IMODE(st.st_mode)==0o660,"Trusted scanner socket unavailable")
    need(m.output(["systemctl","is-active","teyza-real-evidence-worker.socket"])=="active","Isolated scanner inactive")
    raw=png_fixture()
    with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as s:
        s.settimeout(55);s.connect(str(SOCKET));s.sendall(struct.pack(">BI",2,len(raw))+raw);s.shutdown(socket.SHUT_WR)
        data=bytearray()
        while len(data)<=524292:
            part=s.recv(65536)
            if not part:break
            data.extend(part)
    need(len(data)>=132 and len(data)<=524292 and struct.unpack(">I",data[:4])[0]==len(data)-4 and data[4:7]==b"\xff\xd8\xff" and data[-2:]==b"\xff\xd9","Image scanner failed normalized synthetic photo")
    print("MALWARE SCANNER AND JPEG NORMALIZATION: VERIFIED",flush=True)
    return gid
def check_owner_preview_csp(m):
    # Only the public business builder uses data URLs. Admin draws the private
    # authenticated JPEG bytes directly to a canvas without loading any URL.
    host="teyza.co.za";path="/business-growth.html"
    raw=m.output(["curl","--disable","--noproxy","*","--resolve",host+":443:127.0.0.1","-sS","--max-time","10","-D","-","-o","/dev/null","https://"+host+path])
    for header in raw.splitlines():
        if header.lower().startswith("content-security-policy:"):
            directives={s.strip().split()[0]:s.strip().split()[1:] for s in header.split(":",1)[1].split(";") if s.strip()}
            policy=directives.get("img-src",directives.get("default-src"))
            need(policy is None or "data:" in policy,"Image preview blocked by existing website security policy: "+host)
def routes(g):
    m=g.m
    g.duration.verify_merchant()
    for public in (False,True):
        for path,expected,method,body in ((BUILDER,401,"POST","{}"),(IMAGE+"?id=00000000-0000-4000-8000-000000000000",404,"GET",None)):
            g.duration.checked_probe(path,expected,public,method,body)
    print("OWNER UPLOAD AUTHENTICATION AND UNPUBLISHED IMAGE DENIAL: VERIFIED",flush=True)
def install(address,g):
    m=g.m;unit=m.UNITS[0];pay=g.duration.verified_live();state=address.health(g)
    baseline=m.public_baseline();g.duration.verify_merchant()
    gid=scan_fixture(m)
    check_owner_preview_csp(m)
    print("ADMIN PREVIEW USES PRIVATE CANVAS; EXISTING SECURITY POLICY RETAINED",flush=True)
    pid=m.output(["systemctl","show",unit,"-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1 and str(ENTRY) in m.output(["systemctl","show",unit,"-p","ExecStart","--value"]),"Unexpected existing merchant entry")
    node=m.root_path(Path("/proc")/pid/"exe")
    need(m.root_path(GROUP_CONF.parent)==GROUP_CONF.parent and set(p.name for p in GROUP_CONF.parent.iterdir()).issubset({"10-merchant-accepted.conf",GROUP_CONF.name}),"Unexpected merchant unit overrides")
    group_before=trusted(GROUP_CONF,0o644) if os.path.lexists(GROUP_CONF) else None
    need(group_before in (None,GROUP_BYTES),"Unexpected image scanner group override")
    data={k:source(m,k) for k in PINS}
    plan={}
    for key,(path,old) in ASSETS.items():
        before=trusted(path,0o644) if os.path.lexists(path) else None
        need((before is None and old is None) or (before is not None and blob(before) in (old,PINS[key][1])),"Unexpected installed source: "+key)
        plan[key]=(path,before,data[key])
    app=g.STAFF/"app-real-review.js"
    old_ui=trusted(app);new_ui=admin_candidate(old_ui,data["admin"]);ui_stat=app.stat()
    site=m.root_path(m.SITE);old_site=trusted(site);new_site=candidate(old_site);site_mode=stat.S_IMODE(site.stat().st_mode)
    dump=m.command(["nginx","-T"]).stdout
    need(hashlib.sha256(dump).hexdigest()==baseline and dump.count(old_site)==1,"Concurrent nginx source change")
    expected=hashlib.sha256(dump.replace(old_site,new_site,1)).hexdigest()
    with tempfile.TemporaryDirectory(prefix="teyza-premium-ad-syntax-",dir="/root") as d:
        for k in ("entry","runtime","worker","js","admin"):
            f=Path(d)/(k+(".mjs" if k=="js" else ".cjs"));f.write_bytes(new_ui if k=="admin" else data[k]);m.command([node,"--check",f])
    schema(m,data)
    backup=Path(tempfile.mkdtemp(prefix="teyza-premium-ad-backup-",dir="/root"))
    for key,(_,before,_) in plan.items():
        if before is not None:m.write_private(backup/key,before)
    m.write_private(backup/"admin-ui",old_ui);m.write_private(backup/"nginx",old_site)
    if group_before is not None:m.write_private(backup/"scanner-group",group_before)
    changed=[];group_changed=False;site_changed=False;ui_changed=False;merchant_restarted=False;staff_restarted=False
    try:
        need(g.duration.verified_live()==pay and address.health(g)==state and m.public_baseline()==baseline,"Concurrent production change")
        for key in ("runtime","worker","entry"):
            path,before,after=plan[key]
            need((before is None and not os.path.lexists(path)) or (before is not None and path.read_bytes()==before),"Concurrent merchant change")
            if before!=after:m.atomic_public(path,after,0o644);changed.append(key)
        if group_before is None:
            m.write_private(GROUP_CONF,GROUP_BYTES,0o644);group_changed=True
            m.command(["systemd-analyze","verify",unit],timeout=60)
            m.command(["systemctl","daemon-reload"])
        if changed or group_changed:
            merchant_restarted=True;m.command(["systemctl","restart",unit],timeout=60)
        for attempt in range(15):
            try:g.location.verify_merchant(False);break
            except (RuntimeError,ValueError,OSError):
                if attempt==14:raise
                time.sleep(2)
        current_pid=m.output(["systemctl","show",unit,"-p","MainPID","--value"])
        groups=next(x for x in Path("/proc",current_pid,"status").read_text().splitlines() if x.startswith("Groups:")).split()[1:]
        need(str(gid) in groups,"Merchant scanner group not active")
        if old_site!=new_site:
            need(site.read_bytes()==old_site,"Concurrent nginx edit");m.atomic_public(site,new_site,site_mode);site_changed=True
            m.command(["nginx","-t"]);need(hashlib.sha256(m.command(["nginx","-T"]).stdout).hexdigest()==expected,"Unexpected nginx change")
            m.command(["systemctl","reload","nginx"],timeout=60);time.sleep(2)
        routes(g)
        if old_ui!=new_ui:
            need(app.read_bytes()==old_ui,"Concurrent Admin change");g.atomic(app,new_ui,ui_stat);ui_changed=True
            staff_restarted=True;m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
        g.verify_admin(new_ui,True)
        # Serve assets last. Existing checkout and paid text-only campaigns remain compatible.
        for key,route in (("css","/assets/business-growth.css"),("js","/js/business-growth.mjs"),("page","/business-growth.html")):
            path,before,after=plan[key];need(path.read_bytes()==before,"Concurrent website change")
            if before!=after:m.atomic_public(path,after,0o644);changed.append(key)
            need(g.duration.checked_probe(route,200)==after,"Premium website source not served: "+key)
        need(g.duration.verified_live()==pay and address.health(g)==state and m.public_baseline()==expected,"Existing payment or routing changed")
    except BaseException:
        for key in reversed(changed):
            path,before,after=plan[key];need(path.read_bytes()==after,"Concurrent source change; private backup: "+str(backup))
            if before is None:path.unlink()
            else:m.atomic_public(path,before,0o644)
        if ui_changed:
            need(app.read_bytes()==new_ui,"Concurrent Admin change");g.atomic(app,old_ui,ui_stat)
        if site_changed:
            need(site.read_bytes()==new_site,"Concurrent nginx change");m.atomic_public(site,old_site,site_mode);m.command(["nginx","-t"]);m.command(["systemctl","reload","nginx"],timeout=60)
        if group_changed:
            need(GROUP_CONF.read_bytes()==GROUP_BYTES,"Concurrent scanner group change");GROUP_CONF.unlink();m.command(["systemctl","daemon-reload"])
        if merchant_restarted:m.command(["systemctl","restart",unit],timeout=60)
        if staff_restarted:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
        print("PREMIUM RUNTIME AND WEBSITE ROLLED BACK; COMPATIBLE ADDITIVE SCHEMA RETAINED; PRIVATE BACKUP:",backup,flush=True)
        raise
    print("PREMIUM FIVE-STEP ADVERTISING STUDIO: LIVE",flush=True)
    print("IMAGE, PRICE, AREA AND DESCRIPTION SAVED WITH CHECKOUT REVISION",flush=True)
    print("PAID CAMPAIGN ADMIN REVIEW AND PUBLIC IMAGE ROUTE: LIVE",flush=True)
    print("ADMIN CSP UNCHANGED; PRIVATE IMAGE PREVIEW DOES NOT USE DATA OR BLOB URLS",flush=True)
    print("PAYSTACK RECEIVER, HISTORICAL SUBSCRIPTIONS AND ADDRESS ELIGIBILITY UNCHANGED",flush=True)
    print("NO CHARGES INITIATED; PRIVATE ROLLBACK BACKUP:",backup,flush=True)
def main():
    p=argparse.ArgumentParser();p.add_argument("operation",choices=["install"]);p.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    address,g=load()
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        install(address,g)
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,subprocess.TimeoutExpired) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
