#!/usr/bin/env python3
"""Publish the advertising duration controls, retain all existing payment services.
Optional separate weekly PLAN provisioning does not create a subscription,
start a checkout, or enable recurring advertising charges.
"""
import argparse
import fcntl
import hashlib
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import tempfile
import time

spec=importlib.util.spec_from_file_location("location",Path(__file__).resolve().parent/"install-approved-location-followup.py")
location=importlib.util.module_from_spec(spec);spec.loader.exec_module(location)
live=location.live;stage=live.stage;m=live.m;need=m.need
COMMIT="5eab8ce2121375ea8942ef05249634089c01f7ef"
ASSETS={
 "growth-page":("business-growth.html","0206840abdffeb1d5fe2da6e890c240e33677b9c","a46ac48cfc80257c031b431830a67eea664a8c2d"),
 "growth-js":("js/business-growth.mjs","ad401408253401c4fcdbbabd40801f14470a7286","ff8a741e4d59554539346046c002541a4227e287"),
 "growth-css":("assets/business-growth.css","8cb312c46493f6f9595e1cef1c3d2cc45f5fb65a","6beaff2e8f8702cce271cc01fbe9a86e374511ae"),
}
PLAN_NAME="Teyza Advertising - R29 Weekly"
PLAN_DIR=Path("/etc/teyza-advertising")
PLAN_RECEIPT=PLAN_DIR/"weekly-plan.json"
ATTEMPT=PLAN_DIR/"create-attempted"
def pin_asset(relative,pin):
    raw=m.command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000",
      "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+COMMIT+"/web/app-first/public/"+relative],timeout=50).stdout
    need(m.blob(raw)==pin,"Advertising website source pin differs")
    return raw

def checked_probe(path,expected,public=True,method="GET",body=None,origin=None):
    # The production commerce locations share the same Nginx IP-rate zone.
    # These serial installer requests must not exhaust the burst allowance.
    # Never treat a 429 (or any other unexpected status) as a passed check.
    for attempt,delay in enumerate((2,4,8,16,24)):
        if public:time.sleep(delay)
        status,raw=m.http_probe(path,public,method,body,origin)
        if public and status==429 and attempt<4:
            print("RATE LIMITED HTTP 429; RETRYING "+path.split("?")[0],flush=True)
            continue
        need(status==expected,("PUBLIC" if public else "LOOPBACK")+" "+method+" "+path.split("?")[0]+
             (" (foreign origin)" if origin else "")+": expected HTTP "+str(expected)+", received HTTP "+str(status))
        return raw

def verified_live():
    pay=json.loads(checked_probe(m.ROUTE+"/payment/health",200))
    need(pay.get("ok") is True and pay.get("provider")=="paystack" and pay.get("checkoutReady") is True and
         pay.get("testReady") is False and pay.get("customerCardPaymentsReady") is False,"Existing live payment health differs")
    need(m.output(["systemctl","is-active",live.UNIT])=="active","Existing payment unit inactive")
    return m.output(["systemctl","show",live.UNIT,"-p","MainPID","--value"])

def verify_merchant():
    # Prove both the local application's rejection and the public proxy's
    # forwarding of Origin; a generic gateway rejection is not sufficient.
    route=location.ROUTE
    for public in (False,True):
        denied=json.loads(checked_probe(route,401,public,"POST","{}"))
        forbidden=json.loads(checked_probe(route,403,public,"POST","{}","https://example.invalid"))
        for x in (denied,forbidden):
            need(x=={"ok":False,"error":"Business location verification unavailable."},
                 "Location receiver response differs from deployed application")
        print(("PUBLIC" if public else "LOOPBACK")+" LOCATION AUTHENTICATION AND ORIGIN: VERIFIED",flush=True)
    health=json.loads(checked_probe(m.ROUTE+"/health",200))
    need(health.get("ok") is True and health.get("merchantEnabled") is True,"Merchant health differs")
    for route,field in ((m.ROUTE+"/catalogue","entries"),(m.ROUTE+"/ads","ads")):
        result=json.loads(checked_probe(route+"?latitude=-29.85&longitude=31.02&radius=3000",200))
        need(isinstance(result.get(field),list),"Existing merchant feed unavailable")
    checked_probe(m.ROUTE,401,True,"POST","{}")

