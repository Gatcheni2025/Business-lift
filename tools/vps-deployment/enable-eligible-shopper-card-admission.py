#!/usr/bin/env python3
"""Enable existing local shopper card admission for eligible real sellers.
No provider POST, no national checkout activation, no service restart.
Run only after the owner explicitly accepts the live admission change.
"""
import fcntl,hashlib,json,os,re,stat,subprocess,sys,tempfile,time
from pathlib import Path
ROOT=Path("/opt/teyza-shopper-card-runtime")
BANK=Path("/opt/teyza-seller-banking")
M="teyza-commerce.service"
P="teyza-commerce-payment.service"
PINS={
 ROOT/"production-card-merchant-runtime.cjs":"2c2716857b7dcf891efee7c2aa847ea86b00b9c9",
 ROOT/"production-card-merchant-gateway.cjs":"efa9b959c8926e6e598a567368e69b01be0ac4e5",
 BANK/"shopper-card-checkout.cjs":"2ede9747852b803fd20cfc686240ded2b21946ac",
 BANK/"shopper-card-provider.cjs":"aef43f05916be3d04fcc0ca60cbaaf15c369f034"
}
OVERLAYS={
 M:[("/opt/teyza-approved-location/approved-location-entry.cjs","beedee200fe7290e2e76962996f54a78fd0b96dc")],
 P:[("/opt/teyza-commerce-live/payment-live-entry.cjs","88913aeabd34e999c0ee6563fa937608994e6d2a"),
 ("/opt/teyza-commerce/35e8a5a0ab40263da010e6b50c4ca36b41fd1d72/commerce/payment-runtime.cjs","8d328f3fd1a48b39a084597df1e8112197d993b7")]
}
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=35):
 p=subprocess.run([str(a) for a in args],input=data,capture_output=True,timeout=timeout)
 need(p.returncode==0,"Command failed: "+str(args[0])+" (exit "+str(p.returncode)+")")
 return p.stdout.decode().strip()
def sql(q):
 return run(["runuser","-u","postgres","--","psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-d","teyza_staff","-f","-"],q.encode())
def blob(raw):return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def trusted(p,pin=None,mode=None):
 need(p.is_file() and not p.is_symlink() and p.resolve()==p,"Unexpected installed file "+p.name)
 for a in (p,*p.parents):
  t=a.stat();need(t.st_uid==0 and not t.st_mode&0o022,"Unsafe installed permissions: "+a.name)
 if mode is not None:need(stat.S_IMODE(p.stat().st_mode)==mode,"Unexpected file mode: "+p.name)
 raw=p.read_bytes()
 if pin:need(blob(raw)==pin,"Installed source differs: "+p.name)
 return raw
def show(unit,prop):return run(["systemctl","show",unit,"--no-pager","-p",prop,"--value"])
def get(path):
 return json.loads(run(["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1","-fsS","--max-time","12","https://teyza.co.za/api/commerce/v1"+path],timeout=18))
def health(active):
 m=get("/health");p=get("/payment/health");b=get("/banking/health")
 need(m.get("merchantEnabled") is True and m.get("shopperCardRuntimeConnected") is True and m.get("customerCardPaymentsEnabled") is active,"Merchant readiness differs")
 need(p.get("provider")=="paystack" and p.get("checkoutReady") is True and p.get("testReady") is False and p.get("customerCardPaymentsReady") is active and p.get("sellingCheckoutReady") is True and p.get("advertisingCheckoutReady") is True and p.get("sellingMonthlyCents")==9900 and p.get("advertisingSevenDaysCents")==2900,"Existing live growth/payment health differs")
 need(b.get("bankingServiceReady") is True,"Seller banking not ready")
 for version in (1,2):
  q=get("/catalogue?latitude=-29.85&longitude=31.02&radius=3000"+("&version=2" if version==2 else ""))
  need(q.get("schema")==version and isinstance(q.get("entries"),list),"Catalogue contract differs")
  if version==2:need(all(x.get("nationalDeliveryReady") is False for x in q["entries"]),"Unexpected national delivery activation")
 return {k:p.get(k) for k in ("provider","checkoutReady","sellingCheckoutReady","advertisingCheckoutReady","sellingMonthlyCents","advertisingSevenDaysCents")}
