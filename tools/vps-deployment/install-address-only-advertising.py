#!/usr/bin/env python3
"""Deploy saved-address advertising and retain the live Paystack receiver.
The existing clearance and historical reconciliation policy is preserved.
No coordinates are created and no payment is initiated by the installer.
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
import subprocess
import tempfile
import time

MANAGER=Path("/opt/teyza-growth-admin/prepare-commercial-launch.py")
MANAGER_PIN="9666fd93af5bafd43dd6c67a9100f0daad2f1479"
COMMIT="a9f88f4437d3d6c37ccab13cbb478d832da33366"
NEW_MANAGER=Path("/opt/teyza-growth-admin/install-address-only-advertising.py")
P="services/teyza-vps-registration/commerce/"
W="web/app-first/public/"
ENTRY=Path("/opt/teyza-approved-location/approved-location-entry.cjs")
GROWTH=Path("/opt/teyza-business-growth-site")
PINS={
 "sql":(P+"012_address_only_advertising.sql","a153085917de601afcca1186b3e836e6f636005b"),
 "prior_claim":(P+"006_payment_runtime.sql","4f04bd5754488098f54ed7073883475410922089"),
 "prior_ads":(P+"003_orders_and_ads.sql","7e5cca3b0e94a99bfe7bdcd1cd224e5b844e7bf0"),
 "prior_admin":(P+"008_admin_growth_review.sql","65d54c6871ea96366c2852497e4733b65f255a15"),
 "entry":(P+"approved-location-entry.cjs","6f4fa32c1cbe50d89906602de15414e43c199dd7"),
 "page":(W+"business-growth.html","4f70288c49832eb5cb0fa5f4ece17de43fb9a08e"),
 "js":(W+"js/business-growth.mjs","9943849a63d7a78edb8fd81a6183a9f56ea17999"),
}
ASSETS={
 "entry":(ENTRY,("e75f858242d39dbecfce4c31535ddb2154aa3047",)),
 "page":(GROWTH/"growth-page",("71c30fea7afc38096fc517bd860d10718230c6ed",)),
 "js":(GROWTH/"growth-js",("cc720507c034185ff7cec455be0e88b09f1263ad",)),
}
FUNCTION="owner_confirm_ad_address"
SIG=FUNCTION+"(text,text,text,text,text,boolean)"
TABLE="owner_ad_address_confirmations"
REPLACED={
 "commerce_growth_claim(text,text,text,text,text,integer,uuid,text)":"prior_claim",
 "commerce_publish_ad(uuid)":"prior_ads",
 "commerce_public_ads(double precision,double precision,integer)":"prior_ads",
 "approved_growth_admin_queue(bytea)":"prior_admin",
 "approved_growth_admin_publish(bytea,uuid,text,boolean)":"prior_admin",
}
NEW_FUNCTIONS=(SIG,"ad_address_snapshot(jsonb)","advertising_address_ready(text)")
OLD_GATE="""service='advertise' AND record#>>'{business,locationPublicationConsent}'='true'
 AND coalesce(record#>>'{location,mapPublicationPending}','false')<>'true'
 AND CASE WHEN jsonb_typeof(record#>'{location,latitude}')='number'
 AND jsonb_typeof(record#>'{location,longitude}')='number'
 THEN (record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22
 AND (record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 ELSE false END"""
NEW_GATE="""service='advertise' AND record#>>'{business,locationPublicationConsent}'='true'
 AND (length(btrim(coalesce(record#>>'{location,address}','')))>0
 OR teyza_registration.advertising_address_ready(registration_id))"""
def address_policy(sql):
    need(sql.count(OLD_GATE)==1,"Existing admission policy differs")
    return sql.replace(OLD_GATE,NEW_GATE,1)
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def blob(raw):return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def trusted(path,mode):
    need(path.is_file() and not path.is_symlink() and path.resolve()==path,"Untrusted file "+path.name)
    for p in (path,*path.parents):
        s=p.stat();need(s.st_uid==0 and not s.st_mode&0o022,"Untrusted path ownership or permissions")
    need(stat.S_IMODE(path.stat().st_mode)==mode,"Unexpected file mode "+path.name)
    return path.read_bytes()
def load():
    need(blob(trusted(MANAGER,0o600))==MANAGER_PIN,"Commercial manager source differs")
    spec=importlib.util.spec_from_file_location("commercial",MANAGER)
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
    return mod,mod.load_growth()
def source(m,key):
    path,pin=PINS[key]
    data=m.command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000",
      "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+COMMIT+"/"+path],timeout=50).stdout
    need(blob(data)==pin,"Release source hash mismatch: "+key)
    return data
def function_hash(sql,name):
    found=re.findall(rb"CREATE(?: OR REPLACE)? FUNCTION teyza_registration\."+name.encode()+rb"\(.*?AS \$fn\$(.*?)\$fn\$;",sql,re.S)
    need(len(found)==1,"Unexpected SQL source for "+name)
    return hashlib.sha256(found[0]).hexdigest()
def installed_hash(m,sig):
    return m.psql("SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='teyza_registration."+sig+"'::regprocedure")
def verify_schema(m,data):
    sql=data["sql"]
    state=m.psql("SELECT (to_regclass('teyza_registration."+TABLE+"') IS NOT NULL)::int,(to_regprocedure('teyza_registration."+SIG+"') IS NOT NULL)::int")
    if state=="0|0":
        for sig,key in REPLACED.items():
            need(installed_hash(m,sig)==function_hash(data[key],sig.split("(")[0]),"Unexpected existing SQL function: "+sig)
        m.command(m.PSQL+["-w","-f","-"],data=sql,timeout=45)
    else:need(state=="1|1","Partial address migration; manual review required")
    for sig in (*NEW_FUNCTIONS,*REPLACED):
        need(installed_hash(m,sig)==function_hash(sql,sig.split("(")[0]),"Installed address function differs: "+sig)
    need(m.psql("SELECT (p.prosecdef AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee NOT IN (p.proowner,(SELECT oid FROM pg_roles WHERE rolname='teyza_commerce_api'))))::text FROM pg_proc p WHERE p.oid='teyza_registration."+SIG+"'::regprocedure")=="true","Address function security differs")
    need(m.psql("SELECT (relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>relowner))::text FROM pg_class WHERE oid='teyza_registration."+TABLE+"'::regclass")=="true","Address audit table permissions differ")
    for role in ("teyza_commerce_api","teyza_commerce_payment","teyza_commerce_moderator","teyza_staff_app","teyza_real_review","teyza_approved_listing_reader"):
        allowed="true" if role=="teyza_commerce_api" else "false"
        need(m.psql("SELECT (has_function_privilege('"+role+"','teyza_registration."+SIG+"','EXECUTE')="+allowed+" AND NOT has_table_privilege('"+role+"','teyza_registration."+TABLE+"','SELECT,INSERT,UPDATE,DELETE'))::text")=="true","Unexpected address role permissions")
    print("ADDRESS CONFIRMATION SCHEMA AND OWNER ROLE: VERIFIED",flush=True)
def refresh(commercial,g):
    # Pre-admit only the same historically cleared accounts with a saved address.
    # The SQL checkout claim independently requires owner confirmation.
    # Keep the original new-account cutoff, emergency pause and reconciliation.
    g.live.POLICY_SQL=address_policy(g.live.POLICY_SQL)
    commercial.refresh(g)
def timer_plan(commercial,g):
    m=g.m
    unit=Path("/etc/systemd/system")/g.SERVICE
    timer=Path("/etc/systemd/system")/g.TIMER
    template=g.timer_files()
    old=("ExecStart=/usr/bin/python3 -I "+str(g.MANAGER/"install-growth-admin.py")+" refresh\n").encode()
    active=("ExecStart=/usr/bin/python3 -I "+str(commercial.ENTRY)+" refresh\n").encode()
    new=("ExecStart=/usr/bin/python3 -I "+str(NEW_MANAGER)+" refresh\n").encode()
    need(template[unit].count(old)==1,"Existing timer template differs")
    prior=template[unit].replace(old,active,1)
    after=template[unit].replace(old,new,1)
    before=trusted(unit,0o644)
    need(before in (prior,after) and trusted(timer,0o644)==template[timer],"Unexpected commercial eligibility timer")
    need(m.output(["systemctl","show",g.SERVICE,"-p","DropInPaths","--value"])=="","Unexpected timer overrides")
    return unit,before,after
def health(g):
    m=g.m;live=g.live
    state=live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))
    raw=json.loads(g.duration.checked_probe(m.ROUTE+"/payment/health",200))
    need(raw.get("ok") is True and raw.get("provider")=="paystack" and raw.get("checkoutReady") is True
         and raw.get("testReady") is False and raw.get("customerCardPaymentsReady") is False
         and raw.get("sellingCheckoutReady") is bool(state["sell"]) and raw.get("advertisingCheckoutReady") is bool(state["advertise"]),"Existing live checkout state differs")
    return state
def status(g):
    m=g.m;state=health(g)
    result=json.loads(m.psql("""SELECT jsonb_build_object(
     'ownerConfirmedAddresses',(SELECT count(*) FROM teyza_registration.owner_ad_address_confirmations),
     'activeListings',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_listing_active(a.registration_id)),
     'mapLocationPending',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_listing_active(a.registration_id) AND a.record#>>'{location,mapPublicationPending}'='true')
     )::text"""))
    result.update(sellingCheckoutEligible=len(state["sell"]),advertisingCheckoutEligible=len(state["advertise"]))
    print("ADDRESS AND CHECKOUT STATUS:",json.dumps(result,sort_keys=True),flush=True)
def install(commercial,g):
    m=g.m;live=g.live;unit=m.UNITS[0]
    pay=g.duration.verified_live()
    state=health(g)
    baseline=m.public_baseline()
    g.duration.verify_merchant()
    need(m.output(["systemctl","is-active",g.TIMER])=="active","Existing eligibility timer inactive")
    pid=m.output(["systemctl","show",unit,"-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1 and str(ENTRY) in m.output(["systemctl","show",unit,"-p","ExecStart","--value"]),"Unexpected location receiver")
    node=m.root_path(Path("/proc")/pid/"exe")
    data={k:source(m,k) for k in PINS}
    before={}
    for k,(path,oldpins) in ASSETS.items():
        raw=trusted(path,0o644)
        need(blob(raw) in (*oldpins,PINS[k][1]),"Unexpected installed asset: "+k)
        before[k]=raw
    with tempfile.TemporaryDirectory(prefix="teyza-pin-syntax-",dir="/root") as d:
        for k,suffix in (("entry",".cjs"),("js",".mjs")):
            f=Path(d)/(k+suffix);f.write_bytes(data[k]);m.command([node,"--check",f])
    verify_schema(m,data)
    address_policy(g.live.POLICY_SQL)
    unit_path,unit_before,unit_after=timer_plan(commercial,g)
    self_bytes=trusted(Path(__file__).resolve(),0o600)
    if not os.path.lexists(NEW_MANAGER):m.write_private(NEW_MANAGER,self_bytes)
    else:need(trusted(NEW_MANAGER,0o600)==self_bytes,"Existing address manager differs")
    backup=Path(tempfile.mkdtemp(prefix="teyza-address-ad-backup-",dir="/root"))
    for k,raw in before.items():m.write_private(backup/k,raw)
    m.write_private(backup/"admission-service",unit_before)
    changed=[];timer_changed=False
    try:
        need(g.duration.verified_live()==pay and m.public_baseline()==baseline and health(g)==state,"Concurrent payment or routing change")
        for k in ("entry","js","page"):
            path=ASSETS[k][0]
            need(path.read_bytes()==before[k],"Concurrent asset change: "+k)
            if before[k]==data[k]:continue
            m.atomic_public(path,data[k],0o644);changed.append(k)
            if k=="entry":
                m.command(["systemctl","restart",unit],timeout=60)
                for attempt in range(15):
                    try:
                        need(m.output(["systemctl","is-active",unit])=="active","Merchant inactive")
                        g.location.verify_merchant(False)
                        break
                    except (RuntimeError,ValueError,OSError):
                        if attempt==14:raise
                        time.sleep(2)
        for k,route in (("js","/js/business-growth.mjs"),("page","/business-growth.html")):
            need(g.duration.checked_probe(route,200)==data[k],"New owner confirmation asset not served: "+k)
        g.duration.verify_merchant()
        need(g.duration.verified_live()==pay and m.public_baseline()==baseline and health(g)==state,"Payment, admission or routing changed")
        if unit_before!=unit_after:
            need(unit_path.read_bytes()==unit_before,"Concurrent eligibility timer change")
            m.atomic_public(unit_path,unit_after,0o644);timer_changed=True
            m.command(["systemd-analyze","verify",unit_path],timeout=60)
            m.command(["systemctl","daemon-reload"])
            need(str(NEW_MANAGER) in m.output(["systemctl","show",g.SERVICE,"-p","ExecStart","--value"]),"New address admission timer not loaded")
        need(m.output(["systemctl","is-active",g.TIMER])=="active","Eligibility timer inactive")
    except BaseException:
        if timer_changed:
            need(unit_path.read_bytes()==unit_after,"Concurrent timer change; private backup: "+str(backup))
            m.atomic_public(unit_path,unit_before,0o644);m.command(["systemctl","daemon-reload"])
        for k in reversed(changed):
            path=ASSETS[k][0]
            need(path.read_bytes()==data[k],"Concurrent asset change; private backup: "+str(backup))
            m.atomic_public(path,before[k],0o644)
        if "entry" in changed:m.command(["systemctl","restart",unit],timeout=60)
        print("ADDRESS RUNTIME, WEBSITE AND TIMER RESTORED; ADDITIVE MIGRATION RETAINED; PRIVATE BACKUP:",backup,flush=True)
        raise
    # Refresh only after all website/runtime/timer acceptance checks pass.
    # Do not roll back an admission after an owner may have initiated checkout.
    refresh(commercial,g)
    status(g)
    print("SAVED BUSINESS ADDRESS CONFIRMATION: LIVE",flush=True)
    print("NO MAP LINK, COORDINATES OR DEVICE GPS REQUIRED",flush=True)
    print("ADDRESS-ONLY ADVERTISING CHECKOUT: ENABLED FOR CLEARED ACCOUNTS",flush=True)
    print("OWNER CONFIRMATION ENFORCED BY DATABASE; NO CHARGES INITIATED",flush=True)
    print("HISTORICAL PAYSTACK AND CUSTOMER CARD SETTLEMENT UNCHANGED",flush=True)
    print("PRIVATE ROLLBACK BACKUP:",backup,flush=True)
def main():
    p=argparse.ArgumentParser();p.add_argument("operation",choices=["install","status","refresh"]);a=p.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    commercial,g=load()
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if a.operation=="install":install(commercial,g)
        elif a.operation=="refresh":refresh(commercial,g)
        else:status(g)
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,subprocess.TimeoutExpired) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