def install():
    pid=verified_live()
    merchant=m.output(["systemctl","show",m.UNITS[0],"-p","MainPID","--value"])
    need(merchant.isdigit() and int(merchant)>1,"Existing merchant service not active")
    verify_merchant()
    baseline=m.public_baseline()
    assets={}
    for key,(relative,old,new) in ASSETS.items():
        p=m.GROWTH/key;before=live.trusted(p)
        need(m.blob(before) in (old,new),"Unexpected existing growth asset: "+key)
        assets[key]=(p,before,pin_asset(relative,new))
    backup=Path(tempfile.mkdtemp(prefix="teyza-ad-duration-backup-",dir="/root"))
    for key,(_,before,_) in assets.items():m.write_private(backup/key,before)
    changed=[]
    try:
        need(verified_live()==pid and m.public_baseline()==baseline,"Concurrent production change")
        for key,(p,before,after) in assets.items():
            need(p.read_bytes()==before,"Concurrent growth website change")
            if before!=after:
                m.atomic_public(p,after,0o644);changed.append(key)
        for key,(_,_,after) in assets.items():
            body=checked_probe("/"+ASSETS[key][0],200)
            need(body==after,"Updated growth asset is not served: "+key)
        verify_merchant()
        need(verified_live()==pid and m.public_baseline()==baseline and
            m.output(["systemctl","show",m.UNITS[0],"-p","MainPID","--value"])==merchant,"Existing live service changed")
    except BaseException:
        for key in reversed(changed):
            p,before,after=assets[key]
            need(p.read_bytes()==after,"Concurrent website change; inspect private backup")
            m.atomic_public(p,before,0o644)
        print("ADVERTISING WEBSITE ROLLED BACK; PRIVATE BACKUP:",backup,flush=True)
        raise
    print("ADVERTISING DURATION SLIDER: LIVE (7 TO 364 DAYS)",flush=True)
    print("FIXED DURATION PAYSTACK CHECKOUT: EXISTING ELIGIBILITY RETAINED",flush=True)
    print("ONGOING CAMPAIGN PREFERENCE: AVAILABLE; AUTOMATIC DEBITS NOT ENABLED",flush=True)
    print("NO PAYMENT OR MERCHANT SERVICE RESTART; NO CHARGES INITIATED",flush=True)

def api(secret,method,route,payload=None):
    allowed=method=="GET" and (re.fullmatch(r"/plan/PLN_[A-Za-z0-9]{1,128}",route) or re.fullmatch(r"/plan\?perPage=100&page=[1-9][0-9]?",route))
    need(allowed or (method=="POST" and route=="/plan" and payload=={
       "name":PLAN_NAME,"amount":2900,"currency":"ZAR","interval":"weekly",
       "description":"Teyza ongoing local advertising; separate from listing and selling."}),"Unexpected provider operation")
    conn=http.client.HTTPSConnection("api.paystack.co",timeout=30)
    try:
        headers={"Authorization":"Bearer "+secret,"Accept":"application/json"}
        body=None
        if payload is not None:
            headers["Content-Type"]="application/json";body=json.dumps(payload).encode()
        conn.request(method,route,headers=headers,body=body)
        response=conn.getresponse();raw=response.read(4000001)
        need(response.status in (200,201) and len(raw)<=4000000,"Paystack plan API request failed (HTTP "+str(response.status)+")")
        result=json.loads(raw)
        need(isinstance(result,dict) and result.get("status") is True,"Paystack plan API response not accepted")
        return result
    finally:conn.close()

def inventory(secret):
    rows=[];total=None;pages=None
    for page in range(1,100):
        x=api(secret,"GET","/plan?perPage=100&page="+str(page));data=x.get("data");meta=x.get("meta")
        need(isinstance(data,list) and isinstance(meta,dict) and len(data)<=100,"Incomplete plan inventory")
        count=meta.get("total");num=meta.get("pageCount")
        need(type(count) is int and count>=0 and type(num) is int and 0<=num<100 and meta.get("page")==page,"Unexpected Paystack plan pagination")
        if page==1:total=count;pages=max(1,num)
        need(count==total and max(1,num)==pages,"Concurrent plan inventory change")
        rows.extend(data)
        if page==pages:break
    need(len(rows)==total and all(isinstance(r,dict) and isinstance(r.get("name"),str) and isinstance(r.get("plan_code"),str) and re.fullmatch(r"PLN_[A-Za-z0-9]{1,128}",r["plan_code"]) for r in rows)
        and len({r["plan_code"] for r in rows})==len(rows),"Incomplete or duplicate provider plans")
    return rows

def check_weekly(p):
    need(isinstance(p,dict) and p.get("name")==PLAN_NAME and isinstance(p.get("plan_code"),str) and
         re.fullmatch(r"PLN_[A-Za-z0-9]{1,128}",p["plan_code"]) and p["plan_code"] not in (m.HISTORICAL_PLAN,m.SELLING_PLAN) and
         p.get("domain")=="live" and p.get("amount")==2900 and p.get("currency")=="ZAR" and p.get("interval")=="weekly" and
         p.get("is_archived") is False and p.get("invoice_limit") in (None,0),"Existing weekly plan does not match R29 advertising policy")
    return p["plan_code"]

