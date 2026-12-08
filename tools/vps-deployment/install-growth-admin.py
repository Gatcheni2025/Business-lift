#!/usr/bin/env python3
"""Add authenticated growth review to the existing Admin service.
The live commerce payment process and existing Paystack endpoint are not restarted.
Only existing historically cleared accounts can be admitted by the refresh timer.
"""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import tempfile
import time
import subprocess

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("duration",HERE/"install-advertising-duration-ui.py")
duration=importlib.util.module_from_spec(spec);spec.loader.exec_module(duration)
live=duration.live;location=duration.location;m=duration.m;need=m.need
RELEASE="a3a1aed9149b87805c423be51e55486189a0d421"
P="services/teyza-vps-registration/"
PINS={
 "sql":(P+"commerce/008_admin_growth_review.sql","65d54c6871ea96366c2852497e4733b65f255a15"),
 "bridge":(P+"commerce/growth-admin-bridge.cjs","4ae0f2ab7836e0e984d9955c9c433861fce1799e"),
 "runtime":(P+"public-review-runtime.cjs","f0685e3894f7faace93c4cfcb3fb0b8f635feb42"),
 "transport":(P+"public-review-transport.cjs","328277f4b7271d9003ac03f7b264a65bcadee314"),
 "ui":(P+"commerce/growth-admin-ui.js","7b50a9fd3c87cef9b0f73e59380b7c8646c5c714"),
}
STAFF=Path("/opt/teyza-staff-v72-email-411566186bb8da63")
REVIEW_ROOT=Path("/opt/teyza-registration-live-services")/P
SOCKET="/run/teyza-public-review/review.sock"
REVIEW_UNIT="teyza-public-review.service"
STAFF_UNIT="teyza-staff.service"
NAMES=("approved_growth_admin_queue(bytea)","approved_growth_admin_location(bytea,uuid,text,text,boolean)","approved_growth_admin_publish(bytea,uuid,text,boolean)")
ACTIONS=("growth-list","growth-location-decide","growth-ad-publish")
MANAGER=Path("/opt/teyza-growth-admin")
TIMER="teyza-advertising-admission.timer"
SERVICE="teyza-advertising-admission.service"
DEPS={"install-combined-commerce-locked.py":"b44b87c50eb497d0b2c35cb9d9961654d6c88c83",
      "stage-commerce-paystack.py":"2ee17a8fa7caf1235ec35c1791423034d82dda40",
      "activate-commerce-paystack.py":"6c9578e62434e140bdf0f7810ab4d9d04128b6e0",
      "install-approved-location-followup.py":"7065552412f5043af954e31207e2facf0aa87a60",
      "install-advertising-duration-ui.py":"52ea84193504d198707d088c39d522f106c09c09"}

def fetch(key):
    relative,pin=PINS[key]
    data=m.command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000",
        "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+RELEASE+"/"+relative],timeout=50).stdout
    need(m.blob(data)==pin,"Pinned growth admin source differs: "+key)
    return data

def one(raw,anchor,replacement):
    need(raw.count(anchor)==1,"Unknown existing Admin source anchor: "+anchor[:60].decode())
    return raw.replace(anchor,replacement,1)

def patch_gateway(raw):
    anchor=b"'/admin/registrations/real/finance'"
    addition=b"".join(b",'/admin/registrations/real/"+x.encode()+b"'" for x in ACTIONS)
    # Must retain the existing auth.session / requireAdmin / session check.
    auth=b"const id=await auth.session(token);requireAdmin(id);result=await genuineReview(id,token,req.url.split('/').pop(),await jsonBody(req));if(!same(await auth.session(token),id))throw err(403,'Session changed.');"
    need(raw.count(auth)==1,"Existing full-Admin review gateway guard differs")
    if anchor+addition in raw:
        need(all(raw.count(b"'/admin/registrations/real/"+x.encode()+b"'")==1 for x in ACTIONS),"Duplicate growth route")
        return raw
    need(not any(b"'/admin/registrations/real/"+x.encode()+b"'" in raw for x in ACTIONS),"Partial growth gateway patch")
    return one(raw,anchor,anchor+addition)

