#!/usr/bin/env python3
"""Install the v2 card-capable local catalogue without changing the legacy feed.
No payment gate, seller terms, provider charge or national shipping activation.
"""
import fcntl,hashlib,json,os,re,stat,subprocess,tempfile,time
from pathlib import Path
REF="3b9d396f59a547367f7040114094a76b32aedf66"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+REF+"/services/teyza-vps-registration/commerce/"
SQL="027_card_catalogue_v2.sql"
SQL_PIN="205b6f498613fe4d2df6777fbf5af44837532e9a"
NEW="production-card-merchant-runtime-v2.cjs"
NEW_PIN="2c2716857b7dcf891efee7c2aa847ea86b00b9c9"
OLD_PIN="9b44bcc0fae522aa7a860f7499d86c8cd49afcd7"
ROOT=Path("/opt/teyza-shopper-card-runtime")
RUNTIME=ROOT/"production-card-merchant-runtime.cjs"
NODE="/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node"
M="teyza-commerce.service"
P="teyza-commerce-payment.service"
F="teyza_registration.commerce_local_catalogue_v2(double precision,double precision,integer)"
LEGACY="teyza_registration.commerce_local_catalogue(double precision,double precision,integer)"
def need(x,msg):
 if not x:raise RuntimeError(msg)
def run(args,data=None,timeout=60,check=True):
 p=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=timeout)
 if check and p.returncode:
  if "psql" in args:print(p.stderr.decode(errors="replace")[-1500:],flush=True)
  raise RuntimeError("Command failed: "+str(args[0])+" ("+str(p.returncode)+")")
 return p
def out(args,**kw):return run(args,**kw).stdout.decode().strip()
def sql(q):return out(["runuser","-u","postgres","--","psql","-X","-qAt","-w","-v","ON_ERROR_STOP=1","-d","teyza_staff","-f","-"],data=q.encode(),timeout=90)
def blob(b):return hashlib.sha1(b"blob "+str(len(b)).encode()+b"\0"+b).hexdigest()
def trusted(p):
 need(p.is_file() and not p.is_symlink() and p.resolve()==p,"Untrusted file: "+str(p))
 for a in (p,*p.parents):
  x=a.stat();need(x.st_uid==0 and not x.st_mode&0o022,"Untrusted permissions: "+str(a))
 return p.read_bytes()
def fetch(n,pin):
 b=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","40","--max-filesize","500000",BASE+n]).stdout
 need(blob(b)==pin,"Source pin differs: "+n);return b
def atomic(p,b):
 fd,tmp=tempfile.mkstemp(prefix=".teyza-v2-",dir=p.parent)
 try:
  with os.fdopen(fd,"wb") as f:os.fchmod(f.fileno(),0o644);f.write(b);f.flush();os.fsync(f.fileno())
  os.replace(tmp,p)
 finally:
  if os.path.exists(tmp):os.unlink(tmp)
def get(route):
 return json.loads(run(["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1","--max-time","15","-fsS","https://teyza.co.za/api/commerce/v1"+route],timeout=20).stdout)
def health():
 m=get("/health");p=get("/payment/health");b=get("/banking/health")
 need(m.get("merchantEnabled") is True and m.get("shopperCardRuntimeConnected") is True and m.get("customerCardPaymentsEnabled") is False,"Merchant gate or runtime differs")
 need(p.get("provider")=="paystack" and p.get("checkoutReady") is True and p.get("sellingCheckoutReady") is True and p.get("advertisingCheckoutReady") is True and p.get("customerCardPaymentsReady") is False and p.get("sellingMonthlyCents")==9900 and p.get("advertisingSevenDaysCents")==2900,"Existing payment readiness differs")
 need(b.get("bankingServiceReady") is True,"Seller banking unavailable")
 for u in (M,P,"teyza-seller-banking.service","teyza-advertising-admission.timer","teyza-shopper-finance-reconciliation.timer"):
  need(out(["systemctl","is-active",u])=="active","Inactive service: "+u)
 return m,p,b
def check_feed(version):
 q=get("/catalogue?latitude=-29.85&longitude=31.02&radius=3000"+("&version=2" if version==2 else ""))
 need(q.get("ok") is True and q.get("schema")==version and isinstance(q.get("entries"),list),"Catalogue version unavailable: "+str(version))
 for row in q["entries"]:
  need(row.get("deliveryFeeCents")==3700,"Local fee changed")
  if version==2:
   need(row.get("collectionFeeCents")==0 and row.get("nationalDeliveryReady") is False and type(row.get("cashAccepted")) is bool and row.get("commerce",{}).get("onlinePaymentsReady") is False,"Unexpected catalogue capabilities")
 return len(q["entries"])
def check_function(sig):
 return sql("SELECT coalesce((SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('"+sig+"')),'absent');")
