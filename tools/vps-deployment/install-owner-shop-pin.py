#!/usr/bin/env python3
"""Deploy owner-selected map pins after the tested migration.
Do not change payment configuration, historical accounts, admission lists, or
existing registration evidence. Only restart the merchant location receiver.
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
COMMIT="63759b243dc50be3a05364991b0df16a10f72ca8"
P="services/teyza-vps-registration/commerce/"
W="web/app-first/public/"
ENTRY=Path("/opt/teyza-approved-location/approved-location-entry.cjs")
GROWTH=Path("/opt/teyza-business-growth-site")
PINS={
 "sql":(P+"011_owner_shop_pin.sql","2f9a886eed863488ba32a12e1185ff0f657e06a9"),
 "prior":(P+"007_approved_location_completion.sql","c2a0d6fa4088d4e20cd2b4a32306b5278a030058"),
 "entry":(P+"approved-location-entry.cjs","e75f858242d39dbecfce4c31535ddb2154aa3047"),
 "page":(W+"business-growth.html","71c30fea7afc38096fc517bd860d10718230c6ed"),
 "js":(W+"js/business-growth.mjs","cc720507c034185ff7cec455be0e88b09f1263ad"),
}
ASSETS={
 "entry":(ENTRY,("53e2d7ee55334825c64ffdc9386fff6889972ea1",)),
 "page":(GROWTH/"growth-page",("a46ac48cfc80257c031b431830a67eea664a8c2d","0206840abdffeb1d5fe2da6e890c240e33677b9c")),
 "js":(GROWTH/"growth-js",("ff8a741e4d59554539346046c002541a4227e287","ad401408253401c4fcdbbabd40801f14470a7286")),
}
FUNCTION="owner_confirm_shop_pin"
SIG=FUNCTION+"(text,text,text,text,text,jsonb)"
TABLE="owner_shop_pin_confirmations"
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
    return mod.load_growth()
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
def verify_schema(m,sql,prior):
    old="approved_location_owner(text,text,text,text,text,jsonb)"
    need(installed_hash(m,old)==function_hash(prior,"approved_location_owner"),"Prior owner location function differs")
    state=m.psql("SELECT (to_regclass('teyza_registration."+TABLE+"') IS NOT NULL)::int,(to_regprocedure('teyza_registration."+SIG+"') IS NOT NULL)::int")
    if state=="0|0":
        need(m.psql("SELECT count(*) FROM pg_constraint WHERE conrelid='teyza_registration.approved_location_followups'::regclass AND conname IN ('approved_location_followups_state_check','approved_location_followups_check')")=="2","Prior follow-up constraints differ")
        m.command(m.PSQL+["-w","-f","-"],data=sql,timeout=45)
    else:need(state=="1|1","Partial owner pin migration; manual review required")
    need(installed_hash(m,SIG)==function_hash(sql,FUNCTION),"Installed pin function body differs")
    need(m.psql("SELECT (p.prosecdef AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee NOT IN (p.proowner,(SELECT oid FROM pg_roles WHERE rolname='teyza_commerce_api'))))::text FROM pg_proc p WHERE p.oid='teyza_registration."+SIG+"'::regprocedure")=="true","Pin function security differs")
    need(m.psql("SELECT (relowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(relacl,acldefault('r',relowner))) a WHERE a.grantee<>relowner))::text FROM pg_class WHERE oid='teyza_registration."+TABLE+"'::regclass")=="true","Pin audit table permissions differ")
    for role in ("teyza_commerce_api","teyza_commerce_payment","teyza_commerce_moderator","teyza_staff_app","teyza_real_review","teyza_approved_listing_reader"):
        allowed="true" if role=="teyza_commerce_api" else "false"
        need(m.psql("SELECT (has_function_privilege('"+role+"','teyza_registration."+SIG+"','EXECUTE')="+allowed+" AND NOT has_table_privilege('"+role+"','teyza_registration."+TABLE+"','SELECT,INSERT,UPDATE,DELETE'))::text")=="true","Unexpected pin role permissions")
    need(m.psql("SELECT count(*) FROM pg_constraint WHERE conrelid='teyza_registration.approved_location_followups'::regclass AND conname IN ('approved_location_followups_state_check','approved_location_followups_check') AND position('superseded' in pg_get_constraintdef(oid))>0")=="2","Follow-up audit constraints differ")
    print("OWNER PIN SCHEMA AND RESTRICTED ROLE: VERIFIED",flush=True)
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
     'ownerConfirmedPins',(SELECT count(*) FROM teyza_registration.owner_shop_pin_confirmations),
     'activeListings',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_listing_active(a.registration_id)),
     'mapLocationPending',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_listing_active(a.registration_id) AND a.record#>>'{location,mapPublicationPending}'='true')
     )::text"""))
    result.update(sellingCheckoutEligible=len(state["sell"]),advertisingCheckoutEligible=len(state["advertise"]))
    print("OWNER PIN AND CHECKOUT STATUS:",json.dumps(result,sort_keys=True),flush=True)
def install(g):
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
    verify_schema(m,data["sql"],data["prior"])
    backup=Path(tempfile.mkdtemp(prefix="teyza-owner-pin-backup-",dir="/root"))
    for k,raw in before.items():m.write_private(backup/k,raw)
    changed=[]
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
    except BaseException:
        for k in reversed(changed):
            path=ASSETS[k][0]
            need(path.read_bytes()==data[k],"Concurrent asset change; private backup: "+str(backup))
            m.atomic_public(path,before[k],0o644)
        if "entry" in changed:m.command(["systemctl","restart",unit],timeout=60)
        print("OWNER PIN RUNTIME AND WEBSITE RESTORED; ADDITIVE MIGRATION RETAINED; PRIVATE BACKUP:",backup,flush=True)
        raise
    status(g)
    print("OWNER SHOP LOCATION CONFIRMATION: LIVE",flush=True)
    print("NO DEVICE GPS OR SECOND ADMIN LOCATION APPROVAL REQUIRED",flush=True)
    print("EXISTING ELIGIBILITY TIMER RETAINED; NO CHARGES INITIATED",flush=True)
    print("HISTORICAL PAYSTACK AND CUSTOMER CARD SETTLEMENT UNCHANGED",flush=True)
    print("PRIVATE ROLLBACK BACKUP:",backup,flush=True)
def main():
    p=argparse.ArgumentParser();p.add_argument("operation",choices=["install","status"]);a=p.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    g=load()
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if a.operation=="install":install(g)
        else:status(g)
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,subprocess.TimeoutExpired) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