def patch_ui(raw,ui):
    # Preserve existing combined Admin asset and its finance and final-review UI.
    reset=b"function resetRealReview(){"
    load=b"closeRealReviewDialog();organizeRealReviewWorkspace();"
    if b"function initGrowthAdmin(){" in raw:
        need(raw.endswith(b"\n"+ui) and raw.count(reset+b"\n resetGrowthAdmin();")==1
             and raw.count(load+b"initGrowthAdmin();")==1,"Unknown existing growth dashboard")
        return raw
    need(b"growthAdminSequence" not in raw,"Partial growth dashboard patch")
    need(b"if(!isVerificationAdmin()||$('business-verification').hidden)return;" in raw,"Existing Admin browser guard differs")
    raw=one(raw,reset,reset+b"\n resetGrowthAdmin();")
    raw=one(raw,load,load+b"initGrowthAdmin();")
    return raw+b"\n"+ui

def trusted(path):
    need(not path.is_symlink() and m.root_path(path)==path and path.is_file(),"Untrusted Admin source: "+path.name)
    return path.read_bytes()

def accepted_replace(path,old_pin,after):
    before=trusted(path)
    need(m.blob(before.replace(b"\r\n",b"\n")) in (old_pin,m.blob(after)),"Existing "+path.name+" differs; blob "+m.blob(before))
    return before,after

def atomic(path,data,old_stat):
    fd,tmp=tempfile.mkstemp(prefix=".teyza-growth-",dir=path.parent)
    try:
        with os.fdopen(fd,"wb") as f:
            os.fchown(f.fileno(),old_stat.st_uid,old_stat.st_gid)
            os.fchmod(f.fileno(),stat.S_IMODE(old_stat.st_mode))
            f.write(data);f.flush();os.fsync(f.fileno())
        os.replace(tmp,path)
    finally:
        if os.path.lexists(tmp):os.unlink(tmp)

def schema(sql):
    exists=m.psql("SELECT (to_regclass('teyza_registration.growth_ad_review_audit') IS NOT NULL)::int,"+
      ",".join("(to_regprocedure('teyza_registration."+name+"') IS NOT NULL)::int" for name in NAMES))
    if exists=="0|0|0|0":
        m.command(m.PSQL+["-w","-f","-"],data=sql,timeout=60)
    else:need(exists=="1|1|1|1","Partial growth review schema; inspect before retry")
    bodies=re.findall(rb"CREATE FUNCTION teyza_registration\.(approved_growth_admin_[a-z_]+)\(.*?AS \$fn\$(.*?)\$fn\$;",sql,re.S)
    need(len(bodies)==3,"Unexpected growth review schema manifest")
    expected=sorted(name.decode()+"|"+hashlib.sha256(body).hexdigest() for name,body in bodies)
    actual=m.psql("SELECT p.proname,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='teyza_registration' AND p.proname IN ('approved_growth_admin_queue','approved_growth_admin_location','approved_growth_admin_publish') ORDER BY p.proname").splitlines()
    need(actual==expected,"Growth review DB functions differ")
    for name in NAMES:
        sig="teyza_registration."+name
        need(m.psql("SELECT (p.prosecdef AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND p.proconfig=ARRAY['search_path=pg_catalog, teyza_registration, teyza, pg_temp'] AND has_function_privilege('teyza_real_review',p.oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee NOT IN (p.proowner,(SELECT oid FROM pg_roles WHERE rolname='teyza_real_review'))))::text FROM pg_proc p WHERE p.oid='"+sig+"'::regprocedure")=="true","Growth review permissions differ")
    need(m.psql("SELECT has_table_privilege('teyza_real_review','teyza_registration.growth_ad_review_audit','SELECT,INSERT,UPDATE,DELETE')::text")=="false","Review runtime must not have direct audit access")
    print("SESSION-BOUND GROWTH ADMIN SCHEMA: VERIFIED",flush=True)

