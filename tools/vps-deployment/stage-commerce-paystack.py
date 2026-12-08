#!/usr/bin/env python3
"""Stage a dedicated live Paystack webhook, never enable checkout.
Retain the historical endpoint exactly. Retry safely after ambiguous creation.
"""
import datetime
import fcntl
import hashlib
import http.client
import hmac
import importlib.util
import json
import os
from pathlib import Path
import re
import shlex
import stat
import tempfile
import time

BASE=Path(__file__).resolve().parent/"install-combined-commerce-locked.py"
spec=importlib.util.spec_from_file_location("locked_installer",BASE)
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
need=m.need
PROBE_COMMIT="1b660d3a4de8f06600ecd3b1199cf7e2403e6044"
PROBE_BLOB="06096fcc8d9bd76218f7d38776a0db17213142b7"
PROBE=Path("/opt/teyza-commerce-webhook/payment-webhook-probe.cjs")
STATE=Path("/etc/teyza-commerce-webhook")
DROP=Path("/etc/systemd/system/teyza-commerce-payment.service.d")
CONF=DROP/"10-webhook-probe.conf"
UNIT=m.UNITS[1]
SECRET=Path("/opt/teyza-registration-payment/private/paystack-secret")
HOOK="/api/commerce/v1/paystack-webhook"
URL="https://teyza.co.za"+HOOK
NAME="Teyza VPS Commerce"
API="/integration/webhooks/endpoints"
EVENTS={"charge.success","invoice.update","invoice.payment_failed","subscription.not_renew","subscription.disable"}

def api(secret,method,route,payload=None):
    need(route.startswith("/integration/webhooks/") or route.startswith("/plan/"),"Unexpected provider operation")
    need(method=="GET" or (method=="POST" and (route==API or re.fullmatch(API+r"/WHK_[A-Za-z0-9_-]+/ping",route))),"Provider write denied")
    conn=http.client.HTTPSConnection("api.paystack.co",timeout=30)
    try:
        headers={"Authorization":"Bearer "+secret,"Accept":"application/json"}
        body=None
        if payload is not None:
            headers["Content-Type"]="application/json"
            body=json.dumps(payload,separators=(",",":")).encode()
        conn.request(method,route,body=body,headers=headers)
        r=conn.getresponse()
        data=r.read(2000001)
        need(r.status in (200,201) and len(data)<=2000000,"Paystack "+method+" "+route.split("?")[0]+" HTTP "+str(r.status))
        x=json.loads(data)
        need(isinstance(x,dict) and x.get("status") is True,"Paystack response not accepted")
        return x
    finally:conn.close()

def code(value):
    need(isinstance(value,str) and re.fullmatch(r"WHK_[A-Za-z0-9_-]{1,128}",value),"Unexpected endpoint code")
    return value

def endpoint(value):
    need(isinstance(value,dict) and isinstance(value.get("events"),dict),"Unexpected endpoint details")
    fields=value["events"]
    need(all(isinstance(v,list) and all(isinstance(s,str) for s in v) for v in fields.values()),"Unexpected endpoint event list")
    events=sorted(s for v in fields.values() for s in v)
    need(len(events)==len(set(events)) and len(events)==value.get("event_count"),"Incomplete endpoint event list")
    need(isinstance(value.get("name"),str) and isinstance(value.get("webhook_url"),str) and type(value.get("enabled")) is bool,"Unexpected endpoint configuration")
    return {"code":code(value.get("webhook_url_code")),"name":value["name"],"url":value["webhook_url"],"enabled":value["enabled"],"events":events}

def endpoints(secret):
    listing=api(secret,"GET",API+"?limit=50")
    need(isinstance(listing.get("data"),list) and len(listing["data"])<=50 and isinstance(listing.get("meta"),dict) and listing["meta"].get("next") is None,"Incomplete endpoint inventory")
    rows=[]
    for item in listing["data"]:
        c=code(item.get("webhook_url_code"))
        row=endpoint(api(secret,"GET",API+"/"+c)["data"])
        need(row["code"]==c and row["url"]==item.get("webhook_url") and row["enabled"]==item.get("enabled") and len(row["events"])==item.get("event_count"),"Concurrent endpoint configuration change")
        rows.append(row)
    need(len({r["code"] for r in rows})==len(rows),"Duplicate endpoint code")
    return rows

def split_endpoints(rows):
    matches=[r for r in rows if r["url"]==URL]
    old=[r for r in rows if r["url"]!=URL]
    need(len(old)==1 and old[0]["enabled"] is True,"Historical endpoint inventory changed; no endpoint modified")
    need(len(matches)<=1,"Duplicate dedicated endpoint; review required")
    if matches:
        r=matches[0]
        need(r["name"]==NAME and r["enabled"] is True and set(r["events"])==EVENTS,"Existing commerce endpoint differs; no endpoint modified")
    return old[0],matches[0] if matches else None

