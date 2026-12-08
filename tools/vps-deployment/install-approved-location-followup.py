#!/usr/bin/env python3
"""Add GPS follow-up for approved address-only businesses; no Paystack restart."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shlex
import stat
import tempfile
import time

spec=importlib.util.spec_from_file_location("live",Path(__file__).resolve().parent/"activate-commerce-paystack.py")
live=importlib.util.module_from_spec(spec);spec.loader.exec_module(live)
m=live.m;need=m.need
COMMIT="7cb6790be0649070176ac2ca3fa06a080c237bf0"
PINS={
 "services/teyza-vps-registration/commerce/007_approved_location_completion.sql":"c2a0d6fa4088d4e20cd2b4a32306b5278a030058",
 "services/teyza-vps-registration/commerce/approved-location-entry.cjs":"53e2d7ee55334825c64ffdc9386fff6889972ea1",
 "web/app-first/public/business-growth.html":"0206840abdffeb1d5fe2da6e890c240e33677b9c",
 "web/app-first/public/js/business-growth.mjs":"ad401408253401c4fcdbbabd40801f14470a7286",
}
DIR=Path("/opt/teyza-approved-location")
ENTRY=DIR/"approved-location-entry.cjs"
UNIT=m.UNITS[0]
CONF=m.DROPIN/"10-merchant-accepted.conf"
ROUTE="/api/commerce/v1/location"
UUID=live.UUID
OWNER="approved_location_owner(text,text,text,text,text,jsonb)"
REVIEW="approved_location_review(uuid,text,text,text,boolean)"

def fetch(relative):
    data=m.command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000",
      "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+COMMIT+"/"+relative],timeout=50).stdout
    need(m.blob(data)==PINS[relative],"Pinned location source mismatch")
    return data

def proxy_candidate(raw):
    anchor=rb"location = /api/commerce/v1 \{\n.*?\n    \}"
    found=re.findall(anchor,raw,re.S)
    need(len(found)==1 and b"proxy_pass http://127.0.0.1:18791;" in found[0] and b"proxy_set_header Authorization $http_authorization;" in found[0] and b"limit_except POST" in found[0],"Original merchant route differs")
    block=found[0].replace(b"location = /api/commerce/v1 {",b"location = /api/commerce/v1/location {",1).replace(b"client_max_body_size 16k;",b"client_max_body_size 2k;",1)
    if ROUTE.encode() in raw:
        need(raw.count(ROUTE.encode())==1 and raw.count(block)==1,"Unexpected existing location route")
    else:
        raw=raw.replace(found[0],found[0]+b"\n    "+block,1)
    page=re.findall(rb"location = /business-growth\.html \{[^\n]*\}",raw)
    need(len(page)==1,"Unexpected growth page route")
    header=b'add_header Permissions-Policy "geolocation=(self), camera=(), microphone=()" always;'
    if b"Permissions-Policy" in page[0]:
        need(page[0].count(header)==1,"Growth page location permission differs")
    else:
        raw=raw.replace(page[0],page[0][:-1]+header+b" }",1)
    return raw

def schema(sql):
    manifest=m.psql("SELECT (to_regclass('teyza_registration.approved_location_followups') IS NOT NULL)::int, (to_regprocedure('teyza_registration."+OWNER+"') IS NOT NULL)::int,(to_regprocedure('teyza_registration."+REVIEW+"') IS NOT NULL)::int")
    if manifest=="0|0|0":
        m.command(m.PSQL+["-w","-f","-"],data=sql,timeout=60)
    else:need(manifest=="1|1|1","Partial location schema; inspect before retry")
    bodies=re.findall(rb"CREATE FUNCTION teyza_registration\.(approved_location_[a-z_]+)\(.*?AS \$fn\$(.*?)\$fn\$;",sql,re.S)
    need(len(bodies)==2,"Location migration manifest differs")
    expected=sorted(name.decode()+"|"+hashlib.sha256(body).hexdigest() for name,body in bodies)
    actual=m.psql("SELECT p.proname,encode(sha256(convert_to(p.prosrc,'UTF8')),'hex') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='teyza_registration' AND p.proname IN ('approved_location_owner','approved_location_review') ORDER BY p.proname").splitlines()
    need(actual==expected,"Existing location functions differ")
    need(m.psql("SELECT has_function_privilege('teyza_commerce_api','teyza_registration."+OWNER+"','EXECUTE'),has_function_privilege('teyza_commerce_api','teyza_registration."+REVIEW+"','EXECUTE'),has_table_privilege('teyza_commerce_api','teyza_registration.approved_location_followups','SELECT,INSERT,UPDATE,DELETE')")=="t|f|f","Location role isolation differs")
    print("ADDITIVE LOCATION SCHEMA: VERIFIED",flush=True)

def verify_live():
    status,body=m.http_probe(m.ROUTE+"/payment/health",True)
    pay=json.loads(body)
    need(status==200 and pay.get("ok") is True and pay.get("provider")=="paystack" and pay.get("checkoutReady") is True and pay.get("testReady") is False and pay.get("customerCardPaymentsReady") is False,"Existing live payment health differs")
    need(m.output(["systemctl","is-active",live.UNIT])=="active","Existing payment unit inactive")
    return m.output(["systemctl","show",live.UNIT,"-p","MainPID","--value"])

def verify_merchant(public):
    status,body=m.http_probe(m.ROUTE+"/health",public)
    x=json.loads(body)
    need(status==200 and x.get("ok") is True and x.get("merchantEnabled") is True,"Merchant health differs")
    for route,field in ((m.ROUTE+"/catalogue","entries"),(m.ROUTE+"/ads","ads")):
        status,body=m.http_probe(route+"?latitude=-29.85&longitude=31.02&radius=3000",public)
        x=json.loads(body)
        need(status==200 and isinstance(x.get(field),list),"Existing merchant feed unavailable")
    need(m.http_probe(m.ROUTE,public,"POST","{}")[0]==401,"Merchant authentication differs")
    if public:
        need(m.http_probe(ROUTE,True,"POST","{}")[0]==401,"Location authentication not enforced")
        need(m.http_probe(ROUTE,True,"POST","{}","https://example.invalid")[0]==403,"Location origin not enforced")

def install():
    release,files=m.verify_existing_release();m.installed_schema(files)
    payment_pid=verify_live()
    verify_merchant(False)
    baseline=m.public_baseline()
    pid=m.output(["systemctl","show","teyza-public-payment.service","-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Existing trusted Node runtime unavailable")
    node=m.root_path(Path("/proc")/pid/"exe");modules=m.shared_modules(node)
    base=Path("/etc/systemd/system")/UNIT
    need(live.trusted(base)==m.units(files,node,modules)[UNIT],"Unexpected merchant unit")
    auth=live.trusted(m.GROWTH/"growth-auth","433db9cadb4b6e08294152a7e1ccd1d95be93cd8")
    keys=re.findall(rb"apiKey:'(AIza[A-Za-z0-9_-]{30,80})'",auth)
    need(len(keys)==1,"Existing authentication configuration differs")
    key=keys[0].decode()
    original=("[Service]\nEnvironment=TEYZA_COMMERCE_ACCEPTED=true\nEnvironment=TEYZA_FIREBASE_WEB_API_KEY="+key+"\n").encode()
    newconf=original+("ExecStart=\nExecStart="+str(node)+" "+str(ENTRY)+"\n").encode()
    need(not m.DROPIN.is_symlink() and m.root_path(m.DROPIN)==m.DROPIN and set(p.name for p in m.DROPIN.iterdir())=={CONF.name},"Unexpected merchant overrides")
    current=live.trusted(CONF)
    need(current in (original,newconf) and m.output(["systemctl","show",UNIT,"-p","DropInPaths","--value"])==str(CONF)
         and m.output(["systemctl","show",UNIT,"-p","NeedDaemonReload","--value"])=="no","Merchant configuration differs")
    m.verify_no_credentials(UNIT)
    site=m.root_path(m.SITE);raw=site.read_bytes();candidate=proxy_candidate(raw)
    dump=m.command(["nginx","-T"]).stdout
    need(hashlib.sha256(dump).hexdigest()==baseline and dump.count(raw)==1 and dump.count(ROUTE.encode())==raw.count(ROUTE.encode()),"Unexpected existing Nginx configuration")
    expected_hash=hashlib.sha256(dump.replace(raw,candidate,1)).hexdigest()
    assets={}
    for name,relative,oldpin in (("growth-page","web/app-first/public/business-growth.html","b0c975b81568d7c723a0f4e398be745cee47d6a4"),
      ("growth-js","web/app-first/public/js/business-growth.mjs","00d6222765cfae03cc0b591a56a5d11a55db1025")):
        p=m.GROWTH/name
        before=live.trusted(p)
        need(m.blob(before) in (oldpin,PINS[relative]),"Unexpected existing website asset")
        assets[name]=(p,before,fetch(relative))
    entry=fetch("services/teyza-vps-registration/commerce/approved-location-entry.cjs")
    sql=fetch("services/teyza-vps-registration/commerce/007_approved_location_completion.sql")
    schema(sql)
    if not os.path.lexists(DIR):m.make_runtime_dir(DIR)
    need(not DIR.is_symlink() and m.root_path(DIR)==DIR and stat.S_IMODE(DIR.stat().st_mode)==0o755 and set(p.name for p in DIR.iterdir()).issubset({ENTRY.name}),"Unexpected location runtime directory")
    if not os.path.lexists(ENTRY):m.write_private(ENTRY,entry,0o644)
    live.trusted(ENTRY,PINS["services/teyza-vps-registration/commerce/approved-location-entry.cjs"],0o644)
    m.command([node,"--check",ENTRY])
    backup=Path(tempfile.mkdtemp(prefix="teyza-location-backup-",dir="/root"))
    m.write_private(backup/"merchant.conf",current)
    m.write_private(backup/"nginx.conf",raw)
    for name,(_,before,_) in assets.items():m.write_private(backup/name,before)
    changed_unit=False;changed_site=False;changed_assets=[]
    try:
        need(m.public_baseline()==baseline and CONF.read_bytes()==current and verify_live()==payment_pid,"Concurrent production change")
        if current!=newconf:
            m.atomic_public(CONF,newconf,0o644);changed_unit=True
            m.command(["systemd-analyze","verify",base],timeout=60)
            m.command(["systemctl","daemon-reload"])
            m.command(["systemctl","restart",UNIT],timeout=60)
        for i in range(15):
            try:verify_merchant(False);break
            except (RuntimeError,ValueError,OSError):
                if i==14:raise
                time.sleep(2)
        if candidate!=raw:
            m.atomic_public(site,candidate,stat.S_IMODE(site.stat().st_mode));changed_site=True
            m.command(["nginx","-t"])
            need(hashlib.sha256(m.command(["nginx","-T"]).stdout).hexdigest()==expected_hash,"Unexpected Nginx change")
            m.command(["systemctl","reload","nginx"],timeout=60)
            time.sleep(2)
        verify_merchant(True)
        for name,(p,before,new) in assets.items():
            need(p.read_bytes()==before,"Concurrent website change")
            if before!=new:
                m.atomic_public(p,new,0o644);changed_assets.append(name)
            route="/business-growth.html" if name=="growth-page" else "/js/business-growth.mjs"
            status,body=m.http_probe(route)
            need(status==200 and body==new,"Updated location website asset not served")
        headers=m.output(["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1","-sS","--max-time","10","-D","-","-o","/dev/null","https://teyza.co.za/business-growth.html"]).lower()
        need(headers.count("permissions-policy:")==1 and "permissions-policy: geolocation=(self), camera=(), microphone=()" in headers,"GPS browser permission policy differs")
        need(m.public_baseline()==expected_hash and verify_live()==payment_pid,"Existing payment runtime or routing changed")
    except BaseException:
        for name in reversed(changed_assets):
            p,before,new=assets[name]
            if p.read_bytes()==new:m.atomic_public(p,before,0o644)
        if changed_site:
            need(site.read_bytes()==candidate,"Concurrent proxy change; review private backup")
            m.atomic_public(site,raw,stat.S_IMODE(site.stat().st_mode))
            m.command(["nginx","-t"]);m.command(["systemctl","reload","nginx"],timeout=60)
        if changed_unit:
            m.atomic_public(CONF,current,0o644)
            m.command(["systemctl","daemon-reload"]);m.command(["systemctl","restart",UNIT],timeout=60)
        print("LOCATION WEB DEPLOYMENT STOPPED; PRIOR ROUTING AND MERCHANT RESTORED; ADDITIVE SCHEMA RETAINED",flush=True)
        raise
    print("APPROVED BUSINESS GPS FOLLOW-UP: LIVE",flush=True)
    print("ORIGINAL PAYSTACK SERVICE: UNCHANGED",flush=True)
    print("NO CUSTOMER CHARGES OR HISTORICAL MEMBERSHIP CHANGES",flush=True)

def links():
    # Only the root operator sees the approved business account URL.
    print(m.psql("""SELECT a.record#>>'{business,name}' AS business,
 'https://teyza.co.za/business-growth.html?service=advertise&business='||a.registration_id AS owner_link
 FROM teyza_registration.applications a
 WHERE teyza_registration.commerce_listing_active(a.registration_id)
 AND a.record#>>'{location,mapPublicationPending}'='true'
 AND a.record#>>'{location,source}'='address_only'
 AND a.record#>>'{business,locationPublicationConsent}'='true'
 ORDER BY a.registration_id"""))

def list_pending():
    # Private operator review; do not paste this output in a public channel.
    print(m.psql("""SELECT coalesce(jsonb_agg(jsonb_build_object('requestId',r.request_id,
 'business',a.record#>>'{business,name}','address',a.record#>>'{location,address}',
 'area',a.record#>>'{location,area}','city',a.record#>>'{location,city}',
 'province',a.record#>>'{location,province}','latitude',r.latitude,'longitude',r.longitude,
 'accuracyM',r.accuracy_m,'submittedAt',r.submitted_at) ORDER BY r.submitted_at),'[]'::jsonb)::text
 FROM teyza_registration.approved_location_followups r JOIN teyza_registration.applications a USING(registration_id)
 WHERE r.state='pending_review'"""))

def literal(value):
    # No user text is interpreted as SQL, including notes containing quotes.
    need(isinstance(value,str) and len(value)<=500,"Invalid review input")
    return "convert_from(decode('"+value.encode("utf8").hex()+"','hex'),'UTF8')"

def review(request,decision):
    need(isinstance(request,str) and re.fullmatch(UUID,request),"Exact location request ID required")
    print("Review the owner-captured GPS against the saved premises and local directory. Hold any unresolved existing business claim.")
    email=input("Independent Admin login email: ").strip()
    note=input("Review evidence / reason: ").strip()
    confirm=input("Type VERIFIED to record your independent decision: ").strip()
    need(confirm=="VERIFIED" and 12<=len(note)<=500 and 3<=len(email)<=254,"Review confirmation missing")
    sql="SELECT teyza_registration.approved_location_review('"+request+"'::uuid,"+literal(email)+","+literal(decision)+","+literal(note)+",true)::text"
    need(m.psql(sql)=="true","Location review rejected; verify independent Admin, current request and duplicate checks")
    print("LOCATION REVIEW RECORDED; ORIGINAL APPROVAL AND BILLING UNCHANGED",flush=True)
    if decision=="approve":
        print("Run refresh-admission to enable the now-eligible advertising checkout.",flush=True)

def refresh_admission():
    pid=verify_live()
    before=live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))
    # An explicit operator refresh is required. Do not silently undo the
    # existing emergency purchase pause.
    need(before["sell"] or before["advertise"],"New purchases are paused; do not reopen automatically")
    live.verify_history()
    after=live.policy(json.loads(m.psql(live.POLICY_SQL)))
    need(verify_live()==pid and live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))==before,"Concurrent checkout policy change")
    m.atomic_public(live.ADMISSION,(json.dumps(after,sort_keys=True)+"\n").encode(),0o644)
    try:
        live.verify_health(True,after)
        need(verify_live()==pid,"Live receiver unexpectedly changed")
    except BaseException:
        # Fail closed for new purchases, but do not interrupt payment
        # verification, recurring webhooks or subscription management.
        m.atomic_public(live.ADMISSION,b'{"schema":1,"sell":[],"advertise":[]}\n',0o644)
        raise
    print("SELLING CHECKOUT ELIGIBLE:",len(after["sell"]),flush=True)
    print("ADVERTISING CHECKOUT ELIGIBLE:",len(after["advertise"]),flush=True)
    print("NO CHARGES INITIATED; EXISTING LIVE RECEIVER UNCHANGED",flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("operation",choices=["install","owner-links","list-pending","approve","needs-correction","refresh-admission"])
    parser.add_argument("--request");args=parser.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if args.operation=="install":install();links()
        elif args.operation=="owner-links":links()
        elif args.operation=="list-pending":list_pending()
        elif args.operation=="refresh-admission":refresh_admission()
        else:review(args.request,"approve" if args.operation=="approve" else "needs_correction")
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