def http(path,host="admin.teyza.co.za",post=False,socket=None,invalid=False):
    args=["curl","--disable","--noproxy","*","-sS","--max-time","12","-w","\n%{http_code}"]
    if socket:args+=["--unix-socket",socket];url="http://localhost"+path
    else:args+=["--resolve",host+":443:127.0.0.1"];url="https://"+host+path
    if post:
        # Existing public staff gateway requires both CSRF headers before
        # it evaluates the session. Never forward them to the private socket,
        # which intentionally rejects Origin on its own internal protocol.
        if not socket:
            need(host=="admin.teyza.co.za","Unexpected Admin probe host")
            args+=["-H","X-Teyza-Admin: 1","-H","Origin: https://admin.teyza.co.za"]
        args+=["-H","Content-Type: application/json","--data","{}"]
    if invalid:args+=["-H","Authorization: Bearer "+"0"*64]
    raw=m.command(args+[url],timeout=15).stdout
    data,status=raw.rsplit(b"\n",1)
    return int(status),data

def wait_review():
    for _ in range(20):
        try:
            status,raw=http("/health",socket=SOCKET)
            if status==200 and json.loads(raw).get("reviewReady") is True and m.output(["systemctl","is-active",REVIEW_UNIT])=="active":return
        except (RuntimeError,OSError,ValueError,subprocess.TimeoutExpired):pass
        time.sleep(2)
    raise RuntimeError("Existing private review service did not return healthy")

def wait_staff():
    for _ in range(20):
        try:
            if http("/admin/")[0]==200 and m.output(["systemctl","is-active",STAFF_UNIT])=="active":return
        except (RuntimeError,OSError,ValueError,subprocess.TimeoutExpired):pass
        time.sleep(2)
    raise RuntimeError("Existing staff service did not return healthy")

def checked_admin_probe(path,expected,post=False,socket=None,invalid=False):
    # Preserve the real authentication result; a 429 is never acceptance.
    # Pace serial public probes to avoid exhausting the shared rate limit.
    for attempt,delay in enumerate((2,4,8,16,24)):
        if not socket:time.sleep(delay)
        status,raw=http(path,post=post,socket=socket,invalid=invalid)
        if status==429 and not socket and attempt<4:
            print("ADMIN PROBE RATE LIMITED; RETRYING:",path,flush=True)
            continue
        need(status==expected,"Admin probe "+path+": expected HTTP "+str(expected)+", received HTTP "+str(status))
        print(("PRIVATE" if socket else "PUBLIC")+" ADMIN PROBE:",path,"HTTP",status,flush=True)
        return raw

def verify_admin(new_ui,with_growth):
    wait_review();wait_staff()
    need(checked_admin_probe("/admin/staff-v72-real-review.js",200)==new_ui,"Admin asset HTTP differs")
    for action in ("finance","final-list"):
        checked_admin_probe("/admin/registrations/real/"+action,401,post=True)
    if with_growth:
        for action in ACTIONS:
            checked_admin_probe("/admin/registrations/real/"+action,401,post=True)
        checked_admin_probe("/internal/registration-review/growth-list",403,post=True,socket=SOCKET,invalid=True)
        print("ADMIN GROWTH API: LIVE; UNAUTHENTICATED AND INVALID SESSIONS REJECTED",flush=True)

def timer_files():
    unit=("[Unit]\nDescription=Refresh cleared Teyza advertising admission\nAfter=postgresql.service\n"
          "[Service]\nType=oneshot\nUser=root\nGroup=root\nUMask=0077\n"
          "ExecStart=/usr/bin/python3 -I "+str(MANAGER/"install-growth-admin.py")+" refresh\n"
          "TimeoutStartSec=45\nNoNewPrivileges=true\nPrivateTmp=true\nProtectSystem=strict\n"
          "ProtectHome=true\nReadWritePaths=/opt/teyza-commerce-live /run/lock\n"
          "RestrictAddressFamilies=AF_UNIX\n").encode()
    timer=("[Unit]\nDescription=Re-evaluate cleared advertising checkout after location review\n"
           "[Timer]\nOnBootSec=1min\nOnUnitInactiveSec=1min\nAccuracySec=5s\nUnit="+SERVICE+"\n"
           "[Install]\nWantedBy=timers.target\n").encode()
    return {Path("/etc/systemd/system")/SERVICE:unit,Path("/etc/systemd/system")/TIMER:timer}

