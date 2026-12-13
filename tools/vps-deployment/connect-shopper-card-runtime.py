#!/usr/bin/env python3
"""Attach card runtime to the installed immutable commerce release.
No schema rerun or payment initiation; card admission stays off.
"""
import fcntl,hashlib,hmac,json,os,re,secrets,stat,subprocess,tempfile,time,urllib.request
from pathlib import Path
REF="caa48539e92309202a9047be94bdf168e1d4b144"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+REF+"/services/teyza-vps-registration/commerce/"
CURRENT=Path("/opt/teyza-commerce/current")
RELEASE=Path("/opt/teyza-commerce/35e8a5a0ab40263da010e6b50c4ca36b41fd1d72")
ROOT=Path("/opt/teyza-shopper-card-runtime")
M="teyza-commerce.service";P="teyza-commerce-payment.service"
LOC=Path("/opt/teyza-approved-location/approved-location-entry.cjs")
ENTRY=Path("/opt/teyza-commerce-live/payment-live-entry.cjs")
FP=Path("/opt/teyza-seller-settlement-review/fingerprint-key")
SECRET=Path("/opt/teyza-registration-payment/private/paystack-secret")
BANK=Path("/opt/teyza-seller-banking")
NODE=Path("/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node")
DROP={u:Path("/etc/systemd/system")/(u+".d")/"95-shopper-card-runtime.conf" for u in (M,P)}
BASE_PINS={
 "growth-checkout.cjs":"f4e79fde1b4506a60dd916105e9664d1ee1dee34",
 "merchant-gateway.cjs":"5b5cbc3d59378ed691eb8c199d13516700935eab",
 "merchant-runtime.cjs":"1665e1ecbb7adbd115cb3e84b740f25950d3979e",
 "order-policy.cjs":"b36e61617b482fb7d7d7489f4829394427858778",
 "payment-runtime.cjs":"aa6f1b19cde4983abe9b21f35047de1a2c79480a",
 "selling-checkout.cjs":"1012259235729abe9f14d04e3330225ee333948d"}
OVERLAYS={
 "production-card-location-entry.cjs":("beedee200fe7290e2e76962996f54a78fd0b96dc",LOC,M),
 "payment-runtime.cjs":("8d328f3fd1a48b39a084597df1e8112197d993b7",RELEASE/"commerce/payment-runtime.cjs",P),
 "payment-live-entry.cjs":("88913aeabd34e999c0ee6563fa937608994e6d2a",ENTRY,P)}
STANDALONE={"production-card-merchant-gateway.cjs":"efa9b959c8926e6e598a567368e69b01be0ac4e5","production-card-merchant-runtime.cjs":"9b44bcc0fae522aa7a860f7499d86c8cd49afcd7"}
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=60,check=True):
 p=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=timeout)
 if check and p.returncode:raise RuntimeError("Command failed: "+str(args[0])+" ("+str(p.returncode)+")")
 return p
def out(args,**kw):return run(args,**kw).stdout.decode().strip()
def show(unit,key):return out(["systemctl","--no-pager","show",unit,"-p",key,"--value"])
def sql(q):
 return out(["runuser","-u","postgres","--","psql","-X","-qAt","-w","-v","ON_ERROR_STOP=1","-d","teyza_staff","-f","-"],data=q.encode())
def blob(b):return hashlib.sha1(b"blob "+str(len(b)).encode()+b"\0"+b).hexdigest()
def trusted(p,mode=None):
 need(p.is_file() and not p.is_symlink() and p.resolve()==p,"Untrusted file: "+str(p))
 for a in (p,*p.parents):
  t=a.stat();need(t.st_uid==0 and not t.st_mode&0o022,"Untrusted permissions: "+str(a))
 if mode is not None:need(stat.S_IMODE(p.stat().st_mode)==mode,"Unexpected file permissions: "+str(p))
 return p.read_bytes()
def pinned(p,pin):
 b=trusted(p);need(blob(b)==pin,"Installed source differs: "+str(p));return b
def atomic(p,b,mode=0o644):
 fd,n=tempfile.mkstemp(prefix=".teyza-card-",dir=p.parent)
 try:
  with os.fdopen(fd,"wb") as f:
   os.fchmod(f.fileno(),mode);f.write(b);f.flush();os.fsync(f.fileno())
  os.replace(n,p)
 finally:
  if os.path.exists(n):os.unlink(n)
def public(route,method="GET",data=None,expected=200):
 args=["curl","--disable","--noproxy","*","--resolve","teyza.co.za:443:127.0.0.1","--max-time","12","-sS","-X",method,"-w","\n%{http_code}"]
 if data is not None:args+=["-H","Content-Type: application/json","--data-binary",data]
 raw=run(args+["https://teyza.co.za"+route],timeout=15).stdout
 body,status=raw.rsplit(b"\n",1)
 need(int(status)==expected,"Unexpected HTTP "+status.decode()+" on "+route)
 return json.loads(body)
