#!/usr/bin/env python3
"""Activate controlled live self-checkout, without initiating a payment.
No historical webhook or subscription modification. No database migrations.
"""
import argparse
import datetime
import fcntl
import hashlib
import hmac
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import shlex
import stat
import time

spec=importlib.util.spec_from_file_location("stage",Path(__file__).resolve().parent/"stage-commerce-paystack.py")
stage=importlib.util.module_from_spec(spec);spec.loader.exec_module(stage)
m=stage.m;need=m.need
RELEASE="41ce8ef11008bd44ff47aa1674893ca551644b83"
FOLDER=Path("/opt/teyza-commerce-live")
ENTRY=FOLDER/"payment-live-entry.cjs"
ADMISSION=FOLDER/"admission.json"
ENTRY_PIN="69f538bed57c74ceb61a500423169ca64345e3ae"
WEB_PIN="00d6222765cfae03cc0b591a56a5d11a55db1025"
WEB=m.GROWTH/"growth-js"
OLD_WEB_PIN="5b53bb0274413274282471e7c67a7242979b2c96"
UNIT=stage.UNIT
UUID=r"[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}"
# Use the existing approved and reconciled clearance records. Advertising
# must satisfy the same verified location rules as publication.
POLICY_SQL="""WITH approved AS (
 SELECT c.registration_id,c.service,a.record,o.verified_email,o.intake_id
 FROM teyza_registration.commerce_growth_clearance c
 JOIN teyza_registration.applications a USING(registration_id)
 JOIN teyza_registration.public_final_submissions f USING(registration_id)
 JOIN teyza_registration.owner_intake o ON o.intake_id=f.intake_id AND o.canonical_owner_id=a.owner_id
 WHERE c.environment='live' AND c.revoked_at IS NULL AND o.state='ready_to_register'
 AND o.auth_project='business-lift-3c19c'
 AND teyza_registration.commerce_listing_active(c.registration_id)
 AND EXISTS(SELECT 1 FROM teyza_registration.legacy_review_registry h
 WHERE h.singleton AND h.coverage_accepted AND h.source_freeze_accepted
 AND c.reconciliation_reference LIKE 'accepted-history-v1:'||h.source_sha256||':%')
 AND NOT EXISTS(SELECT 1 FROM teyza_registration.finance_provider_snapshot f2
 CROSS JOIN LATERAL jsonb_array_elements(f2.data->'subscriptions') p
 WHERE f2.singleton AND lower(btrim(p->>'email'))=lower(btrim(o.verified_email))
 AND NOT EXISTS(SELECT 1 FROM teyza_registration.commerce_selling_subscriptions s
 WHERE s.environment='live' AND s.registration_id=c.registration_id
 AND s.subscription_code=p->>'code'))
), eligible AS (
 SELECT registration_id,service FROM approved
 WHERE service='sell' OR (
 service='advertise' AND record#>>'{business,locationPublicationConsent}'='true'
 AND coalesce(record#>>'{location,mapPublicationPending}','false')<>'true'
 AND CASE WHEN jsonb_typeof(record#>'{location,latitude}')='number'
 AND jsonb_typeof(record#>'{location,longitude}')='number'
 THEN (record#>>'{location,latitude}')::double precision BETWEEN -35 AND -22
 AND (record#>>'{location,longitude}')::double precision BETWEEN 16 AND 34 ELSE false END
 )
) SELECT jsonb_build_object('schema',1,
 'sell',coalesce((SELECT jsonb_agg(DISTINCT registration_id ORDER BY registration_id) FROM eligible WHERE service='sell'),'[]'::jsonb),
 'advertise',coalesce((SELECT jsonb_agg(DISTINCT registration_id ORDER BY registration_id) FROM eligible WHERE service='advertise'),'[]'::jsonb))::text"""

def policy(value):
    need(isinstance(value,dict) and set(value)=={"schema","sell","advertise"} and value["schema"]==1,"Invalid checkout admission policy")
    for k in ("sell","advertise"):
        ids=value[k]
        need(isinstance(ids,list) and len(ids)<=10000 and all(isinstance(i,str) and re.fullmatch(UUID,i) for i in ids) and len(set(ids))==len(ids),"Invalid checkout eligibility identifiers")
    return value

