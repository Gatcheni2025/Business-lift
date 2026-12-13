#!/usr/bin/env python3
"""Read-only production audit. No charges, transfers, new subaccounts, writes or personal data output."""
import hashlib,hmac,http.client,json,os,re,runpy,stat,subprocess,tempfile
from decimal import Decimal
from pathlib import Path
REPO="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"
REF="7703157798b77f3b298d85bc01e8726d5c81a656"
MANAGER="tools/vps-deployment/prepare-seller-settlement.py"
PIN="31974ed851b828c66fd195fb9569e0e0acc7c7ba"
SECRET=Path("/opt/teyza-registration-payment/private/paystack-secret")
KEY=Path("/opt/teyza-seller-settlement-review/fingerprint-key")
BASE="https://teyza.co.za"
def need(x,m):
 if not x:raise RuntimeError(m)
def run(args,data=None):
 p=subprocess.run(args,input=data,capture_output=True,timeout=90)
 need(p.returncode==0,"Command unavailable: "+args[0]);return p.stdout
def private(path):
 need(path.resolve()==path and path.is_file(),"Private credential unavailable")
 for p in (path,*path.parents):
  m=p.stat();need(m.st_uid==0 and not m.st_mode&0o022,"Untrusted private credential path")
 need(stat.S_IMODE(path.stat().st_mode)==0o600,"Unexpected private credential permissions")
 return path.read_bytes()
def fetch(route):
 raw=run(["curl","--disable","--proto","=https","-sS","--max-time","20","-w","\n%{http_code}",BASE+route])
 body,status=raw.rsplit(b"\n",1);return int(status),body
def emit(k,v):print(k+":",json.dumps(v,sort_keys=True),flush=True)
def provider_list(secret):
 total=None;seen=set();active=0
 for page in range(1,100):
  conn=http.client.HTTPSConnection("api.paystack.co",timeout=20)
  try:
   conn.request("GET","/subaccount?perPage=100&page="+str(page),headers={"Authorization":"Bearer "+secret,"Accept":"application/json"})
   res=conn.getresponse();raw=res.read(4000001)
   need(res.status==200 and len(raw)<=4000000,"Provider inventory not available")
   obj=json.loads(raw);items=obj.get("data");meta=obj.get("meta")
   need(obj.get("status") is True and isinstance(items,list) and len(items)<=100 and isinstance(meta,dict),"Invalid provider inventory")
   n,p=meta.get("total"),meta.get("pageCount")
   need(type(n) is int and n>=0 and type(p) is int and 0<=p<100 and meta.get("page")==page,"Invalid provider pagination")
   if total is None:total=n
   need(total==n,"Provider inventory changed")
   for item in items:
    code=item.get("subaccount_code")
    need(isinstance(code,str) and re.fullmatch(r"ACCT_[A-Za-z0-9]{1,100}",code) and code not in seen,"Invalid provider account")
    seen.add(code)
    if item.get("currency")=="ZAR" and item.get("active") in (True,1):active+=1
   if page>=max(1,p):break
  finally:conn.close()
 need(len(seen)==total,"Incomplete provider inventory")
 return {"providerSubaccounts":total,"activeZarSubaccounts":active}