def payment_health():
 h=public("/api/commerce/v1/payment/health")
 need(h.get("ok") is True and h.get("checkoutReady") is True and h.get("testReady") is False and h.get("provider")=="paystack" and h.get("sellingMonthlyCents")==9900 and h.get("advertisingSevenDaysCents")==2900 and h.get("customerCardPaymentsReady") is False,"Existing Paystack readiness differs")
 return h
def merchant_health(connected=False):
 h=public("/api/commerce/v1/health")
 need(h.get("merchantEnabled") is True,"Merchant unavailable")
 if connected:need(h.get("shopperCardRuntimeConnected") is True and h.get("customerCardPaymentsEnabled") is False,"Updated merchant runtime not serving expected health")
 return h
def bank_health():
 need(public("/api/commerce/v1/banking/health").get("bankingServiceReady") is True,"Banking unavailable")
def wait(fn):
 for i in range(15):
  try:return fn()
  except (RuntimeError,ValueError,subprocess.SubprocessError):
   if i==14:raise
   time.sleep(2)
def signed_webhook_probe():
 # A random unallocated reference cannot invoke the provider or create a row.
 ref="TZO-"+secrets.token_hex(16)
 need(sql("SELECT count(*) FROM teyza_registration.shopper_order_payments WHERE reference='"+ref+"';")=="0","Probe reference unexpectedly used")
 raw=json.dumps({"event":"charge.success","data":{"domain":"live","reference":ref}},separators=(",",":")).encode()
 key=trusted(SECRET,0o600).strip()
 signature=hmac.new(key,raw,hashlib.sha512).hexdigest()
 req=urllib.request.Request("http://127.0.0.1:18792/api/commerce/v1/paystack-webhook",data=raw,headers={"Content-Type":"application/json","X-Paystack-Signature":signature})
 with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req,timeout=10) as response:
  need(response.status==200 and json.load(response).get("accepted") is True,"Signed card webhook not accepted")
 need(sql("SELECT count(*) FROM teyza_registration.shopper_order_payments WHERE reference='"+ref+"';")=="0","Unexpected webhook mutation")
 print("PASS: signed unknown shopper reference acknowledged without creating a transaction.",flush=True)
def mounted(unit):
 pid=show(unit,"MainPID");need(pid.isdigit() and int(pid)>1,"Missing running process "+unit)
 for name,(pin,dest,u) in OVERLAYS.items():
  if u==unit:
   raw=(Path("/proc")/pid/"root"/str(dest).lstrip("/")).read_bytes()
   need(blob(raw)==pin,"Service did not load expected overlay: "+name)
def baseline():
 need(CURRENT.is_symlink() and CURRENT.resolve()==RELEASE,"Unexpected active commerce release")
 for n,pin in BASE_PINS.items():pinned(RELEASE/"commerce"/n,pin)
 pinned(ENTRY,"69f538bed57c74ceb61a500423169ca64345e3ae")
 pinned(LOC,"c29f5d954c9f571bf4f20a16d6b84ddf9899f383")
 for u,e in ((M,LOC),(P,ENTRY)):
  need(str(e) in show(u,"ExecStart") and str(NODE) in show(u,"ExecStart") and show(u,"WorkingDirectory")==str(CURRENT) and show(u,"ActiveState")=="active","Live service entry differs: "+u)
 for n,pin in (("shopper-card-checkout.cjs","2ede9747852b803fd20cfc686240ded2b21946ac"),("shopper-card-provider.cjs","aef43f05916be3d04fcc0ca60cbaaf15c369f034")):pinned(BANK/n,pin)
 need(len(trusted(FP,0o600))==32,"Settlement fingerprint key differs")
 need(re.fullmatch(rb"sk_live_[A-Za-z0-9]{20,128}",trusted(SECRET,0o600).strip()),"Live credential invalid")
 need(sql("SELECT (NOT teyza_registration.shopper_card_release_ready() AND EXISTS(SELECT 1 FROM teyza_registration.seller_settlement_policy WHERE retired_at IS NULL AND commission_bps=0 AND fee_bearer='subaccount' AND validation_fee_cents=300) AND NOT EXISTS(SELECT 1 FROM teyza_registration.shopper_order_payments))::text;")=="true","Unexpected card ledger or settlement policy")
 need(sql("SELECT (has_function_privilege('teyza_commerce_api','teyza_registration.commerce_card_quote(text,text,text,jsonb,double precision,double precision)','EXECUTE') AND has_function_privilege('teyza_commerce_payment','teyza_registration.shopper_card_claim(text,text,uuid,text,text)','EXECUTE') AND NOT has_table_privilege('teyza_commerce_api','teyza_registration.shopper_order_payments','SELECT,INSERT,UPDATE,DELETE') AND NOT has_table_privilege('teyza_commerce_payment','teyza_registration.shopper_order_payments','SELECT,INSERT,UPDATE,DELETE'))::text;")=="true","Payment role privileges differ")
 h=payment_health();merchant_health();bank_health()
 need(show("teyza-advertising-admission.timer","ActiveState")=="active","Existing admission timer inactive")
 return h
