#!/usr/bin/env python3
"""Public, unauthenticated GET-only launch audit; no changes, payments or messages."""
import concurrent.futures
import json
import math
import urllib.error
import urllib.parse
import urllib.request

BASE = "https://teyza.co.za"
PACKAGE = "com.asiyedriver.asiye"
APPLE = "AC775BUGG5.za.co.teyza.shopper"
UPLOAD = "e7aa9602193078e8279614f0bdb361830696a0ac1821e22077ecf8e692c199b7"
PLAY = "https://play.google.com/store/apps/details?id=" + PACKAGE
APPSTORE = "https://apps.apple.com/za/app/id6827037733"
CODE = "a" * 32

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def fetch(url, agent="Teyza-Launch-Audit/1.0", parse=False):
    request = urllib.request.Request(url, headers={"User-Agent":agent, "Accept":"application/json" if parse else "*/*"})
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=20) as r:
            body = r.read(4000001)
            if len(body)>4000000:
                return r.status, "", None
            data = json.loads(body) if parse else body.decode("utf-8",errors="replace")
            return r.status, r.headers.get("Location",""), data
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Location",""), None
    except Exception:
        return 0, "", None

def obj(path):
    status, _, data=fetch(BASE+path,parse=True)
    return status, data if isinstance(data,dict) else {}

def result(name,state,details):
    return {"check":name,"state":state,"details":details}

def pages():
    rows=[]
    for path in ["/","/download.html","/business-register.html","/business-growth.html","/support.html","/privacy.html","/terms.html","/data-deletion.html"]:
        status,loc,body=fetch(BASE+path)
        ok=status==200 and isinstance(body,str) and bool(body.strip())
        rows.append(result("Website "+path,"PASS" if ok else "REVIEW",{"http":status}))
        if path=="/download.html" and ok:
            rows.append(result("Website official store URLs","PASS" if PLAY in body and APPSTORE in body else "REVIEW",{"bothPresent":PLAY in body and APPSTORE in body}))
    status,loc,_=fetch("https://admin.teyza.co.za/admin/")
    rows.append(result("Admin entry reachable","PASS" if status in (200,302,303,401,403) else "REVIEW",{"http":status,"authenticatedAccessNotTested":True}))
    return rows

def referrals():
    rows=[]
    status,h=obj("/api/referrals/v1/health")
    flags={k:h.get(k) for k in ("ok","schema","referralsEnabled","share10","continuingRewards","automaticPayouts")}
    ready=status==200 and h.get("schema")==3 and h.get("referralsEnabled") is True and h.get("share10") is True and h.get("continuingRewards") is True and h.get("automaticPayouts") is False
    rows.append(result("Share-and-earn schema 3","PASS" if ready else "BLOCK",{"http":status,**flags}))
    for name,agent,target in [("Android","Mozilla/5.0 (Linux; Android 14)",PLAY+"&referrer=teyza_invite%3D"+CODE),("iPhone","Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)",APPSTORE)]:
        status,loc,_=fetch(BASE+"/i/"+CODE,agent)
        rows.append(result(name+" personal invitation redirect","PASS" if status==302 and loc==target else "BLOCK",{"http":status,"expectedTarget":loc==target}))
    status,_,data=fetch(BASE+"/.well-known/assetlinks.json",parse=True)
    certs=set()
    for entry in data if isinstance(data,list) else []:
        if not isinstance(entry,dict): continue
        t=entry.get("target",{})
        if isinstance(t,dict) and t.get("package_name")==PACKAGE and t.get("namespace")=="android_app" and "delegate_permission/common.handle_all_urls" in entry.get("relation",[]):
            certs.update(c.replace(":","").lower() for c in t.get("sha256_cert_fingerprints",[]) if isinstance(c,str))
    rows.append(result("Android signed APK link association","PASS" if status==200 and UPLOAD in certs else "BLOCK",{"http":status,"qaCertificateMatched":UPLOAD in certs,"certificateCount":len(certs),"playSigningCertificateRequiresSeparateConfirmation":True}))
    status,_,d=fetch(BASE+"/.well-known/apple-app-site-association",parse=True)
    match=False
    if isinstance(d,dict):
        for entry in d.get("applinks",{}).get("details",[]):
            if not isinstance(entry,dict):continue
            match |= entry.get("appID")==APPLE and "/i/*" in entry.get("paths",[])
            match |= APPLE in entry.get("appIDs",[]) and any(isinstance(c,dict) and c.get("/")=="/i/*" and not c.get("exclude") for c in entry.get("components",[]))
    rows.append(result("iPhone public universal-link association","PASS" if status==200 and match else "BLOCK",{"http":status,"signedAppIdentityAndPathMatched":bool(match)}))
    return rows