def verify_sql():
 return """DO $verify$ BEGIN
 IF teyza_registration.shopper_card_release_ready() OR
 NOT has_function_privilege('teyza_commerce_api','"""+F+"""','EXECUTE') OR
 EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 WHERE p.oid='"""+F+"""'::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE')
 THEN RAISE EXCEPTION 'Unexpected card gate or catalogue grants'; END IF;
END $verify$;
SET LOCAL ROLE teyza_commerce_api;
DO $verify$ DECLARE r jsonb; BEGIN
 r:=teyza_registration.commerce_local_catalogue_v2(-29.85,31.02,3000);
 IF r->>'status' IS DISTINCT FROM '200' OR jsonb_typeof(r#>'{result,entries}') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'Unexpected v2 catalogue response'; END IF;
END $verify$;
RESET ROLE;
"""
def readiness():
 raw=sql("""SELECT jsonb_build_object(
 'verifiedSettlementAccounts',(SELECT count(*) FROM teyza_registration.seller_settlement_reviews WHERE revoked_at IS NULL),
 'activeSellingBusinesses',(SELECT count(*) FROM teyza_registration.applications a WHERE teyza_registration.commerce_selling_active(a.registration_id)),
 'sellersWithVerifiedBankAndTerms',(SELECT count(*) FROM teyza_registration.seller_settlement_reviews s JOIN teyza_registration.shopper_card_terms t USING(registration_id) JOIN teyza_registration.applications a USING(registration_id) WHERE s.revoked_at IS NULL AND t.revoked_at IS NULL AND t.commission_bps=s.commission_bps AND t.commission_bps=0 AND t.fee_bearer='subaccount' AND s.owner_id=a.owner_id AND a.status='approved' AND teyza_registration.commerce_selling_active(a.registration_id)),
 'publishedInStockProducts',(SELECT count(*) FROM teyza_registration.commerce_products WHERE published AND stock>0),
 'cardReleaseReady',teyza_registration.shopper_card_release_ready())::text;""")
 print("CARD_RELEASE_PREREQUISITES "+raw,flush=True)
def main():
 os.umask(0o077);need(os.geteuid()==0,"Root required")
 before=health();legacy=check_function(LEGACY);need(legacy!="absent","Legacy catalogue missing")
 check_feed(1);old=trusted(RUNTIME);need(blob(old) in (OLD_PIN,NEW_PIN),"Unexpected installed merchant runtime")
 mig=fetch(SQL,SQL_PIN).decode();new=fetch(NEW,NEW_PIN)
 run([NODE,"--check","-"],new)
 need(mig.count("BEGIN;")==1 and mig.count("COMMIT;")==1 and mig.rstrip().endswith("COMMIT;"),"Migration transaction invalid")
 body=re.search(r"AS \$fn\$(.*?)\$fn\$;",mig,re.S);need(body is not None,"Missing catalogue body")
 digest=hashlib.sha256(body[1].encode()).hexdigest()
 installed=check_function(F);need(installed in ("absent",digest),"Existing v2 function differs")
 if installed=="absent":
  sql(mig.replace("COMMIT;",verify_sql()+"\nROLLBACK;"))
  sql(mig.replace("COMMIT;",verify_sql()+"\nCOMMIT;"))
 else:sql("BEGIN;\n"+verify_sql()+"\nROLLBACK;")
 need(check_function(F)==digest and check_function(LEGACY)==legacy,"Catalogue function verification failed")
 backup=Path(tempfile.mkdtemp(prefix="teyza-card-catalogue-backup-",dir="/root"))
 (backup/RUNTIME.name).write_bytes(old)
 print("Private recovery backup: "+str(backup),flush=True)
 if old!=new:
  need(RUNTIME.read_bytes()==old,"Concurrent runtime edit")
  try:
   atomic(RUNTIME,new)
   run(["systemctl","restart",M])
   for i in range(20):
    try:
     health();check_feed(2);break
    except (RuntimeError,OSError,ValueError):
     if i==19:raise
     time.sleep(2)
  except BaseException:
   if RUNTIME.read_bytes()==new:atomic(RUNTIME,old);run(["systemctl","restart",M],check=False)
   print("Merchant runtime restored; harmless additive v2 function retained.",flush=True);raise
 need(health()==before and check_function(LEGACY)==legacy,"Existing service health changed")
 print("PASS: legacy catalogue and v2 catalogue: "+str(check_feed(1))+" / "+str(check_feed(2))+" entries; no price or card gate change.",flush=True)
 readiness()
 print("CARD_CATALOGUE_V2_INSTALLED",flush=True)
 print("National delivery remains disabled until carrier quoting and booking are connected.",flush=True)
if __name__=="__main__":
 try:
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   for i in range(20):
    try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);break
    except BlockingIOError:
     if i==19:raise
     time.sleep(3)
   main()
 except (RuntimeError,OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