def verify_ping_result(result):
    # The live pilot can omit the optional HTTP/latency telemetry while
    # returning ok=true. Paystack documents ok as an affirmative 2xx result.
    # Never infer an exact HTTP code when the API did not report it.
    need(isinstance(result,dict) and result.get("ok") is True,"Paystack signed ping failed; checkout remains locked")
    status=result.get("http_status")
    need(status is None or (type(status) is int and 200<=status<300),
         "Paystack ping telemetry contradicts success; checkout remains locked")
    return status

def verify_signed_receiver(secret):
    raw=b'{"event":"ping","data":{"domain":"live"}}'
    signature=hmac.new(secret.encode(),raw,hashlib.sha512).hexdigest()
    for label,conn in (("LOOPBACK",http.client.HTTPConnection("127.0.0.1",18792,timeout=10)),
                       ("PUBLIC HTTPS",http.client.HTTPSConnection("teyza.co.za",timeout=10))):
        try:
            conn.request("POST",HOOK,body=raw,headers={"Content-Type":"application/json","X-Paystack-Signature":signature})
            response=conn.getresponse()
            body=response.read(4097)
            need(response.status==200 and len(body)<=4096 and json.loads(body)==
                 {"ok":True,"verifiedPing":True,"checkoutReady":False},label+" signed receiver contract failed")
        finally:conn.close()
        print(label+" SIGNED RECEIVER: VERIFIED; CHECKOUT LOCKED",flush=True)

def private_json(path):
    need(not path.is_symlink() and m.root_path(path)==path and path.is_file() and stat.S_IMODE(path.stat().st_mode)==0o600,"Unexpected private webhook state")
    return json.loads(path.read_bytes())

def write_json(path,value):
    m.write_private(path,(json.dumps(value,sort_keys=True,separators=(",",":"))+"\n").encode())

def candidate(raw):
    anchor=b"location = /api/commerce/v1/payment/health {"
    need(raw.count(anchor)==1,"Missing exact deployed commerce payment route")
    block=(b"location = /api/commerce/v1/paystack-webhook {\n"
           b"        limit_except POST { deny all; }\n"
           b"        client_max_body_size 128k;\n"
           b"        proxy_http_version 1.1;\n"
           b"        proxy_set_header Host teyza.co.za;\n"
           b"        proxy_set_header X-Paystack-Signature $http_x_paystack_signature;\n"
           b"        proxy_set_header Authorization \"\";\n"
           b"        proxy_set_header Cookie \"\";\n"
           b"        proxy_set_header Connection close;\n"
           b"        proxy_connect_timeout 3s;\n"
           b"        proxy_read_timeout 25s;\n"
           b"        proxy_request_buffering on;\n"
           b"        access_log off;\n"
           b"        proxy_pass http://127.0.0.1:18792;\n"
           b"    }")
    if HOOK.encode() in raw:
        need(raw.count(HOOK.encode())==1 and raw.count(block)==1,"Unexpected existing commerce webhook route")
        return raw
    return raw.replace(anchor,block+b"\n    "+anchor,1)

def get_probe(node):
    data=m.command(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000",
                    "https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+PROBE_COMMIT+
                    "/services/teyza-vps-registration/commerce/payment-webhook-probe.cjs"],timeout=50).stdout
    need(m.blob(data)==PROBE_BLOB,"Probe release pin mismatch")
    if not os.path.lexists(PROBE.parent):m.make_runtime_dir(PROBE.parent)
    need(not PROBE.parent.is_symlink() and m.root_path(PROBE.parent)==PROBE.parent and stat.S_IMODE(PROBE.parent.stat().st_mode)==0o755,"Unexpected probe folder")
    if not os.path.lexists(PROBE):m.write_private(PROBE,data,0o644)
    need(not PROBE.is_symlink() and m.root_path(PROBE)==PROBE and PROBE.is_file() and PROBE.read_bytes()==data and stat.S_IMODE(PROBE.stat().st_mode)==0o644,"Unexpected installed probe")
    m.command([node,"--check",PROBE])

