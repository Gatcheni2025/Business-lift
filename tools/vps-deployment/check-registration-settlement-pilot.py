#!/usr/bin/env python3
"""Targeted registration route and seller entitlement readiness. No writes or provider charges."""
import json,subprocess,os
def run(args,data=None):
 p=subprocess.run(args,input=data,capture_output=True,timeout=40)
 if p.returncode:raise RuntimeError(args[0]+" unavailable")
 return p.stdout
def probe(label,url,socket=None):
 try:
  args=["curl","--disable","--silent","--show-error","--max-time","15","--max-filesize","1000000","-w","\n%{http_code}"]
  if socket:args+=["--unix-socket",socket]
  raw=run(args+[url]);body,status=raw.rsplit(b"\n",1)
  try:d=json.loads(body)
  except ValueError:d={}
  if not isinstance(d,dict):d={}
  keys=("ok","schema","enabled","publicContactEnabled","publicRegistrationEnabled","phoneProvider","evidenceRuntimeReady","reviewReady","paymentReady","storageReady","submissionReady","finalReady","membershipReady","billingReady","merchantEnabled","checkoutReady","customerCardPaymentsReady")
  print(label+":",json.dumps({"http":int(status),**{k:d[k] for k in keys if type(d.get(k)) in (bool,int,str)}},sort_keys=True),flush=True)
 except Exception:print(label+": unavailable",flush=True)
def sql(q):
 return run(["runuser","-u","postgres","--","psql","-X","-qAt","-v","ON_ERROR_STOP=1","-d","teyza_staff"],("BEGIN READ ONLY;\n"+q+"\nROLLBACK;").encode()).decode().strip()
def main():
 if os.geteuid()!=0:raise RuntimeError("Root required")
 print("=== REGISTRATION: ACTUAL ROUTES ===")
 base="https://teyza.co.za"
 for p in ("/api/registration/v1/public-intake/readiness","/api/registration/v1/public-evidence/entry-readiness","/api/registration/v1/public-evidence/final-status","/api/commerce/v1/payment/health"):
  probe(p,base+p)
 probe("Contact loopback","http://127.0.0.1:8793/health")
 for name,socket in (("Evidence","/run/teyza-public-evidence/evidence.sock"),("Review","/run/teyza-public-review/review.sock"),("Registration payment","/run/teyza-public-payment/payment.sock")):
  probe(name+" socket","http://localhost/health",socket)
 print("=== REGISTRATION AND SELLING ENTITLEMENTS ===")
 q="""SELECT jsonb_build_object(
 'historyReady',teyza_registration.combined_history_ready(),
 'applicationStates',(SELECT coalesce(jsonb_object_agg(status,n),'{}'::jsonb) FROM (SELECT status,count(*) n FROM teyza_registration.applications GROUP BY status) s),
 'activeListingAccounts',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_listing_active(a.registration_id)),
 'activeSellingAccounts',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_selling_active(a.registration_id)),
 'liveSellingPaymentStates',(SELECT coalesce(jsonb_object_agg(state,n),'{}'::jsonb) FROM (SELECT state,count(*) n FROM teyza_registration.commerce_growth_payments WHERE service='sell' AND environment='live' GROUP BY state) s),
 'liveSellingSubscriptionStates',(SELECT coalesce(jsonb_object_agg(state,n),'{}'::jsonb) FROM (SELECT state,count(*) n FROM teyza_registration.commerce_selling_subscriptions WHERE environment='live' GROUP BY state) s),
 'liveSellingClearances',(SELECT count(*) FROM teyza_registration.commerce_growth_clearance WHERE service='sell' AND environment='live' AND revoked_at IS NULL),
 'currentPaidSellingEntitlements',(SELECT count(*) FROM teyza_registration.commerce_selling_entitlements e JOIN teyza_registration.commerce_growth_payments p USING(payment_id) WHERE p.environment='live' AND p.service='sell' AND p.state='paid' AND e.starts_at<=statement_timestamp() AND e.ends_at>statement_timestamp()),
 'verifiedSettlementReviews',(SELECT count(*) FROM teyza_registration.seller_settlement_reviews WHERE revoked_at IS NULL),
 'publishedInStockProducts',(SELECT count(*) FROM teyza_registration.commerce_products WHERE published AND stock>0)
 );"""
 print(sql(q),flush=True)
 print("=== APPROVED BUSINESS CANDIDATES (BUSINESS DATA ONLY) ===")
 print(sql("""SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (
 SELECT a.registration_id,a.record#>>'{business,name}' AS business,
 teyza_registration.commerce_listing_active(a.registration_id) AS listing_active,
 teyza_registration.commerce_selling_active(a.registration_id) AS selling_active,
 EXISTS(SELECT 1 FROM teyza_registration.commerce_growth_clearance c WHERE c.registration_id=a.registration_id AND c.service='sell' AND c.environment='live' AND c.revoked_at IS NULL) AS selling_clearance,
 EXISTS(SELECT 1 FROM teyza_registration.seller_settlement_reviews s WHERE s.registration_id=a.registration_id AND s.revoked_at IS NULL) AS settlement_review
 FROM teyza_registration.applications a WHERE a.status='approved' ORDER BY a.registration_id LIMIT 30
 ) x;"""),flush=True)
 print("=== EXISTING SETTLEMENT REVIEW MANAGER ===")
 from pathlib import Path
 import hashlib,stat
 p=Path("/opt/teyza-seller-settlement-review/prepare-seller-settlement.py")
 if p.is_file() and not p.is_symlink() and p.stat().st_uid==0 and stat.S_IMODE(p.stat().st_mode)==0o600:
  raw=p.read_bytes();pin=hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
  print("Manager:", "KNOWN" if pin=="31974ed851b828c66fd195fb9569e0e0acc7c7ba" else "DIFFERENT VERSION")
 else:print("Manager: unavailable")
 print("TARGETED_READINESS_COMPLETE. No personal identity fields, bank data, charges or changes.")
if __name__=="__main__":
 try:main()
 except Exception as e:print("STOPPED:",str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True);raise SystemExit(1)