def read_source(relative,pin):
    data=m.command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000",
        "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+RELEASE+"/"+relative],timeout=50).stdout
    need(m.blob(data)==pin,"Pinned activation source mismatch")
    return data

def trusted(path,pin=None,mode=None):
    need(not path.is_symlink() and m.root_path(path)==path and path.is_file(),"Untrusted existing activation file")
    if mode is not None:need(stat.S_IMODE(path.stat().st_mode)==mode,"Unexpected activation file mode")
    if pin is not None:need(m.blob(path.read_bytes())==pin,"Existing activation source mismatch")
    return path.read_bytes()

def verify_history():
    if m.psql("SELECT teyza_registration.combined_history_ready()::text")!="true":
        need(m.psql("SELECT coalesce((SELECT coverage_accepted AND source_freeze_accepted FROM teyza_registration.legacy_review_registry WHERE singleton),false)::text")=="true","Historical coverage not accepted")
        cmd=m.output(["systemctl","show","teyza-finance-sync.service","-p","ExecStart","--value"])
        need("/opt/teyza-registration-live-services/" in cmd and "finance-provider-sync.cjs" in cmd,"Unexpected read-only finance sync")
        m.command(["systemctl","start","teyza-finance-sync.service"],timeout=440)
    need(m.psql("SELECT teyza_registration.combined_history_ready()::text")=="true","Accepted historical inventory unavailable")
    print("HISTORICAL FINANCE INVENTORY: CURRENT; NO RECONCILIATION REIMPORT",flush=True)

def verify_provider(secret,initial=True):
    for label,code in (("HISTORICAL",m.HISTORICAL_PLAN),("SELLING",m.SELLING_PLAN)):
        p=stage.api(secret,"GET","/plan/"+code)["data"]
        need(p.get("plan_code")==code and p.get("domain")=="live" and p.get("amount")==9900 and p.get("currency")=="ZAR"
             and p.get("interval")=="monthly" and p.get("is_archived") is False,"Verified "+label+" plan changed")
        if label=="SELLING":
            need(p.get("invoice_limit") in (None,0) and type(p.get("id")) is int and p["id"]>0,"Selling plan details differ")
            selling_id=p["id"]
    if initial:
        # Exact new plan has not been used; do not open a second ledger
        # against existing subscriptions created outside this runtime.
        conn=http.client.HTTPSConnection("api.paystack.co",timeout=25)
        try:
            conn.request("GET","/subscription?plan="+str(selling_id)+"&perPage=50&page=1",
                headers={"Authorization":"Bearer "+secret,"Accept":"application/json"})
            r=conn.getresponse();raw=r.read(2000001)
            need(r.status==200 and len(raw)<=2000000,"Cannot verify independent plan inventory")
            x=json.loads(raw)
            need(x.get("status") is True and x.get("data")==[] and x.get("meta",{}).get("total")==0,"New plan already has subscriptions; review before opening")
        finally:conn.close()
    old,new=stage.split_endpoints(stage.endpoints(secret))
    receipt=stage.private_json(stage.STATE/"signed-ping-receipt.json")
    baseline=stage.private_json(stage.STATE/"historical-endpoint.json")
    need(old==baseline and new is not None and receipt.get("endpoint")==new
         and receipt.get("historicalEndpointPreserved") is True and receipt.get("signedPingOk") is True
         and receipt.get("localSignedReceiverHttp")==200 and receipt.get("publicSignedReceiverHttp")==200
         and receipt.get("checkoutReady") is False,"Saved webhook acceptance or historical endpoint differs")
    stage.verify_ping_result({"ok":receipt["signedPingOk"],"http_status":receipt.get("signedPingHttp")})
    print("INDEPENDENT PLANS AND EXISTING WEBHOOKS: VERIFIED",flush=True)
    return old,new