def install_timer():
    if not os.path.lexists(MANAGER):MANAGER.mkdir(mode=0o700)
    need(not MANAGER.is_symlink() and m.root_path(MANAGER)==MANAGER and stat.S_IMODE(MANAGER.stat().st_mode)==0o700,"Unexpected private eligibility manager")
    bundle={name:trusted(HERE/name) for name in DEPS}
    for name,raw in bundle.items():need(m.blob(raw)==DEPS[name],"Eligibility dependency pin differs: "+name)
    bundle["install-growth-admin.py"]=trusted(Path(__file__).resolve())
    for name,raw in bundle.items():
        path=MANAGER/name
        if not os.path.lexists(path):m.write_private(path,raw)
        else:need(trusted(path)==raw,"Existing eligibility manager differs: "+name)
    for path,raw in timer_files().items():
        if not os.path.lexists(path):m.write_private(path,raw,0o644)
        else:need(trusted(path)==raw,"Existing eligibility timer differs")
    m.command(["systemd-analyze","verify",*timer_files()],timeout=60)
    m.command(["systemctl","daemon-reload"])
    m.command(["systemctl","enable","--now",TIMER],timeout=60)
    need(m.output(["systemctl","is-active",TIMER])=="active","Eligibility timer not active")
    print("AUTOMATIC CLEARED ADVERTISING ELIGIBILITY REFRESH: ENABLED",flush=True)

def refresh():
    # No external network, no refresh of historical registry, no provider
    # calls, no selling changes, no new clearance creation. Empty admission
    # is an emergency purchase pause and is never reopened by this timer.
    before=live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))
    if not before["sell"] and not before["advertise"]:
        print("PURCHASES PAUSED; NO AUTOMATIC REOPEN",flush=True);return
    if m.psql("SELECT teyza_registration.combined_history_ready()::text")!="true":
        print("HISTORICAL INVENTORY STALE; ADMISSION UNCHANGED",flush=True);return
    policy=live.policy(json.loads(m.psql(live.POLICY_SQL)))
    after=live.policy({"schema":1,"sell":before["sell"],"advertise":policy["advertise"]})
    need(live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))==before,"Concurrent eligibility update")
    if after!=before:
        m.atomic_public(live.ADMISSION,(json.dumps(after,sort_keys=True)+"\n").encode(),0o644)
    print("CLEARED ADVERTISING ELIGIBLE:",len(after["advertise"]),"; SELLING ADMISSION UNCHANGED",flush=True)