def matches(rows):
    result=[p for p in rows if p["name"].strip().casefold()==PLAN_NAME.casefold()]
    need(len(result)<=1,"Duplicate weekly advertising plan names; review required")
    return result[0] if result else None

def prepare_weekly():
    secret=live.trusted(stage.SECRET,mode=0o600).decode().strip()
    need(re.fullmatch(r"sk_live_[A-Za-z0-9]{20,128}",secret) and
      Path("/run/credentials/teyza-public-payment.service/paystack-secret").read_text().strip()==secret,"Existing protected live key differs")
    for label,code in (("HISTORICAL",m.HISTORICAL_PLAN),("SELLING",m.SELLING_PLAN)):
        p=api(secret,"GET","/plan/"+code)["data"]
        need(p.get("plan_code")==code and p.get("domain")=="live" and p.get("amount")==9900 and p.get("currency")=="ZAR" and
          p.get("interval")=="monthly" and p.get("is_archived") is False,"Existing "+label+" plan differs")
    if not os.path.lexists(PLAN_DIR):PLAN_DIR.mkdir(mode=0o700)
    need(not PLAN_DIR.is_symlink() and m.root_path(PLAN_DIR)==PLAN_DIR and stat.S_IMODE(PLAN_DIR.stat().st_mode)==0o700,"Untrusted advertising plan state")
    existing=matches(inventory(secret))
    if existing is None:
        need(not os.path.lexists(ATTEMPT) and not os.path.lexists(PLAN_RECEIPT),"A prior plan creation attempt requires reconciliation; no duplicate creation")
        m.write_private(ATTEMPT,b"Plan creation attempted. Reconcile with Paystack before retrying.\n")
        created=api(secret,"POST","/plan",{"name":PLAN_NAME,"amount":2900,"currency":"ZAR","interval":"weekly",
          "description":"Teyza ongoing local advertising; separate from listing and selling."})["data"]
        created_code=created.get("plan_code")
        need(isinstance(created_code,str) and re.fullmatch(r"PLN_[A-Za-z0-9]{1,128}",created_code),"Unexpected new plan code")
        existing=matches(inventory(secret))
        need(existing is not None and existing["plan_code"]==created_code,"Plan creation awaits provider reconciliation")
    code=existing["plan_code"]
    p=api(secret,"GET","/plan/"+code)["data"]
    need(check_weekly(p)==code,"Provider weekly plan code differs")
    receipt={"planCode":code,"name":PLAN_NAME,"amountCents":2900,"currency":"ZAR","interval":"weekly","environment":"live","automaticDebitsEnabled":False}
    if os.path.lexists(PLAN_RECEIPT):need(json.loads(live.trusted(PLAN_RECEIPT,mode=0o600))==receipt,"Weekly plan receipt differs")
    else:m.write_private(PLAN_RECEIPT,(json.dumps(receipt,sort_keys=True)+"\n").encode())
    print("INDEPENDENT R29 WEEKLY ADVERTISING PLAN: VERIFIED",code,flush=True)
    print("HISTORICAL AND SELLING PLANS: UNCHANGED",flush=True)
    print("NO SUBSCRIPTIONS CREATED; AUTOMATIC ADVERTISING DEBITS REMAIN LOCKED",flush=True)

def status():
    admission=live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))
    eligible=set(admission["advertise"])
    data=json.loads(m.psql("""SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',a.registration_id,'business',a.record#>>'{business,name}',
      'listingActive',teyza_registration.commerce_listing_active(a.registration_id),
      'locationPending',coalesce(a.record#>>'{location,mapPublicationPending}'='true',false),
      'gpsSubmitted',EXISTS(SELECT 1 FROM teyza_registration.approved_location_followups l WHERE l.registration_id=a.registration_id AND l.state='pending_review'),
      'advertisingClearance',EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance c WHERE c.registration_id=a.registration_id AND c.service='advertise' AND c.environment='live' AND c.revoked_at IS NULL))
      ORDER BY a.registration_id),'[]'::jsonb)::text FROM teyza_registration.applications a WHERE a.status='approved'"""))
    for item in data:
        item["advertisingCheckoutEligible"]=item.pop("id") in eligible
        print(json.dumps(item,ensure_ascii=True),flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("operation",choices=["install","prepare-weekly-plan","status"])
    args=parser.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if args.operation=="install":install();status()
        elif args.operation=="prepare-weekly-plan":prepare_weekly()
        else:status()
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,http.client.HTTPException) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