def main():
 os.umask(0o077);need(os.geteuid()==0,"Root required")
 need(not os.path.lexists(ROOT) and all(not os.path.lexists(x) for x in DROP.values()),"Existing shopper runtime; do not reinstall")
 before=baseline()
 data={}
 for name,pin in {**{n:v[0] for n,v in OVERLAYS.items()},**STANDALONE}.items():
  b=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000",BASE+name]).stdout
  need(blob(b)==pin,"Release source pin mismatch: "+name)
  run([NODE,"--check","-"],b);data[name]=b
 configs={}
 for unit in (M,P):
  lines=["[Service]","Environment=TEYZA_SHOPPER_CARD_ACCEPTED=true"]
  if unit==P:lines+=["LoadCredential=seller-settlement-fingerprint-key:"+str(FP)]
  for name,(_,dest,u) in OVERLAYS.items():
   if u==unit:lines.append("BindReadOnlyPaths="+str(ROOT/name)+":"+str(dest))
  configs[unit]=("\n".join(lines)+"\n").encode()
 backup=Path(tempfile.mkdtemp(prefix="teyza-shopper-runtime-backup-",dir="/root"))
 (backup/"pre-install-health.json").write_text(json.dumps(before,sort_keys=True))
 print("Private recovery backup:",backup,flush=True)
 ROOT.mkdir(mode=0o755);os.chmod(ROOT,0o755)
 for name,b in data.items():atomic(ROOT/name,b)
 created=[];restarted=[]
 try:
  for unit,p in DROP.items():
   need(p.parent.is_dir() and not p.parent.is_symlink() and p.parent.stat().st_uid==0 and not p.parent.stat().st_mode&0o022,"Unexpected drop-in directory")
   need(not os.path.lexists(p),"Concurrent drop-in change")
   atomic(p,configs[unit]);created.append(p)
  run(["systemctl","daemon-reload"])
  run(["systemd-analyze","verify",M,P])
  # Existing live admissions and entry paths stay the same. Only these two
  # services receive namespace-local, read-only source overlays.
  restarted.append(P);run(["systemctl","restart",P]);wait(payment_health);mounted(P)
  signed_webhook_probe()
  restarted.append(M);run(["systemctl","restart",M]);wait(lambda:merchant_health(True));mounted(M)
  print("PASS: approved-location entry explicitly loads the isolated merchant runtime.",flush=True)
  public("/api/commerce/v1/payment","POST",'{"action":"order_paystack_checkout","data":{}}',401)
  public("/api/commerce/v1","POST",'{"action":"order_quote","data":{}}',401)
  for path in ("/api/commerce/v1/catalogue","/api/commerce/v1/ads"):
   v=public(path+"?latitude=-29.85&longitude=31.02&radius=3000")
   need(isinstance(v.get("entries" if path.endswith("catalogue") else "ads"),list),"Existing commerce feed unavailable")
  need(baseline()==before,"Existing selling or advertising health changed")
  print("PASS: original files, active admission, bank service, cash catalogue and payment health preserved.",flush=True)
 except BaseException:
  for p in reversed(created):
   need(p.read_bytes()==configs[next(u for u,x in DROP.items() if x==p)],"Concurrent override change; inspect backup")
   p.unlink()
  run(["systemctl","daemon-reload"])
  for unit in reversed(restarted):run(["systemctl","restart",unit],check=False)
  for unit in restarted:
   p=run(["journalctl","-u",unit,"-n","12","--no-pager","-o","cat"],check=False)
   print(unit+":\n"+p.stdout.decode(errors="replace")[-1800:],flush=True)
  for name in data:(ROOT/name).unlink()
  ROOT.rmdir()
  wait(payment_health);wait(merchant_health)
  print("SHOPPER_RUNTIME_ROLLED_BACK",flush=True);raise
 print("SHOPPER_CARD_RUNTIME_CONNECTED",flush=True)
 print("Existing immutable commerce sources and subscription entry points retained.",flush=True)
 print("Card admission remains disabled; no live payment or refund initiated.",flush=True)
if __name__=="__main__":
 try:
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   # Only retry acquisition, never rerun a failed deployment.
   for attempt in range(20):
    try:
     fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);break
    except BlockingIOError:
     if attempt==19:raise
     time.sleep(3)
   main()
 except (RuntimeError,OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