def preflight():
 for path,pin in PINS.items():trusted(path,pin)
 key=trusted(Path("/opt/teyza-registration-payment/private/paystack-secret"),mode=0o600).strip()
 need(re.fullmatch(rb"sk_live_[A-Za-z0-9]{20,128}",key) is not None,"Live Paystack credential unavailable")
 need(len(trusted(Path("/opt/teyza-seller-settlement-review/fingerprint-key"),mode=0o600))==32,"Settlement key differs")
 for u in (M,P,"teyza-seller-banking.service","teyza-seller-bank-review.socket","teyza-advertising-admission.timer","teyza-shopper-finance-reconciliation.timer"):
  need(run(["systemctl","is-active",u])=="active","Inactive prerequisite: "+u)
 for u,files in OVERLAYS.items():
  pid=show(u,"MainPID");need(pid.isdigit() and int(pid)>1,"Missing live process "+u)
  for path,pin in files:
   need(blob((Path("/proc")/pid/"root"/path.lstrip("/")).read_bytes())==pin,"Live process overlay differs: "+Path(path).name)
 need(sql("""SELECT (
 EXISTS(SELECT 1 FROM teyza_registration.seller_settlement_policy WHERE retired_at IS NULL AND commission_bps=0 AND fee_bearer='subaccount' AND validation_fee_cents=300)
 AND NOT teyza_registration.shopper_card_minimum_met(9999)
 AND teyza_registration.shopper_card_minimum_met(10000)
 AND NOT teyza_registration.shopper_card_minimum_met(NULL)
 AND has_function_privilege('teyza_commerce_api','teyza_registration.commerce_card_quote(text,text,text,jsonb,double precision,double precision)','EXECUTE')
 AND has_function_privilege('teyza_commerce_payment','teyza_registration.shopper_card_claim(text,text,uuid,text,text)','EXECUTE')
 AND NOT has_table_privilege('teyza_commerce_api','teyza_registration.shopper_order_payments','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('teyza_commerce_payment','teyza_registration.shopper_order_payments','SELECT,INSERT,UPDATE,DELETE')
 AND to_regclass('teyza_registration.courier_quotes') IS NOT NULL
 )::text;""")=="true","Card policy, permission or installed minimum differs")
def main():
 need(os.geteuid()==0 and sys.argv[1:]==["ENABLE-ELIGIBLE-SELLERS"],"Explicit live seller admission required")
 os.umask(0o077)
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  for i in range(30):
   try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);break
   except BlockingIOError:
    if i==29:raise RuntimeError("Another commercial operation holds the lock")
    time.sleep(3)
  preflight()
  active=sql("SELECT teyza_registration.shopper_card_release_ready()::text;")=="true"
  before=health(active)
  if active:
   print("SHOPPER_CARD_ADMISSION_ALREADY_ENABLED; existing gate unchanged");return
  # First admission must start without unreviewed pre-existing card orders,
  # payment claims or bank destinations. Real sellers enter only via the
  # independent bank-review workflow after this release.
  backup=Path(tempfile.mkdtemp(prefix="teyza-shopper-card-admission-",dir="/root"))
  (backup/"gate-before.json").write_text(sql("SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb)::text FROM teyza_registration.shopper_card_release r;")+"\n")
  sql("""BEGIN;
  SET LOCAL lock_timeout='8s';
  LOCK TABLE teyza_registration.shopper_card_release,teyza_registration.seller_settlement_reviews,teyza_registration.shopper_card_terms,teyza_registration.shopper_order_payments IN SHARE ROW EXCLUSIVE MODE;
  DO $gate$ BEGIN
   IF teyza_registration.shopper_card_release_ready()
   OR EXISTS(SELECT 1 FROM teyza_registration.seller_settlement_reviews WHERE revoked_at IS NULL)
   OR EXISTS(SELECT 1 FROM teyza_registration.shopper_card_terms WHERE revoked_at IS NULL)
   OR EXISTS(SELECT 1 FROM teyza_registration.shopper_order_payments)
   OR EXISTS(SELECT 1 FROM teyza_registration.commerce_orders WHERE payment_method='card')
   THEN RAISE EXCEPTION 'Existing seller or card state changed; independent review required'; END IF;
  END $gate$;
  INSERT INTO teyza_registration.shopper_card_release(singleton,enabled,accepted_at)
   VALUES(true,true,clock_timestamp())
   ON CONFLICT(singleton) DO UPDATE SET enabled=true,accepted_at=excluded.accepted_at;
  COMMIT;""")
  try:
   need(health(True)==before,"Existing selling/advertising configuration changed")
  except BaseException:
   # Pause new card admissions on a postcheck failure. Never delete orders,
   # references or provider history, and leave verification routes intact.
   sql("UPDATE teyza_registration.shopper_card_release SET enabled=false WHERE singleton;")
   print("Card admission paused after postcheck failure. No growth settings changed. Backup:",backup,flush=True)
   raise
  print("SHOPPER_CARD_ADMISSION_ENABLED_FOR_ELIGIBLE_SELLERS",flush=True)
  print("Existing R99 selling and R29 advertising readiness preserved. National delivery remains disabled.",flush=True)
  print("No payment initiated. Live end-to-end receipt and settlement require a real independently verified seller and order.",flush=True)
  print("Private prior gate record:",backup,flush=True)
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True);raise SystemExit(1)