def verify_health(public,expected=None):
    status,body=m.http_probe(m.ROUTE+"/payment/health",public)
    x=json.loads(body)
    need(status==200 and x.get("ok") is True and x.get("provider")=="paystack" and x.get("testReady") is False
         and x.get("customerCardPaymentsReady") is False and x.get("sellingMonthlyCents")==9900
         and x.get("advertisingSevenDaysCents")==2900 and x.get("termsVersion")=="teyza-selling-r99-monthly-v1"
         and x.get("checkoutReady") is (expected is not None)
         and x.get("sellingCheckoutReady") is bool(expected and expected["sell"])
         and x.get("advertisingCheckoutReady") is bool(expected and expected["advertise"]),"Live payment health differs")
    need(m.http_probe(m.ROUTE+"/payment",public,"POST","{}")[0]==401,"Unauthenticated checkout not rejected")
    if public:need(m.http_probe(stage.HOOK,True,"POST",'{"event":"ping"}')[0]==401,"Unsigned live webhook not rejected")
    print(("PUBLIC" if public else "LOOPBACK")+" PAYMENT HEALTH AND AUTHENTICATION: VERIFIED",flush=True)

def signed_live_ping(secret):
    raw=b'{"event":"ping","data":{"domain":"live"}}'
    signature=hmac.new(secret.encode(),raw,hashlib.sha512).hexdigest()
    for conn in (http.client.HTTPConnection("127.0.0.1",18792,timeout=10),http.client.HTTPSConnection("teyza.co.za",timeout=10)):
        try:
            conn.request("POST",stage.HOOK,body=raw,headers={"Content-Type":"application/json","X-Paystack-Signature":signature})
            r=conn.getresponse()
            need(r.status==200 and json.loads(r.read(4096))=={"ok":True,"accepted":True},"Live signed receiver failed")
        finally:conn.close()