def commerce():
    rows=[]
    status,h=obj("/api/commerce/v1/health")
    rows.append(result("Merchant API","PASS" if status==200 and h.get("ok") is True and h.get("merchantEnabled") is True else "BLOCK",{"http":status,"merchantEnabled":h.get("merchantEnabled")}))
    status,p=obj("/api/commerce/v1/payment/health")
    keys=("provider","checkoutReady","testReady","customerCardPaymentsReady","sellingMonthlyCents","advertisingSevenDaysCents")
    f={k:p.get(k) for k in keys}
    ok=status==200 and p.get("ok") is True and p.get("provider")=="paystack" and p.get("checkoutReady") is True and p.get("testReady") is False and p.get("sellingMonthlyCents")==9900 and p.get("advertisingSevenDaysCents")==2900
    rows.append(result("Website seller payment health","PASS" if ok else "BLOCK",{"http":status,**f,"liveTransactionNotTested":True}))
    rows.append(result("Customer card payments","PASS" if p.get("customerCardPaymentsReady") is True else "REVIEW",{"ready":p.get("customerCardPaymentsReady")}))
    for path,key in [("catalogue","entries"),("ads","ads")]:
        status,d=obj("/api/commerce/v1/"+path+"?latitude=-29.85&longitude=31.02&radius=3000")
        entries=d.get(key)
        rows.append(result("Public "+path,"PASS" if status==200 and d.get("ok") is True and isinstance(entries,list) else "BLOCK",{"http":status,"rows":len(entries) if isinstance(entries,list) else None}))
    status,d=obj("/api/registration/v1/readiness")
    caps=d.get("capabilities",{})
    caps={k:v for k,v in caps.items() if isinstance(v,bool)} if isinstance(caps,dict) else {}
    rows.append(result("Registration readiness endpoint","PASS" if status==200 and d.get("enabled") is True and caps.get("submission") is True else "REVIEW",{"http":status,"enabled":d.get("enabled"),"capabilities":caps}))
    status,_,_=fetch("https://api.teyza.co.za/v1/owner-registration-status")
    rows.append(result("Owner status anonymous access protection","PASS" if status in (401,403) else "REVIEW",{"http":status}))
    return rows

CITIES=[("KwaZulu-Natal / Durban",-29.7402,30.9920),("Gauteng / Soweto",-26.2485,27.8540),("Western Cape / Khayelitsha",-34.0374,18.6802),("Eastern Cape / Mthatha",-31.5889,28.7844),("Free State / Botshabelo",-29.2330,26.7260),("Limpopo / Polokwane",-23.9045,29.4689),("Mpumalanga / Mbombela",-25.4753,30.9694),("North West / Ikageng",-26.7170,27.0600),("Northern Cape / Kimberley",-28.7323,24.7623)]
def city(args):
    name,lat,lon=args
    counts={}
    valid=True
    for category in ("spaza","variety","wholesale"):
        q=urllib.parse.urlencode({"category":category,"lat":lat,"lon":lon,"radius":5000})
        status,_,d=fetch("https://api.teyza.co.za/v1/directory-search?"+q,parse=True)
        entries=d.get("entries") if isinstance(d,dict) else None
        ok=status==200 and isinstance(d,dict) and d.get("ok") is True and d.get("provider")=="overture_maps" and isinstance(entries,list)
        valid &= ok
        ids=set()
        for row in entries if ok else []:
            if not isinstance(row,dict):continue
            a,b=row.get("latitude"),row.get("longitude")
            if type(a) not in (int,float) or type(b) not in (int,float) or not math.isfinite(a) or not math.isfinite(b):continue
            if row.get("origin")!="overture_maps" or not isinstance(row.get("id"),str) or not row.get("name"):continue
            x,y=math.radians(a-lat),math.radians(b-lon)
            h=math.sin(x/2)**2+math.cos(math.radians(lat))*math.cos(math.radians(a))*math.sin(y/2)**2
            if 12742000*math.asin(math.sqrt(max(0,min(1,h))))<=5000:ids.add(row["id"])
        counts[category]={"http":status,"pins":len(ids),"contract":ok}
    total=sum(v["pins"] for v in counts.values())
    return result("Directory "+name,"PASS" if valid and total>0 else "REVIEW",{"categories":counts,"categoryPinTotal":total})
def stores():
    status,_,d=fetch("https://itunes.apple.com/lookup?id=6827037733&country=za",parse=True)
    records=d.get("results",[]) if isinstance(d,dict) else []
    app=next((x for x in records if isinstance(x,dict) and x.get("trackId")==6827037733),{})
    row=result("Public South African App Store version","PASS" if status==200 and app.get("version")=="1.0.91" else "REVIEW",{"http":status,"publicVersion":app.get("version"),"publicListingFound":bool(app)})
    status,_,body=fetch(PLAY+"&hl=en&gl=ZA")
    return [row,result("Google Play listing endpoint","REVIEW",{"http":status,"productionTrackAndVersionRequirePlayConsole":True,"pageReturned":isinstance(body,str) and bool(body)})]

def main():
    allrows=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        tasks={pool.submit(f):f.__name__ for f in (pages,referrals,commerce,stores)}
        tasks.update({pool.submit(city,a):a[0] for a in CITIES})
        for fut in concurrent.futures.as_completed(tasks):
            try:
                value=fut.result()
                allrows.extend(value if isinstance(value,list) else [value])
            except Exception as e:
                allrows.append(result(tasks[fut],"REVIEW",{"errorType":type(e).__name__}))
    for row in sorted(allrows,key=lambda x:x["check"]):print("AUDIT "+json.dumps(row,separators=(",",":")),flush=True)
    print("READ_ONLY_LAUNCH_AUDIT_COMPLETE",json.dumps({x:sum(r["state"]==x for r in allrows) for x in ("PASS","BLOCK","REVIEW")}))
    if any(r["state"]=="BLOCK" for r in allrows):raise SystemExit(1)
if __name__=="__main__":main()
