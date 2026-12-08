#!/usr/bin/env python3
"""Enable future new-account admission, audit readiness, never initiate charges."""
import argparse
import datetime
import fcntl
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import stat
import subprocess

MANAGER=Path("/opt/teyza-growth-admin")
PINS={
 "install-growth-admin.py":"2f199abcd8650f4812a1616666f819b18224548e",
 "install-combined-commerce-locked.py":"b44b87c50eb497d0b2c35cb9d9961654d6c88c83",
 "stage-commerce-paystack.py":"2ee17a8fa7caf1235ec35c1791423034d82dda40",
 "activate-commerce-paystack.py":"6c9578e62434e140bdf0f7810ab4d9d04128b6e0",
 "install-approved-location-followup.py":"7065552412f5043af954e31207e2facf0aa87a60",
 "install-advertising-duration-ui.py":"52ea84193504d198707d088c39d522f106c09c09",
}
SQL_PIN="88c8b24ceff7ae0fa3837e1d9064f8327ec102b8"
SQL_COMMIT="05dcd9eddaabb886d2b4297bec8c2b782a38f25f"
SQL_REL="services/teyza-vps-registration/commerce/clear-new-commercial-accounts.sql"
SQL_FILE=MANAGER/"clear-new-commercial-accounts.sql"
CUTOFF=MANAGER/"commercial-launch-cutoff.json"
ENTRY=MANAGER/"prepare-commercial-launch.py"
WEEKLY="PLN_b5od8uoz1vf4u4m"
def need(ok,message):
    if not ok:raise RuntimeError(message)

def blob(raw):
    import hashlib
    return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()

def local(path,pin=None,mode=None):
    need(path.is_file() and not path.is_symlink() and path.resolve()==path,"Untrusted file "+path.name)
    for parent in (path,*path.parents):
        st=parent.stat()
        need(st.st_uid==0 and not st.st_mode&0o022,"Untrusted path ownership or permissions")
    if mode is not None:need(stat.S_IMODE(path.stat().st_mode)==mode,"Unexpected file mode "+path.name)
    raw=path.read_bytes()
    if pin is not None:need(blob(raw)==pin,"Unexpected file blob "+path.name)
    return raw

def load_growth():
    for name,pin in PINS.items():local(MANAGER/name,pin,0o600)
    spec=importlib.util.spec_from_file_location("growth",MANAGER/"install-growth-admin.py")
    growth=importlib.util.module_from_spec(spec);spec.loader.exec_module(growth)
    return growth

