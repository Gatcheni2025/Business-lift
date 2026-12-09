#!/usr/bin/env python3
"""Deploy session-bound Admin promotions and approved shopper feed.
No payment receiver restart, financial writes, Google billing or CSP change.
Requires the completed premium advertising release; validates exact sources.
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
import stat
import subprocess
import tempfile
import time

COMMIT="65220488f583bb49c166f1adc01fd6e61d4028c3"
P="services/teyza-vps-registration/"
PRIOR_COMMIT="bfb145a5952e20e658f89e412131bab034b95db9"
PRIOR_PIN="c3f3d225a46d5a5ad5d2acdec51c4baab9706d6c"
PRIOR_PATH="tools/vps-deployment/install-premium-ad-builder.py"
ACTION="growth-ad-studio"
TABLE="teyza_registration.admin_ad_campaigns"
OLD_UI="78559c01efd489fcdf4defdfb2d6bfc15f3556be"
PINS={
 "sql":(P+"commerce/014_admin_ad_studio.sql","5c05de8400c18c27e848e6c7c1910fbef8bfab41"),
 "prior":(P+"commerce/013_premium_ad_builder.sql","0744cff7f947d10ed7c376763ffde661214cf6ab"),
 "bridge":(P+"commerce/growth-admin-bridge.cjs","674a3ebdc9a0afdc22c4e1a18b500d030a22ebc2"),
 "studio":(P+"commerce/admin-ad-studio.cjs","847039fce5708c1e2a8a7e7a951c1ed3368aae17"),
 "transport":(P+"public-review-transport.cjs","d0bb3185ecf9036b17e562cf2ad7e1c5ee263690"),
 "worker":(P+"commerce/admin-ad-image-worker-client.cjs","09ddd81965d4c891cd37a3752677266bc88971bc"),
 "ui":(P+"commerce/growth-admin-ui.js","19e0362a02b53fc86a74e50750deca8187cbafe6"),
}
NEW=("admin_ad_business_eligible(text)","admin_ad_upload_allowed(bytea)","admin_ad_studio(bytea,integer,text)",
     "admin_ad_create(bytea,uuid,text,jsonb,bytea,text)","admin_ad_decide(bytea,uuid,text,text,boolean)")
REPLACED=("commerce_public_ads(double precision,double precision,integer)","public_paid_ad_image(uuid)")
GROUP_DIR=Path("/etc/systemd/system/teyza-public-review.service.d")
GROUP_CONF=GROUP_DIR/"20-admin-ad-scanner.conf"
GROUP_BYTES=b"[Service]\nSupplementaryGroups=teyza_real_evidence\n"

def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(raw):return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def validate_pins():
    need(re.fullmatch(r"[0-9a-f]{40}",COMMIT) is not None and re.fullmatch(r"[0-9a-f]{40}",PRIOR_COMMIT) is not None,"Malformed release commit")
    for path,pin in [(PRIOR_PATH,PRIOR_PIN),*PINS.values()]:
        need(re.fullmatch(r"[0-9a-f]{40}",pin) is not None,"Malformed source hash: "+path)
def fetch(commit,path,pin):
    need(re.fullmatch(r"[0-9a-f]{40}",pin) is not None,"Malformed source hash: "+path)
    r=subprocess.run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--retry","2","--retry-delay","1","--retry-max-time","45","--max-time","45","--max-filesize","500000",
      "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+path],capture_output=True,timeout=55)
    need(r.returncode==0,"Pinned source download failed (curl exit "+str(r.returncode)+"): "+path)
    actual=blob(r.stdout)
    need(actual==pin,"Pinned source hash mismatch: "+path+"; expected "+pin+"; received "+actual)
    return r.stdout
def load_prior(folder):
    path=folder/"install-premium-ad-builder.py";path.write_bytes(fetch(PRIOR_COMMIT,PRIOR_PATH,PRIOR_PIN))
    spec=importlib.util.spec_from_file_location("premium",path)
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
    return mod
def gateway_candidate(raw):
    auth=b"const id=await auth.session(token);requireAdmin(id);result=await genuineReview(id,token,req.url.split('/').pop(),await jsonBody(req));if(!same(await auth.session(token),id))throw err(403,'Session changed.');"
    anchor=b"'/admin/registrations/real/growth-ad-publish'"
    route=b"'/admin/registrations/real/growth-ad-studio'"
    need(raw.count(auth)==1 and raw.count(anchor)==1,"Existing full Admin route guard differs")
    if route in raw:
        need(raw.count(route)==1 and anchor+b","+route in raw,"Unexpected Admin studio route")
        return raw
    return raw.replace(anchor,anchor+b","+route,1)
def ui_candidate(raw,after):
    if raw.endswith(b"\n"+after):return raw
    pos=raw.rfind(b"\n// Session-bound Admin growth centre.")
    need(pos>=0 and blob(raw[pos+1:])==OLD_UI,"Premium Admin preview is not installed or source differs")
    return raw[:pos+1]+after
def schema(premium,m,data):
    names=NEW
    state=m.psql("SELECT (to_regclass('"+TABLE+"') IS NOT NULL)::int,"+",".join("(to_regprocedure('teyza_registration."+sig+"') IS NOT NULL)::int" for sig in names))
    if state=="0|0|0|0|0|0":
        for sig in REPLACED:need(premium.installed_hash(m,sig)==premium.function_hash(data["prior"],sig),"Existing premium feed differs: "+sig)
        m.command(m.PSQL+["-w","-f","-"],data=data["sql"],timeout=45)
    else:need(state=="1|1|1|1|1|1","Partial Admin advertising schema; manual review required")
    for sig in (*NEW,*REPLACED):need(premium.installed_hash(m,sig)==premium.function_hash(data["sql"],sig),"Admin advertising function differs: "+sig)
    need(m.psql("SELECT (relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>relowner))::text FROM pg_class WHERE oid='"+TABLE+"'::regclass")=="true","Unexpected Admin promotion table access")
    for sig in NEW[1:]:
        need(m.psql("SELECT (p.prosecdef AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND has_function_privilege('teyza_real_review',p.oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee NOT IN (p.proowner,(SELECT oid FROM pg_roles WHERE rolname='teyza_real_review'))))::text FROM pg_proc p WHERE p.oid='teyza_registration."+sig+"'::regprocedure")=="true","Admin function permission differs")
    print("ADMIN CAMPAIGNS, SEPARATE FROM PAYMENT LEDGER: VERIFIED",flush=True)
def probe_feed(g):
    body=json.loads(g.duration.checked_probe("/api/commerce/v1/ads?latitude=-29.85&longitude=31.02&radius=3000",200))
    need(body.get("ok") is True and body.get("schema")==1 and isinstance(body.get("ads"),list) and len(body["ads"])<=8,"Public approved ad feed differs")
    need(all(x.get("publicationState")=="published" and x.get("campaignType") in ("paid_seller","admin_promotion") for x in body["ads"]),"Public feed contains unexpected campaign state")
    g.duration.checked_probe("/api/commerce/v1/ad-image?id=00000000-0000-4000-8000-000000000000",404)
    print("APP AD FEED AND UNPUBLISHED IMAGE DENIAL: VERIFIED; VISIBLE AT FIXED PUBLIC TEST LOCATION:",len(body["ads"]),flush=True)
def install(premium,address,g):
    m=g.m;pay=g.duration.verified_live();admission=address.health(g);baseline=m.public_baseline()
    # Do not silently reinstall premium or accept older image storage.
    for key,(path,_) in premium.ASSETS.items():
        need(os.path.lexists(path) and blob(premium.trusted(path,0o644))==premium.PINS[key][1],"Complete the corrected premium advertising deployment first: "+key)
    g.duration.checked_probe("/api/commerce/v1/ad-builder",401,True,"POST","{}")
    gid=premium.scan_fixture(m)
    g.wait_review();g.wait_staff()
    need(m.output(["systemctl","show",g.REVIEW_UNIT,"-p","User","--value"])=="teyza_real_review","Unexpected isolated review service user")
    pid=m.output(["systemctl","show",g.REVIEW_UNIT,"-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Review runtime inactive")
    node=m.root_path(Path("/proc")/pid/"exe")
    data={key:fetch(COMMIT,*value) for key,value in PINS.items()}
    assets={}
    def accept(path,key,old):
        before=premium.trusted(path) if os.path.lexists(path) else None
        after=data[key]
        need((before is None and old is None) or (before is not None and blob(before) in (old,PINS[key][1])),"Unexpected installed source: "+path.name)
        assets[path]=(before,after,path.stat() if before is not None else None)
    accept(g.REVIEW_ROOT/"commerce/growth-admin-bridge.cjs","bridge","4ae0f2ab7836e0e984d9955c9c433861fce1799e")
    accept(g.REVIEW_ROOT/"commerce/admin-ad-studio.cjs","studio",None)
    # The shared registration client may be an earlier valid release. Never replace it.
    accept(g.REVIEW_ROOT/"commerce/admin-ad-image-worker-client.cjs","worker",None)
    accept(g.REVIEW_ROOT/"public-review-transport.cjs","transport","328277f4b7271d9003ac03f7b264a65bcadee314")
    accept(g.STAFF/"public-review-transport.cjs","transport","328277f4b7271d9003ac03f7b264a65bcadee314")
    need(g.REVIEW_ROOT/"real-evidence-worker-client.cjs" not in assets,"Registration evidence client must not be modified")
    print("ADVERTISING SCANNER CLIENT ISOLATED; REGISTRATION CLIENT UNCHANGED",flush=True)
    gateway=g.STAFF/"gateway.cjs";app=g.STAFF/"app-real-review.js"
    old_gateway=premium.trusted(gateway);old_ui=premium.trusted(app)
    assets[gateway]=(old_gateway,gateway_candidate(old_gateway),gateway.stat())
    new_ui=ui_candidate(old_ui,data["ui"]);assets[app]=(old_ui,new_ui,app.stat())
    if os.path.lexists(GROUP_DIR):need(m.root_path(GROUP_DIR)==GROUP_DIR and GROUP_DIR.is_dir(),"Unexpected review override directory")
    group_before=premium.trusted(GROUP_CONF,0o644) if os.path.lexists(GROUP_CONF) else None
    need(group_before in (None,GROUP_BYTES),"Unexpected review scanner override")
    with tempfile.TemporaryDirectory(prefix="teyza-admin-ad-check-",dir="/root") as d:
        for i,(_,after,_) in enumerate(assets.values()):
            p=Path(d)/(str(i)+".cjs");p.write_bytes(after);m.command([node,"--check",p])
    schema(premium,m,data)
    backup=Path(tempfile.mkdtemp(prefix="teyza-admin-ad-backup-",dir="/root"))
    for i,(path,(before,_,_)) in enumerate(assets.items()):
        if before is not None:m.write_private(backup/str(i),before)
    m.write_private(backup/"manifest.json",json.dumps([str(p) for p in assets]).encode())
    changed=[];group_changed=False;dir_created=False;review_restart=False;staff_restart=False
    try:
        need(g.duration.verified_live()==pay and address.health(g)==admission and m.public_baseline()==baseline,"Concurrent production change")
        for path,(before,after,oldstat) in assets.items():
            need((before is None and not os.path.lexists(path)) or (before is not None and path.read_bytes()==before),"Concurrent source change")
            if before==after:continue
            if before is None:
                need(m.root_path(path.parent)==path.parent,"Unexpected module directory")
                m.write_private(path,after,0o644)
            else:g.atomic(path,after,oldstat)
            changed.append(path)
        if group_before is None:
            if not os.path.lexists(GROUP_DIR):GROUP_DIR.mkdir(mode=0o755);dir_created=True
            m.write_private(GROUP_CONF,GROUP_BYTES,0o644);group_changed=True
            m.command(["systemd-analyze","verify",g.REVIEW_UNIT],timeout=60);m.command(["systemctl","daemon-reload"])
        if group_changed or any(p.is_relative_to(g.REVIEW_ROOT) for p in changed):
            review_restart=True;m.command(["systemctl","restart",g.REVIEW_UNIT],timeout=60);g.wait_review()
        pid=m.output(["systemctl","show",g.REVIEW_UNIT,"-p","MainPID","--value"])
        groups=next(x for x in Path("/proc",pid,"status").read_text().splitlines() if x.startswith("Groups:")).split()[1:]
        need(str(gid) in groups,"Review process scanner group missing")
        if any(p.is_relative_to(g.STAFF) for p in changed):
            staff_restart=True;m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
        g.verify_admin(new_ui,True)
        g.checked_admin_probe("/admin/registrations/real/"+ACTION,401,post=True)
        g.checked_admin_probe("/internal/registration-review/"+ACTION,403,post=True,socket=g.SOCKET,invalid=True)
        probe_feed(g)
        need(g.duration.verified_live()==pay and address.health(g)==admission and m.public_baseline()==baseline,"Payment, admission or routing changed")
    except BaseException:
        for path in reversed(changed):
            before,after,oldstat=assets[path]
            need(path.read_bytes()==after,"Concurrent source change; private backup: "+str(backup))
            if before is None:path.unlink()
            else:g.atomic(path,before,oldstat)
        if group_changed:
            need(GROUP_CONF.read_bytes()==GROUP_BYTES,"Concurrent scanner override change")
            GROUP_CONF.unlink()
            if dir_created:GROUP_DIR.rmdir()
            m.command(["systemctl","daemon-reload"])
        if review_restart:m.command(["systemctl","restart",g.REVIEW_UNIT],timeout=60)
        if staff_restart:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
        print("ADMIN RUNTIME RESTORED; ADDITIVE SCHEMA RETAINED; PRIVATE BACKUP:",backup,flush=True)
        raise
    print("ADMIN ADVERTISING STUDIO AND APPROVAL GALLERY: LIVE",flush=True)
    print("APP APPROVED PAID AND ADMIN PROMOTION FEED: LIVE",flush=True)
    print("NO PAYMENTS CREATED; PAYSTACK AND HISTORICAL ACCOUNTS UNCHANGED",flush=True)
    print("PRIVATE ROLLBACK BACKUP:",backup,flush=True)
def main():
    parser=argparse.ArgumentParser();parser.add_argument("operation",choices=["install"]);parser.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    validate_pins()
    with tempfile.TemporaryDirectory(prefix="teyza-admin-ad-deps-",dir="/root") as d:
        premium=load_prior(Path(d));address,g=premium.load()
        with open("/run/lock/teyza-commerce-install.lock","a") as lock:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(premium,address,g)
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,subprocess.TimeoutExpired) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