def stage_unit(node,modules,files):
    base=Path("/etc/systemd/system")/UNIT
    expected=m.units(files,node,modules)[UNIT]
    need(not base.is_symlink() and m.root_path(base)==base and base.read_bytes()==expected,"Payment base unit differs")
    need(m.output(["systemctl","show",UNIT,"-p","FragmentPath","--value"])==str(base),"Unexpected payment unit path")
    conf=("[Service]\nEnvironment=TEYZA_COMMERCE_WEBHOOK_PROBE=true\n"
          "LoadCredential=paystack-secret:"+str(SECRET)+"\n"
          "ExecStart=\nExecStart="+str(node)+" "+str(PROBE)+"\n").encode()
    fresh=not os.path.lexists(DROP)
    if fresh:
        for prop in ("DropInPaths","EnvironmentFiles","PassEnvironment"):
            need(not m.output(["systemctl","show",UNIT,"-p",prop,"--value"]),"Unexpected payment override: "+prop)
        m.verify_no_credentials(UNIT)
        need(set(shlex.split(m.output(["systemctl","show",UNIT,"-p","Environment","--value"])))==
             {"NODE_PATH="+str(modules),"TEYZA_COMMERCE_PAYMENT_ENABLED=false","TEYZA_COMMERCE_PAYMENT_ENVIRONMENT=test"},"Payment lock differs")
        m.make_runtime_dir(DROP);m.write_private(CONF,conf,0o644)
    else:
        need(not DROP.is_symlink() and m.root_path(DROP)==DROP and set(p.name for p in DROP.iterdir())=={CONF.name}
             and not CONF.is_symlink() and m.root_path(CONF)==CONF and CONF.read_bytes()==conf,"Unexpected existing payment drop-in")
    try:
        m.command(["systemd-analyze","verify",base],timeout=60)
        m.command(["systemctl","daemon-reload"])
        need(m.output(["systemctl","show",UNIT,"-p","DropInPaths","--value"])==str(CONF),"Unexpected effective payment override")
        wanted={"NODE_PATH="+str(modules),"TEYZA_COMMERCE_PAYMENT_ENABLED=false","TEYZA_COMMERCE_PAYMENT_ENVIRONMENT=test","TEYZA_COMMERCE_WEBHOOK_PROBE=true"}
        need(set(shlex.split(m.output(["systemctl","show",UNIT,"-p","Environment","--value"])))==wanted,"Unexpected effective checkout configuration")
        m.command(["systemctl","restart",UNIT],timeout=60)
        for i in range(10):
            try:
                status,raw=m.http_probe(m.ROUTE+"/payment/health",False)
                x=json.loads(raw)
                need(status==200 and x.get("checkoutReady") is False and x.get("testReady") is False,"Checkout not locked")
                break
            except (RuntimeError,ValueError,OSError):
                if i==9:raise
                time.sleep(2)
    except BaseException:
        if fresh:
            CONF.unlink();DROP.rmdir()
            m.command(["systemctl","daemon-reload"])
            m.command(["systemctl","restart",UNIT],timeout=60)
        raise