def cutoff_date(raw):
    v=json.loads(raw)
    need(isinstance(v,dict) and set(v)=={"schema","approvedAfter"} and v["schema"]==1 and
      isinstance(v["approvedAfter"],str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z",v["approvedAfter"]),"Invalid commercial cohort cutoff")
    stamp=datetime.datetime.strptime(v["approvedAfter"],"%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=datetime.timezone.utc)
    need(stamp<=datetime.datetime.now(datetime.timezone.utc)+datetime.timedelta(seconds=30),"Commercial cutoff is in the future")
    return v["approvedAfter"]

def setup(g):
    m=g.m;live=g.live
    pay=g.duration.verified_live()
    base=g.timer_files()
    unit=Path("/etc/systemd/system")/g.SERVICE
    timer=Path("/etc/systemd/system")/g.TIMER
    original=base[unit]
    old=("ExecStart=/usr/bin/python3 -I "+str(MANAGER/"install-growth-admin.py")+" refresh\n").encode()
    new=("ExecStart=/usr/bin/python3 -I "+str(ENTRY)+" refresh\n").encode()
    need(original.count(old)==1,"Unexpected existing timer template")
    candidate=original.replace(old,new,1)
    actual=local(unit,mode=0o644)
    need(actual in (original,candidate) and local(timer,mode=0o644)==base[timer],"Unexpected eligibility unit")
    need(m.output(["systemctl","is-active",g.TIMER])=="active","Existing advertising timer inactive")
    need(m.output(["systemctl","show",g.SERVICE,"-p","DropInPaths","--value"])=="","Unexpected eligibility overrides")
    need(m.psql("SELECT teyza_registration.combined_history_ready()::text")=="true","Accepted historical inventory must be current")
    sql=m.command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45",
      "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+SQL_COMMIT+"/"+SQL_REL],timeout=50).stdout
    need(blob(sql)==SQL_PIN,"Commercial SQL source differs")
    if not os.path.lexists(SQL_FILE):m.write_private(SQL_FILE,sql)
    else:local(SQL_FILE,SQL_PIN,0o600)
    self_bytes=local(Path(__file__).resolve())
    if not os.path.lexists(ENTRY):m.write_private(ENTRY,self_bytes)
    else:need(local(ENTRY,mode=0o600)==self_bytes,"Existing commercial manager differs")
    if not os.path.lexists(CUTOFF):
        stamp=m.psql("""SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')""")
        raw=(json.dumps({"schema":1,"approvedAfter":stamp},sort_keys=True)+"\n").encode()
        cutoff_date(raw);m.write_private(CUTOFF,raw)
    cutoff=cutoff_date(local(CUTOFF,mode=0o600))
    print("NEW BUSINESS COHORT BEGINS:",cutoff,flush=True)
    if actual!=candidate:
        need(unit.read_bytes()==actual,"Concurrent unit change")
        try:
            m.atomic_public(unit,candidate,0o644)
            m.command(["systemd-analyze","verify",unit,timer],timeout=60)
            m.command(["systemctl","daemon-reload"])
            need(m.output(["systemctl","show",g.SERVICE,"-p","NeedDaemonReload","--value"])=="no","Eligibility unit reload incomplete")
            need(str(ENTRY) in m.output(["systemctl","show",g.SERVICE,"-p","ExecStart","--value"]),"New eligibility command not loaded")
        except BaseException:
            need(unit.read_bytes()==candidate,"Concurrent unit change; operator review required")
            m.atomic_public(unit,actual,0o644);m.command(["systemctl","daemon-reload"])
            raise
    need(m.output(["systemctl","is-active",g.TIMER])=="active" and g.duration.verified_live()==pay,"Existing payment or eligibility service changed")
    print("FUTURE NEW BUSINESS COMMERCIAL ADMISSION: ENABLED",flush=True)
    print("EXISTING HELD HISTORICAL ACCOUNTS: NOT RECLASSIFIED",flush=True)
    print("NO SUBSCRIPTIONS CREATED; NO CUSTOMER CHARGES",flush=True)

def refresh(g):
    m=g.m;live=g.live
    before=live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))
    if not before["sell"] and not before["advertise"]:
        print("PURCHASES PAUSED; NO AUTOMATIC REOPEN",flush=True);return
    if m.psql("SELECT teyza_registration.combined_history_ready()::text")!="true":
        print("HISTORICAL INVENTORY STALE; NO NEW CLEARANCES",flush=True);return
    cutoff=cutoff_date(local(CUTOFF,mode=0o600));sql=local(SQL_FILE,SQL_PIN,0o600)
    result=m.command(m.PSQL+["-qAt","-1","-v","launch_cutoff="+cutoff,"-f","-"],data=sql,timeout=45).stdout.decode().strip()
    lines=[s for s in result.splitlines() if s.strip()]
    report=json.loads(lines[-1])
    need(report.get("historicalSubscriptionsModified")==0 and report.get("chargesInitiated")==0,"Unexpected new account reconciliation report")
    after=live.policy(json.loads(m.psql(live.POLICY_SQL)))
    need(live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))==before,"Concurrent admission change")
    if after!=before:m.atomic_public(live.ADMISSION,(json.dumps(after,sort_keys=True)+"\n").encode(),0o644)
    print(json.dumps(report,sort_keys=True),flush=True)
    print("SELLING CHECKOUT ELIGIBLE:",len(after["sell"]),"; ADVERTISING CHECKOUT ELIGIBLE:",len(after["advertise"]),flush=True)

def provider_get(secret,route):
    # Read-only API allowlist. Never create plans, transactions, subscriptions,
    # subaccounts or transfers from commercial readiness diagnostics.
    need(route=="/plan/"+WEEKLY or re.fullmatch(r"/subaccount\?perPage=100&page=[1-9][0-9]?",route),"Unexpected read-only provider route")
    conn=http.client.HTTPSConnection("api.paystack.co",timeout=20)
    try:
        conn.request("GET",route,headers={"Authorization":"Bearer "+secret,"Accept":"application/json"})
        res=conn.getresponse();raw=res.read(4000001)
        need(res.status==200 and len(raw)<=4000000,"Read-only provider inventory HTTP "+str(res.status))
        data=json.loads(raw)
        need(isinstance(data,dict) and data.get("status") is True,"Provider inventory not accepted")
        return data
    finally:conn.close()