def install():
    payment_pid=duration.verified_live()
    merchant_pid=m.output(["systemctl","show",m.UNITS[0],"-p","MainPID","--value"])
    need(merchant_pid.isdigit() and int(merchant_pid)>1,"Merchant runtime inactive")
    baseline=m.public_baseline()
    need(m.output(["systemctl","show",STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(STAFF),"Unexpected staff root")
    execstart=m.output(["systemctl","show",REVIEW_UNIT,"-p","ExecStart","--value"])
    need(str(REVIEW_ROOT/"public-review-runtime.cjs") in execstart,"Unexpected isolated review entry point")
    pid=m.output(["systemctl","show","teyza-public-payment.service","-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Trusted existing Node runtime unavailable")
    node=m.root_path(Path("/proc")/pid/"exe")
    data={name:fetch(name) for name in PINS}
    assets={}
    for path,key,oldpin in ((REVIEW_ROOT/"public-review-runtime.cjs","runtime","fffee3d50860d8db464d0a4afd469eef8e25cbdd"),
        (REVIEW_ROOT/"public-review-transport.cjs","transport","481702f7c46f46ca1e437f1d0081f6a52d2fde0a"),
        (STAFF/"public-review-transport.cjs","transport","481702f7c46f46ca1e437f1d0081f6a52d2fde0a")):
        assets[path]=accepted_replace(path,oldpin,data[key])
    gateway=STAFF/"gateway.cjs";app=STAFF/"app-real-review.js"
    old_gateway=trusted(gateway);old_ui=trusted(app)
    assets[gateway]=(old_gateway,patch_gateway(old_gateway))
    assets[app]=(old_ui,patch_ui(old_ui,data["ui"]))
    verify_admin(old_ui,False)
    bridge=REVIEW_ROOT/"commerce/growth-admin-bridge.cjs"
    if not os.path.lexists(bridge.parent):m.make_runtime_dir(bridge.parent)
    need(not bridge.parent.is_symlink() and m.root_path(bridge.parent)==bridge.parent and stat.S_IMODE(bridge.parent.stat().st_mode)==0o755,"Unexpected review module directory")
    if os.path.lexists(bridge):need(trusted(bridge)==data["bridge"],"Existing growth bridge differs")
    with tempfile.TemporaryDirectory(prefix="teyza-growth-syntax-",dir="/root") as d:
        for i,raw in enumerate([b for _,b in assets.values()]+[data["bridge"]]):
            path=Path(d)/("candidate-"+str(i)+".cjs");path.write_bytes(raw)
            m.command([node,"--check",path])
    schema(data["sql"])
    backup=Path(tempfile.mkdtemp(prefix="teyza-growth-admin-backup-",dir="/root"))
    original_stat={path:path.stat() for path in assets}
    for i,(path,(before,after)) in enumerate(assets.items()):m.write_private(backup/("source-"+str(i)),before)
    m.write_private(backup/"manifest.json",json.dumps([str(p) for p in assets]).encode())
    changed=[];created_bridge=False;review_restarted=False;staff_restarted=False
    try:
        need(duration.verified_live()==payment_pid and m.public_baseline()==baseline,"Concurrent live service change")
        if not os.path.lexists(bridge):m.write_private(bridge,data["bridge"],0o644);created_bridge=True
        for path,(before,after) in assets.items():
            need(path.read_bytes()==before,"Concurrent Admin source change")
            if before!=after:atomic(path,after,original_stat[path]);changed.append(path)
        review_restarted=any(p.is_relative_to(REVIEW_ROOT) for p in changed) or created_bridge
        staff_restarted=any(p.is_relative_to(STAFF) for p in changed)
        if review_restarted:m.command(["systemctl","restart",REVIEW_UNIT],timeout=60);wait_review()
        if staff_restarted:m.command(["systemctl","restart",STAFF_UNIT],timeout=60);wait_staff()
        verify_admin(assets[app][1],True)
        need(duration.verified_live()==payment_pid and m.public_baseline()==baseline and m.output(["systemctl","show",m.UNITS[0],"-p","MainPID","--value"])==merchant_pid,"Existing merchant or payment service changed")
    except BaseException:
        for path in reversed(changed):
            before,after=assets[path]
            need(path.read_bytes()==after,"Concurrent Admin source change; inspect private backup")
            atomic(path,before,original_stat[path])
        if created_bridge:bridge.unlink()
        if review_restarted:m.command(["systemctl","restart",REVIEW_UNIT],timeout=60);wait_review()
        if staff_restarted:m.command(["systemctl","restart",STAFF_UNIT],timeout=60);wait_staff()
        print("ADMIN SOURCES RESTORED; ADDITIVE SCHEMA RETAINED; PRIVATE BACKUP:",backup,flush=True)
        raise
    print("ADMIN COMMERCE DASHBOARD: LIVE",flush=True)
    install_timer()
    refresh()
    need(duration.verified_live()==payment_pid,"Original live Paystack process changed")
    print("EXISTING PAYSTACK AND HISTORICAL SUBSCRIPTIONS UNCHANGED; NO CHARGES INITIATED",flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("operation",choices=["install","refresh"])
    args=parser.parse_args();os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if args.operation=="install":install()
        else:refresh()
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,subprocess.TimeoutExpired) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