def main():
 need(os.geteuid()==0,"Root required");os.umask(0o077)
 query="""BEGIN READ ONLY;
 SELECT jsonb_build_object(
 'activeSellingAccounts',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_selling_active(a.registration_id)),
 'allSettlementReviews',(SELECT count(*) FROM teyza_registration.seller_settlement_reviews),
 'orderCount',(SELECT count(*) FROM teyza_registration.commerce_orders),
 'completedCashOrders',(SELECT count(*) FROM teyza_registration.commerce_orders WHERE status='completed'),
 'reviewed',(SELECT coalesce(jsonb_agg(to_jsonb(s)),'[]'::jsonb) FROM (
 SELECT r.provider_subaccount,r.provider_id,r.provider_fingerprint,r.bank_fingerprint,r.bank_last4,r.commission_bps,
 a.record#>>'{business,name}' AS business FROM teyza_registration.seller_settlement_reviews r
 JOIN teyza_registration.applications a USING(registration_id)
 WHERE r.revoked_at IS NULL AND a.owner_id=r.owner_id AND teyza_registration.commerce_selling_active(r.registration_id)
 ) s)); ROLLBACK;"""
 data=json.loads(run(["runuser","-u","postgres","--","psql","-X","-qAt","-v","ON_ERROR_STOP=1","-d","teyza_staff"],query.encode()))
 reviewed=data.pop("reviewed");data["activeReviewedAccounts"]=len(reviewed)
 data["activeSellersWithoutReview"]=max(0,data["activeSellingAccounts"]-len(reviewed))
 emit("DATABASE",data)
 try:
  secret=private(SECRET).decode().strip();need(re.fullmatch(r"sk_live_[A-Za-z0-9]{20,128}",secret),"Live provider credential unavailable")
  emit("PAYSTACK_INVENTORY",provider_list(secret))
  matched=0;not_matched=0;unavailable=0
  if reviewed:
   fingerprint=private(KEY);need(len(fingerprint)==32,"Settlement fingerprint key unavailable")
   raw=run(["curl","--disable","--proto","=https","-fsS","--max-time","40",REPO+REF+"/"+MANAGER])
   need(hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()==PIN,"Reviewed provider verifier source differs")
   with tempfile.TemporaryDirectory(prefix="teyza-settlement-audit-",dir="/root") as td:
    src=Path(td)/"manager.py";src.write_bytes(raw);m=runpy.run_path(str(src))
    for x in reviewed:
     try:p=m["provider_get"](secret,x["provider_subaccount"])
     except Exception:unavailable+=1;continue
     try:
      e=m["evidence"](p,x["provider_subaccount"],x["business"],p.get("account_name"),p.get("settlement_bank"),p.get("account_number"),str(Decimal(x["commission_bps"])/100),fingerprint)
      good=(e["providerId"]==x["provider_id"] and hmac.compare_digest(e["providerFingerprint"],x["provider_fingerprint"]) and hmac.compare_digest(e["bankFingerprint"],x["bank_fingerprint"]) and e["last4"]==x["bank_last4"] and e["commissionBps"]==x["commission_bps"])
      if good:matched+=1
      else:not_matched+=1
     except Exception:not_matched+=1
  emit("SETTLEMENT_PROVIDER_MATCH",{"previouslyReviewedAndUnchanged":matched,"changedOrIneligible":not_matched,"providerUnavailable":unavailable,"bankTransferTested":False})
 except Exception:
  emit("PAYSTACK_REVIEW",{"status":"UNAVAILABLE","reason":"Provider inventory or existing private verification material could not be read; no credentials displayed"})
 for route,keys in [("/api/referrals/v1/health",["schema","referralsEnabled","share10","continuingRewards","automaticPayouts"]),("/api/commerce/v1/health",["merchantEnabled"]),("/api/commerce/v1/payment/health",["provider","checkoutReady","customerCardPaymentsReady","testReady"]),("/api/registration/v1/readiness",["enabled"])]:
  try:
   code,body=fetch(route);d=json.loads(body)
   emit(route,{"http":code,**{k:d.get(k) for k in keys}})
  except Exception:emit(route,{"status":"UNAVAILABLE"})
 for route in ("/","/download.html","/business-register.html","/business-growth.html","/support.html","/privacy.html","/terms.html","/data-deletion.html"):
  try:
   code,body=fetch(route);out={"http":code,"retiredMigrationNoticePresent":b"Teyza is moving to its independent South African data centre." in body}
   if route=="/download.html":out["officialStoreLinksPresent"]=b"play.google.com/store/apps/details" in body and b"apps.apple.com/za/app/id6827037733" in body
   emit(route,out)
  except Exception:emit(route,{"status":"UNAVAILABLE"})
 print("COMMERCE_AND_SETTLEMENT_READ_ONLY_AUDIT_COMPLETE. No payments, transfers, account changes or messages.")
if __name__=="__main__":
 try:main()
 except Exception as e:
  print("STOPPED: audit could not complete ("+type(e).__name__+"). No private data displayed.",flush=True);raise SystemExit(1)
