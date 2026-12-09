#!/usr/bin/env python3
"""Static-only signup location reuse upgrade. Requires independent ad studio v5.
Preserves the Admin session policy and every registration, payment and map record.
"""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

COMMIT="cb51934d7778658abd6eafdbf9e5632d9c36d584"
PINS={
    "email":("services/teyza-vps-registration/nbc-voucher-email.js","885bc2e99894e6b8365c12d0dd68c09a108cb014"),
    "old_web":("web/app-first/public/js/registration-real-evidence.mjs","650661e292dd9928982d18eb1e2a557a603c1685"),
    "new_web":("web/app-first/public/js/registration-real-evidence-gps-v2.mjs","1f94b725cb50db90bd0f43f4fc6b4620211bb01b"),
    "old_ui":("services/teyza-vps-registration/admin-public-review-ui.js","d1e2fad3d8eff13b9f69792a5be8813378a16bf7"),
    "new_ui":("services/teyza-vps-registration/admin-public-review-ui-gps-v2.js","f81040f19a9317ee03c635f5bb3fb452dd75ccbd"),
    "ads":("services/teyza-vps-registration/commerce/admin-ad-navigation-ui-v5.js","295f36abb3f06b33ea9d278f3c1132d71048b35c"),
}
MANAGER=Path("/opt/teyza-growth-admin/install-address-only-advertising.py")
MANAGER_PIN="0253a07467b7f0ac1b35f48bb632f752f80b1fe2"
WEB=Path("/opt/teyza-public-registration-site/registration-release/js/registration-real-evidence.mjs")
WEB_ROUTE="/registration-release/js/registration-real-evidence.mjs"
STAFF=Path("/opt/teyza-staff-v72-email-411566186bb8da63")
BUNDLES={"v5":("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),"idle10":("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")}
SUFFIX=b"\n// Session-bound Admin growth centre."
OLD_START=b"    const addressOnly=pendingLocation&&d.claimKind==='new'"
NEW_START=b"    // Reuse the owner's captured GPS; never substitute the Admin's device location."
END=b"    }else if(pendingLocation)el('p','The saved address or existing directory claim needs correction before it can be accepted.',location);"
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(raw):return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def trusted(path):
    need(path.is_file() and not path.is_symlink() and path.resolve()==path,"Unexpected source file: "+path.name)
    for p in (path,*path.parents):
        s=p.stat();need(s.st_uid==0 and not s.st_mode&0o022,"Untrusted source path: "+path.name)
    return path.read_bytes()
def fetch(key):
    path,pin=PINS[key]
    result=subprocess.run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--retry","2","--max-time","45","--max-filesize","500000",
      "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+COMMIT+"/"+path],capture_output=True,timeout=60)
    need(result.returncode==0 and blob(result.stdout)==pin,"Pinned source mismatch: "+key)
    return result.stdout
def segment(raw,start):
    need(raw.count(start)==1 and raw.count(END)==1,"Registration review source anchor differs")
    a=raw.index(start);b=raw.index(END)+len(END);need(a<b,"Review source anchors out of order")
    return raw[a:b]
def acquisition_ui(ads):
    # Use the production directory controls. A locked province is normal for NBC.
    start = b" const heading=[...document.querySelectorAll('h1,h2,h3,h4')]"
    end = b" if(!province||!town||!button)return;"
    need(ads.count(start)==1 and ads.count(end)==1,"Unexpected locality form binding")
    a,b=ads.index(start),ads.index(end)
    controls=b""" const scope=document.getElementById('directory');
 if(!scope)return;
 const province=scope.querySelector('#province'),town=scope.querySelector('#town'),button=scope.querySelector('#find-town');
"""
    revised = ads[:a]+controls+ads[b:]
    lock=b"select.disabled=province.disabled||!Object.keys(groups).length;"
    need(revised.count(lock)==1,"Unexpected locality selection rule")
    revised=revised.replace(lock,b"select.disabled=!Object.keys(groups).length;")
    # Forms may be mounted after login. Observe the directory's arrival only
    # until it is mounted; the existing province listener handles later changes.
    boot=b"if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',installTeyzaLocalityBrowse,{once:true});else installTeyzaLocalityBrowse();"
    need(revised.count(boot)==1,"Unexpected locality form startup")
    return revised.replace(boot,b"""function startTeyzaLocalityBrowse(){
 const mount=()=>{installTeyzaLocalityBrowse();return !!document.getElementById('teyza-locality-browse');};
 if(mount())return;
 const observer=new MutationObserver(()=>{if(mount())observer.disconnect();});
 observer.observe(document.body,{childList:true,subtree:true});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',startTeyzaLocalityBrowse,{once:true});else startTeyzaLocalityBrowse();""")

def email_composer(shell,email):
    replacements=[
        (b"d=currentContact.state.drafts;",b"d=teyzaVoucherDrafts(currentContact.state);"),
        (b"d=st.drafts,choice=",b"d=teyzaVoucherDrafts(st),choice="),
    ]
    for before,after in replacements:
        if shell.count(after)==1 and before not in shell:continue
        need(shell.count(before)==1 and after not in shell,"Existing staff email composer differs")
        shell=shell.replace(before,after,1)
    if shell.endswith(email):return shell
    need(b"function teyzaVoucherDrafts(" not in shell,"Existing voucher email template differs")
    return shell+email

def candidate(raw,old,new,ads,email):
    pos=raw.rfind(SUFFIX)
    updated_ads=acquisition_ui(ads)
    need(pos>=0 and raw[pos+1:] in (ads,updated_ads),"Unexpected independent Advertising Studio source")
    shell=email_composer(raw[:pos+1],email)
    need(b"function isVerificationAdmin(){return !!token&&identity?.role==='admin'&&identity.scope==='full';}" in shell,"Admin access guard differs")
    before=segment(old,OLD_START);after=segment(new,NEW_START)
    if shell.count(after)==1:
        need(shell.count(NEW_START)==1,"Mixed signup location review")
        return shell+updated_ads
    need(shell.count(before)==1 and NEW_START not in shell,"Existing registration review does not match the release")
    return shell.replace(before,after,1)+updated_ads
def load():
    need(blob(trusted(MANAGER))==MANAGER_PIN,"Existing address manager differs")
    spec=importlib.util.spec_from_file_location("address",MANAGER)
    address=importlib.util.module_from_spec(spec);spec.loader.exec_module(address)
    _,g=address.load();return address,g
def get_web(route):
    result=subprocess.run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","20","-H","Cache-Control: no-cache","https://teyza.co.za"+route],capture_output=True,timeout=25)
    need(result.returncode==0,"Registration asset unavailable: "+route)
    return result.stdout
def install(address,g):
    m=g.m
    need(g.STAFF==STAFF,"Unexpected staff deployment")
    pay=g.duration.verified_live();baseline=m.public_baseline();address.health(g)
    pids={u:m.output(["systemctl","show",u,"-p","MainPID","--value"]) for u in m.UNITS}
    g.wait_review();g.wait_staff()
    html=g.checked_admin_probe("/admin/",200)
    need(any(('src="'+route+'"').encode() in html for _,route in BUNDLES.values()),"Install independent advertiser release first")
    data={k:fetch(k) for k in PINS}
    plan={}
    old=trusted(WEB)
    need(old in (data["old_web"],data["new_web"]),"Unexpected installed registration browser source")
    need(get_web(WEB_ROUTE)==old,"Live registration browser asset differs")
    plan["registration"]=(WEB,old,data["new_web"],WEB.stat(),WEB_ROUTE)
    for key,(name,route) in BUNDLES.items():
        path=STAFF/name
        if key!="v5" and not os.path.lexists(path):continue
        raw=trusted(path);new=candidate(raw,data["old_ui"],data["new_ui"],data["ads"],data["email"])
        need(g.checked_admin_probe(route,200)==raw,"Live Admin asset differs: "+key)
        plan[key]=(path,raw,new,path.stat(),route)
    pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Staff service inactive")
    node=m.root_path(Path("/proc")/pid/"exe")
    with tempfile.TemporaryDirectory(prefix="teyza-signup-location-check-",dir="/root") as d:
        for k,(_,_,new,_,_) in plan.items():
            p=Path(d)/(k+(".mjs" if k=="registration" else ".cjs"));p.write_bytes(new);m.command([node,"--check",p])
    backup=Path(tempfile.mkdtemp(prefix="teyza-signup-location-backup-",dir="/root"))
    for k,(_,old,_,_,_) in plan.items():m.write_private(backup/k,old)
    m.write_private(backup/"manifest.json",json.dumps({k:str(v[0]) for k,v in plan.items()}).encode())
    changed=[]
    staff_restart_attempted=False
    try:
        for k,(path,old,new,meta,_) in plan.items():
            need(path.read_bytes()==old,"Concurrent source change: "+k)
            if old!=new:g.atomic(path,new,meta);changed.append(k)
        if any(key in BUNDLES for key in changed):
            staff_restart_attempted=True
            m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
            g.wait_staff()
        need(get_web(WEB_ROUTE)==data["new_web"],"New registration location workflow not served")
        for k,(_,_,new,_,route) in plan.items():
            if k!="registration":need(g.checked_admin_probe(route,200)==new,"New Admin location workflow not served: "+k)
        need(g.checked_admin_probe("/admin/",200)==html,"Admin session or route changed")
        g.checked_admin_probe("/admin/registrations/real/growth-ad-studio",401,post=True)
        g.checked_admin_probe("/internal/registration-review/growth-ad-studio",403,post=True,socket=g.SOCKET,invalid=True)
        need(g.duration.verified_live()==pay and m.public_baseline()==baseline and all(m.output(["systemctl","show",u,"-p","MainPID","--value"])==p for u,p in pids.items()),"Unrelated production service or payment change")
    except BaseException:
        for k in reversed(changed):
            path,old,new,meta,_=plan[k]
            need(path.read_bytes()==new,"Concurrent source change; private backup: "+str(backup))
            g.atomic(path,old,meta)
        if staff_restart_attempted:
            m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
            g.wait_staff()
        for key,(_,old,_,_,route) in plan.items():
            served=get_web(route) if key=="registration" else g.checked_admin_probe(route,200)
            need(served==old,"Restored asset is not being served: "+key+"; backup: "+str(backup))
        print("LOCATION UI ASSETS RESTORED; PRIVATE BACKUP:",backup,flush=True)
        raise
    print("SIGNUP BUSINESS GPS FIRST: LIVE",flush=True)
    print("ADMIN REUSE OF SAVED SIGNUP LOCATION: LIVE",flush=True)
    print("ADDRESS-ONLY FALLBACK RETAINED; NO AUTOMATIC UNVERIFIED MAP PINS",flush=True)
    print("ADVERTISING, PAYMENTS AND ADMIN SESSION POLICY UNCHANGED",flush=True)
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
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