def subaccounts(secret,get=provider_get):
    total=None;pages=None;codes=set();active_zar=0
    for page in range(1,100):
        value=get(secret,"/subaccount?perPage=100&page="+str(page))
        data=value.get("data");meta=value.get("meta")
        need(isinstance(data,list) and len(data)<=100 and isinstance(meta,dict),"Incomplete subaccount page")
        count=meta.get("total");num=meta.get("pageCount")
        need(type(count) is int and count>=0 and type(num) is int and 0<=num<100 and meta.get("page")==page,"Invalid subaccount pagination")
        if page==1:total=count;pages=max(1,num)
        need(total==count and pages==max(1,num),"Subaccount inventory changed during read")
        for item in data:
            need(isinstance(item,dict) and isinstance(item.get("subaccount_code"),str) and re.fullmatch(r"ACCT_[A-Za-z0-9]+",item["subaccount_code"]) and item["subaccount_code"] not in codes,"Duplicate or invalid provider subaccount")
            codes.add(item["subaccount_code"])
            if item.get("currency")=="ZAR" and item.get("active") in (True,1):active_zar+=1
        if page==pages:break
    need(len(codes)==total,"Incomplete subaccount inventory")
    return {"providerSubaccounts":total,"activeZarSubaccounts":active_zar,"verifiedTeyzaSellerBindings":0}

AUDIT_SQL="""SELECT jsonb_build_object(
 'approvedBusinesses',(SELECT count(*) FROM teyza_registration.applications WHERE status='approved'),
 'activeListings',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_listing_active(a.registration_id)),
 'locationsPending',(SELECT count(*) FROM teyza_registration.applications WHERE status='approved' AND record#>>'{location,mapPublicationPending}'='true'),
 'gpsReviewsPending',(SELECT count(*) FROM teyza_registration.approved_location_followups WHERE state='pending_review'),
 'sellingPaid',(SELECT count(*) FROM teyza_registration.commerce_growth_payments WHERE environment='live' AND service='sell' AND state='paid'),
 'sellingScheduled',(SELECT count(*) FROM teyza_registration.commerce_selling_subscriptions s WHERE environment='live' AND state='scheduled' AND paid_until>statement_timestamp()),
 'sellingNeedsReview',(SELECT count(*) FROM teyza_registration.commerce_selling_subscriptions WHERE environment='live' AND state IN ('creating','setup_required','action_required','refund_review')),
 'advertisingPaid',(SELECT count(*) FROM teyza_registration.commerce_growth_payments WHERE environment='live' AND service='advertise' AND state='paid'),
 'advertisingPendingPublication',(SELECT count(*) FROM teyza_registration.commerce_advertising_campaigns WHERE publication_state='paid_pending_publication'),
 'publishedAds',(SELECT count(*) FROM teyza_registration.commerce_advertising_campaigns WHERE publication_state='published' AND starts_at<=statement_timestamp() AND ends_at>statement_timestamp()),
 'publishedProducts',(SELECT count(*) FROM teyza_registration.commerce_products p WHERE p.published AND p.stock>0 AND teyza_registration.commerce_selling_active(p.registration_id)),
 'completedCashOrders',(SELECT count(*) FROM teyza_registration.commerce_orders WHERE status='completed'),
 'growthRefundReviews',(SELECT count(*) FROM teyza_registration.commerce_growth_payments WHERE environment='live' AND state='refund_review'),
 'historyCurrent',teyza_registration.combined_history_ready()
 )::text"""

def status(g):
    m=g.m;live=g.live
    g.duration.verified_live()
    state=live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))
    report=json.loads(m.psql(AUDIT_SQL))
    report.update(sellingCheckoutEligible=len(state["sell"]),advertisingCheckoutEligible=len(state["advertise"]))
    print("DATABASE LAUNCH ACCEPTANCE:",json.dumps(report,sort_keys=True),flush=True)
    secret=live.trusted(g.duration.stage.SECRET,mode=0o600).decode().strip()
    need(re.fullmatch(r"sk_live_[A-Za-z0-9]{20,128}",secret),"Live provider key unavailable")
    receipt=json.loads(live.trusted(g.duration.PLAN_RECEIPT,mode=0o600))
    need(receipt.get("planCode")==WEEKLY and receipt.get("automaticDebitsEnabled") is False,"Unexpected weekly plan receipt")
    plan=provider_get(secret,"/plan/"+WEEKLY)["data"]
    need(g.duration.check_weekly(plan)==WEEKLY,"Existing weekly advertising plan differs")
    print("WEEKLY ADVERTISING PLAN VERIFIED; AUTOMATIC WEEKLY DEBITS LOCKED",flush=True)
    print("MERCHANT SETTLEMENT INVENTORY:",json.dumps(subaccounts(secret),sort_keys=True),flush=True)
    print("SUBACCOUNT EXISTENCE IS NOT SELLER OWNERSHIP VERIFICATION; CUSTOMER CARD SETTLEMENT LOCKED",flush=True)
    print("NO FINANCIAL OPERATIONS PERFORMED",flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("operation",choices=["install","refresh","status"]);args=parser.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    g=load_growth()
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if args.operation=="install":setup(g);refresh(g);status(g)
        elif args.operation=="refresh":refresh(g)
        else:status(g)
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,IndexError,subprocess.TimeoutExpired,http.client.HTTPException) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