def activation():
    release,files=m.verify_existing_release()
    m.installed_schema(files)
    need(m.psql("SELECT count(*) FROM teyza_registration.commerce_growth_payments WHERE environment='live'")=="0","Live commerce payments already exist; do not replace active receiver")
    m.verify_public_commerce(True)
    proxy=m.public_baseline()
    site=m.root_path(m.SITE);raw=site.read_bytes()
    need(stage.candidate(raw)==raw,"Expected dedicated webhook route absent")
    secret=trusted(stage.SECRET,mode=0o600).decode().strip()
    need(re.fullmatch(r"sk_live_[A-Za-z0-9]{20,128}",secret)
         and Path("/run/credentials/teyza-public-payment.service/paystack-secret").read_text().strip()==secret,"Existing protected credential mismatch")
    verify_history()
    accepted=policy(json.loads(m.psql(POLICY_SQL)))
    need(accepted["sell"] or accepted["advertise"],"No eligible approved business checkout; no activation")
    old,new=verify_provider(secret)
    stage.verify_signed_receiver(secret)
    assets,key=m.assets_plan()
    # The currently published site uses the initial commerce source.
    need(m.blob(trusted(WEB))==OLD_WEB_PIN,"Unexpected current growth website JavaScript")
    new_web=read_source("web/app-first/public/js/business-growth.mjs",WEB_PIN)
    entry=read_source("services/teyza-vps-registration/commerce/payment-live-entry.cjs",ENTRY_PIN)
    pid=m.output(["systemctl","show","teyza-public-payment.service","-p","MainPID","--value"])
    need(pid.isdigit() and int(pid)>1,"Existing Node runtime unavailable")
    node=m.root_path(Path("/proc")/pid/"exe");modules=m.shared_modules(node)
    base=Path("/etc/systemd/system")/UNIT
    need(trusted(base)==m.units(files,node,modules)[UNIT],"Unexpected installed payment base unit")
    expected_probe=("[Service]\nEnvironment=TEYZA_COMMERCE_WEBHOOK_PROBE=true\nLoadCredential=paystack-secret:"+str(stage.SECRET)+"\nExecStart=\nExecStart="+str(node)+" "+str(stage.PROBE)+"\n").encode()
    need(not stage.DROP.is_symlink() and m.root_path(stage.DROP)==stage.DROP and set(p.name for p in stage.DROP.iterdir())=={stage.CONF.name}
         and trusted(stage.CONF)==expected_probe,"Unexpected existing webhook probe configuration")
    need(m.output(["systemctl","show",UNIT,"-p","DropInPaths","--value"])==str(stage.CONF)
         and m.output(["systemctl","show",UNIT,"-p","NeedDaemonReload","--value"])=="no","Unexpected effective unit configuration")
    need(set(shlex.split(m.output(["systemctl","show",UNIT,"-p","Environment","--value"])))==
      {"NODE_PATH="+str(modules),"TEYZA_COMMERCE_PAYMENT_ENABLED=false","TEYZA_COMMERCE_PAYMENT_ENVIRONMENT=test","TEYZA_COMMERCE_WEBHOOK_PROBE=true"},"Unexpected probe environment")
    trusted(stage.PROBE,stage.PROBE_BLOB,0o644)
    for name,code in (("selling-plan",m.SELLING_PLAN),("historical-plan",m.HISTORICAL_PLAN)):
        need(trusted(m.ETC/name,mode=0o600).decode().strip()==code,"Protected plan configuration changed")
    m.restricted_probes(release,node,modules)
    if not os.path.lexists(FOLDER):m.make_runtime_dir(FOLDER)
    need(not FOLDER.is_symlink() and m.root_path(FOLDER)==FOLDER and stat.S_IMODE(FOLDER.stat().st_mode)==0o755,"Unexpected live release directory")
    need(set(p.name for p in FOLDER.iterdir()).issubset({ENTRY.name}) and not os.path.lexists(ADMISSION),"Live admission or unknown release files already present")
    if not os.path.lexists(ENTRY):m.write_private(ENTRY,entry,0o644)
    trusted(ENTRY,ENTRY_PIN,0o644)
    m.command([node,"--check",ENTRY])
    old_web=WEB.read_bytes()
    conf=("[Service]\nEnvironment=TEYZA_COMMERCE_PAYMENT_ENABLED=true\nEnvironment=TEYZA_COMMERCE_PAYMENT_ENVIRONMENT=live\n"
          "Environment=TEYZA_COMMERCE_LIVE_ACCEPTED=true\nEnvironment=TEYZA_COMMERCE_WEBHOOK_FANOUT_ACCEPTED=true\n"
          "Environment=TEYZA_COMMERCE_HISTORY_ACCEPTED=true\nEnvironment=TEYZA_FIREBASE_WEB_API_KEY="+key+"\n"
          "LoadCredential=paystack-secret:"+str(stage.SECRET)+"\nLoadCredential=selling-plan:"+str(m.ETC/"selling-plan")+
          "\nLoadCredential=listing-plan:"+str(m.ETC/"historical-plan")+"\nExecStart=\nExecStart="+str(node)+" "+str(ENTRY)+"\n").encode()
    backup=stage.STATE/"pre-live-webhook-probe.conf"
    if not os.path.lexists(backup):m.write_private(backup,expected_probe)
    need(trusted(backup,mode=0o600)==expected_probe,"Existing private probe backup differs")
    webbackup=stage.STATE/"pre-live-growth-js"
    if not os.path.lexists(webbackup):m.write_private(webbackup,old_web)
    need(trusted(webbackup,mode=0o600)==old_web,"Existing private website backup differs")
    switched=False;web_changed=False;opened=False
    try:
        need(m.public_baseline()==proxy and stage.CONF.read_bytes()==expected_probe and WEB.read_bytes()==old_web,"Concurrent configuration change")
        m.atomic_public(stage.CONF,conf,0o644);switched=True
        m.command(["systemd-analyze","verify",base],timeout=60)
        m.command(["systemctl","daemon-reload"])
        m.command(["systemctl","restart",UNIT],timeout=60)
        for attempt in range(15):
            try:verify_health(False);break
            except (RuntimeError,ValueError,OSError):
                if attempt==14:raise
                time.sleep(2)
        verify_health(True)
        signed_live_ping(secret)
        stage.verify_ping_result(stage.api(secret,"POST",stage.API+"/"+new["code"]+"/ping")["data"])
        need(stage.split_endpoints(stage.endpoints(secret))==(old,new),"Provider endpoint configuration changed")
        need(m.public_baseline()==proxy,"Existing production routes changed")
        m.atomic_public(WEB,new_web,0o644);web_changed=True
        status,body=m.http_probe("/js/business-growth.mjs")
        need(status==200 and body==new_web,"Updated owner checkout website not served")
        need(m.psql("SELECT teyza_registration.combined_history_ready()::text")=="true","Historical inventory no longer current")
        need(policy(json.loads(m.psql(POLICY_SQL)))==accepted,"Business eligibility changed during activation")
        need(m.psql("SELECT count(*) FROM teyza_registration.commerce_growth_payments WHERE environment='live'")=="0","Unexpected payment before admission opened")
        # The admission file is the ONLY new-purchase switch. Webhook,
        # existing verification and cancellation do not depend on it.
        m.atomic_public(ADMISSION,(json.dumps(accepted,sort_keys=True)+"\n").encode(),0o644);opened=True
        verify_health(False,accepted);verify_health(True,accepted)
        need(m.public_baseline()==proxy,"Existing registration routes changed")
    except BaseException:
        if opened:
            # A customer may already have initiated checkout. Keep the
            # live receiver and website for verification/management.
            m.atomic_public(ADMISSION,b'{"schema":1,"sell":[],"advertise":[]}\n',0o644)
            print("NEW PURCHASES PAUSED; LIVE PAYMENT RECEIVER RETAINED FOR EXISTING PAYMENTS",flush=True)
        else:
            if web_changed:m.atomic_public(WEB,old_web,0o644)
            if switched:
                m.atomic_public(stage.CONF,expected_probe,0o644)
                m.command(["systemctl","daemon-reload"]);m.command(["systemctl","restart",UNIT],timeout=60)
            print("CHECKOUT REMAINS LOCKED; WEBHOOK PROBE RESTORED",flush=True)
        raise
    print("LIVE R99 SELLING CHECKOUT: "+str(len(accepted["sell"]))+" ELIGIBLE BUSINESS ACCOUNTS",flush=True)
    print("LIVE R29 ADVERTISING CHECKOUT: "+str(len(accepted["advertise"]))+" ELIGIBLE BUSINESS ACCOUNTS",flush=True)
    print("PAYSTACK SIGNED LIVE RECEIVER: VERIFIED",flush=True)
    print("HISTORICAL SUBSCRIPTIONS AND WEBHOOK: UNCHANGED",flush=True)
    print("CUSTOMER CARD SETTLEMENT: LOCKED; INSTALLER INITIATED NO CHARGES",flush=True)