def main():
    os.umask(0o077)
    need(os.geteuid()==0,"Authorized root operator required")
    with open("/run/lock/teyza-commerce-install.lock","a") as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        release,files=m.verify_existing_release()
        m.installed_schema(files)
        need(m.psql("SELECT count(*) FROM teyza_registration.commerce_growth_payments WHERE environment='live'")=="0","Existing live commerce payments require the real receiver, not probe mode")
        m.verify_public_commerce(True)
        before=m.public_baseline()
        need(not SECRET.is_symlink() and m.root_path(SECRET)==SECRET and SECRET.is_file() and stat.S_IMODE(SECRET.stat().st_mode)==0o600,"Existing protected Paystack credential unavailable")
        secret=SECRET.read_text().strip()
        live=Path("/run/credentials/teyza-public-payment.service/paystack-secret")
        need(re.fullmatch(r"sk_live_[A-Za-z0-9]{20,128}",secret) and live.read_text().strip()==secret,"Protected live credential mismatch")
        for label,plan in (("HISTORICAL",m.HISTORICAL_PLAN),("SELLING",m.SELLING_PLAN)):
            x=api(secret,"GET","/plan/"+plan)["data"]
            need(x.get("plan_code")==plan and x.get("domain")=="live" and x.get("amount")==9900 and x.get("currency")=="ZAR" and x.get("interval")=="monthly" and x.get("is_archived") is False,"Existing "+label+" plan differs")
            if label=="SELLING":need(x.get("invoice_limit") in (0,None),"Selling renewal plan limited")
            print(label+" PLAN: VERIFIED",flush=True)
        catalog=api(secret,"GET","/integration/webhooks/events-catalog")["data"]
        need(isinstance(catalog,dict) and EVENTS.issubset({x.get("event_name") for group in catalog.values() for x in group}),"Required Paystack events unavailable")
        historical,existing=split_endpoints(endpoints(secret))
        if not os.path.lexists(STATE):STATE.mkdir(mode=0o700)
        need(not STATE.is_symlink() and m.root_path(STATE)==STATE and stat.S_IMODE(STATE.stat().st_mode)==0o700,"Unexpected webhook state folder")
        baseline=STATE/"historical-endpoint.json"
        if os.path.lexists(baseline):need(private_json(baseline)==historical,"Historical endpoint changed since staging")
        else:
            need(existing is None,"Existing dedicated endpoint has no private baseline; review required")
            write_json(baseline,historical)
        pid=m.output(["systemctl","show","teyza-public-payment.service","-p","MainPID","--value"])
        need(pid.isdigit() and int(pid)>1,"Existing payment runtime PID unavailable")
        node=m.root_path(Path("/proc")/pid/"exe")
        modules=m.shared_modules(node)
        get_probe(node)
        stage_unit(node,modules,files)
        site=m.root_path(m.SITE);raw=site.read_bytes();new=candidate(raw)
        dump=m.command(["nginx","-T"]).stdout
        need(hashlib.sha256(dump).hexdigest()==before and dump.count(raw)==1 and dump.count(HOOK.encode())==raw.count(HOOK.encode()),"Concurrent or unexpected proxy configuration")
        desired=hashlib.sha256(dump.replace(raw,new,1)).hexdigest()
        if new!=raw:
            backup=Path(tempfile.mkdtemp(prefix="teyza-webhook-proxy-backup-",dir="/root"))
            m.write_private(backup/"nginx-original.conf",raw)
            mode=stat.S_IMODE(site.stat().st_mode)
            try:
                m.atomic_public(site,new,mode)
                m.command(["nginx","-t"])
                need(hashlib.sha256(m.command(["nginx","-T"]).stdout).hexdigest()==desired,"Unexpected Nginx diff")
                m.command(["systemctl","reload","nginx"],timeout=60)
            except BaseException:
                m.atomic_public(site,raw,mode)
                m.command(["nginx","-t"]);m.command(["systemctl","reload","nginx"],timeout=60)
                raise
        time.sleep(2)
        status,_=m.http_probe(HOOK,True,"POST",'{"event":"ping"}')
        need(status==401,"Unsigned webhook was not rejected")
        m.verify_public_commerce(True)
        need(m.public_baseline()==desired,"Existing public configuration changed")
        print("WEBHOOK ROUTE: LIVE; UNSIGNED REQUEST REJECTED; CHECKOUT LOCKED",flush=True)
        old_now,existing=split_endpoints(endpoints(secret))
        need(old_now==historical,"Historical endpoint changed during staging")
        if existing is None:
            # No retries of a POST: if the response is lost, rerun and list
            # first, preserving provider-side uniqueness.
            created=api(secret,"POST",API,{"name":NAME,"url":URL,"events":sorted(EVENTS)})
            code(created["data"].get("webhook_url_code"))
        old_now,new_endpoint=split_endpoints(endpoints(secret))
        need(old_now==historical and new_endpoint is not None,"Endpoint creation or historical preservation not verified")
        verify_signed_receiver(secret)
        result=api(secret,"POST",API+"/"+new_endpoint["code"]+"/ping")["data"]
        status=verify_ping_result(result)
        old_now,verified=split_endpoints(endpoints(secret))
        need(old_now==historical and verified==new_endpoint,"Endpoint changed during signed ping")
        receipt={"endpoint":verified,"historicalEndpointPreserved":True,"signedPingOk":True,"signedPingHttp":status,"localSignedReceiverHttp":200,"publicSignedReceiverHttp":200,"checkedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),"checkoutReady":False}
        receipt_path=STATE/"signed-ping-receipt.json"
        m.atomic_public(receipt_path,(json.dumps(receipt,sort_keys=True)+"\n").encode(),0o600)
        print("PAYSTACK DEDICATED ENDPOINT: VERIFIED",flush=True)
        print("PAYSTACK SIGNED PING: ACCEPTED ("+("HTTP "+str(status) if status is not None else "provider reported success; HTTP telemetry unavailable")+")",flush=True)
        print("HISTORICAL ENDPOINT: UNCHANGED",flush=True)
        print("LIVE CHECKOUT: LOCKED; CUSTOMER CHARGES INITIATED: NONE",flush=True)

if __name__=="__main__":
    try:main()
    except (RuntimeError,ValueError,OSError,KeyError,TypeError,http.client.HTTPException) as e:
        # Do not emit raw provider payloads, headers or private state.
        print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True)
        raise SystemExit(1)