def review_ads():
    # Root operator only; list reviewed content, not customer contact or
    # card details. Actual publication uses the existing moderator function.
    print(m.psql("""SELECT coalesce(jsonb_agg(jsonb_build_object('campaignId',c.payment_id,'business',a.record#>>'{business,name}',
 'title',c.title,'message',c.message,'amountCents',p.amount_cents,'paidAt',p.paid_at,'publicationState',c.publication_state)
 ORDER BY p.paid_at),'[]'::jsonb)::text
 FROM teyza_registration.commerce_advertising_campaigns c
 JOIN teyza_registration.commerce_growth_payments p USING(payment_id)
 JOIN teyza_registration.applications a ON a.registration_id=c.registration_id
 WHERE c.publication_state='paid_pending_publication' AND p.environment='live' AND p.state='paid' AND p.service='advertise'"""))

def publish_ad(campaign):
    need(isinstance(campaign,str) and re.fullmatch(UUID,campaign),"Exact reviewed campaign UUID required")
    result=m.psql("SET ROLE teyza_commerce_moderator; SELECT teyza_registration.commerce_publish_ad('"+campaign+"'::uuid)::text;")
    need(result.splitlines()[-1]=="true","Campaign was not eligible or already published")
    print("REVIEWED PAID CAMPAIGN PUBLISHED; SEVEN-DAY BLOCK STARTS NOW",flush=True)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("operation",choices=["activate","list-ads","publish-ad","pause-new-purchases"])
    parser.add_argument("--campaign");args=parser.parse_args()
    os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if args.operation=="activate":activation()
        elif args.operation=="list-ads":review_ads()
        elif args.operation=="publish-ad":publish_ad(args.campaign)
        else:
            need(os.path.lexists(ADMISSION),"Live admission not installed")
            policy(json.loads(trusted(ADMISSION,mode=0o644)))
            m.atomic_public(ADMISSION,b'{"schema":1,"sell":[],"advertise":[]}\n',0o644)
            print("NEW PURCHASES PAUSED; EXISTING PAYMENT MANAGEMENT AND WEBHOOK REMAIN AVAILABLE",flush=True)
if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,http.client.HTTPException) as e:
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
