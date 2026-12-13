#!/usr/bin/env python3
"""Install independent shopper finance reconciliation and Admin visibility.
No provider POST, no payment runtime changes, no card release activation.
"""
import fcntl,hashlib,json,os,re,stat,subprocess,tempfile,time
from pathlib import Path
REF="ae7fbb8fbda67d15a5b0b7424be9bdca5325726c"
BASE="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+REF+"/"
C="services/teyza-vps-registration/commerce/"
PINS={
 "migration":(C+"026_shopper_financial_reconciliation.sql","f28b878dcbce990542ee59ee0ccf3e7177fc4a34"),
 "previous":(C+"024_admin_shopper_commerce_overview.sql","14aa94db4c5d46871db241059c19053d7a10a92c"),
 "ui":(C+"admin-seller-bank-ui.js","e0ef4bfc78210ff08c3a5187f0c9de3f55f17894"),
 "worker":("tools/vps-deployment/reconcile-shopper-finance.py","f040a9c65bf73bad209e95240f41b0fc54301278")}
ROOT=Path("/opt/teyza-shopper-reconciliation")
WORKER=ROOT/"reconcile-shopper-finance.py"
STAFF=Path("/opt/teyza-staff-v72-email-411566186bb8da63")
UI=STAFF/"app-seller-banking-v1.js"
ROUTE="/admin/staff-v72-seller-banking-v1.js"
SERVICE="teyza-shopper-finance-reconciliation.service"
TIMER="teyza-shopper-finance-reconciliation.timer"
UNIT=Path("/etc/systemd/system")
NODE=Path("/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node")
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=60,check=True):
 p=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=timeout)
 if check and p.returncode:
  if "psql" in args:print(p.stderr.decode(errors="replace")[-1500:],flush=True)
  raise RuntimeError("Command failed: "+str(args[0])+" ("+str(p.returncode)+")")
 return p
def out(args,**kw):return run(args,**kw).stdout.decode().strip()
def sql(q):
 return out(["runuser","-u","postgres","--","psql","-X","-qAt","-w","-v","ON_ERROR_STOP=1","-d","teyza_staff","-f","-"],data=q.encode(),timeout=90)
def blob(b):return hashlib.sha1(b"blob "+str(len(b)).encode()+b"\0"+b).hexdigest()
def trusted(p):
 need(p.is_file() and not p.is_symlink() and p.resolve()==p,"Untrusted file: "+str(p))
 for x in (p,*p.parents):
  s=x.stat();need(s.st_uid==0 and not s.st_mode&0o022,"Untrusted file permissions: "+str(x))
 return p.read_bytes()
def atomic(p,b,mode=0o644,meta=None):
 fd,n=tempfile.mkstemp(prefix=".teyza-finance-",dir=p.parent)
 try:
  with os.fdopen(fd,"wb") as f:
   if meta:os.fchown(f.fileno(),meta.st_uid,meta.st_gid);mode=stat.S_IMODE(meta.st_mode)
   os.fchmod(f.fileno(),mode);f.write(b);f.flush();os.fsync(f.fileno())
  os.replace(n,p)
 finally:
  if os.path.exists(n):os.unlink(n)
def fetch():
 data={}
 for n,(p,pin) in PINS.items():
  b=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000",BASE+p]).stdout
  need(blob(b)==pin,"Source mismatch: "+n);data[n]=b
 return data
def http(domain,route):
 return run(["curl","--disable","--noproxy","*","--resolve",domain+":443:127.0.0.1","--max-time","15","-fsS","-H","Accept-Encoding: identity","https://"+domain+route],timeout=20).stdout
def protected():
 for u in ("teyza-commerce.service","teyza-commerce-payment.service","teyza-seller-banking.service","teyza-seller-bank-review.socket","teyza-advertising-admission.timer","teyza-staff.service"):
  need(out(["systemctl","is-active",u])=="active","Inactive production service: "+u)
 m=json.loads(http("teyza.co.za","/api/commerce/v1/health"))
 p=json.loads(http("teyza.co.za","/api/commerce/v1/payment/health"))
 b=json.loads(http("teyza.co.za","/api/commerce/v1/banking/health"))
 need(m.get("merchantEnabled") is True and m.get("shopperCardRuntimeConnected") is True and m.get("customerCardPaymentsEnabled") is False,"Unexpected merchant readiness")
 need(p.get("checkoutReady") is True and p.get("customerCardPaymentsReady") is False and p.get("sellingMonthlyCents")==9900 and p.get("advertisingSevenDaysCents")==2900,"Unexpected payment readiness")
 need(b.get("bankingServiceReady") is True,"Banking unavailable")
 return m,p,b
def source_hash(raw):
 m=re.search(rb"CREATE(?: OR REPLACE)? FUNCTION teyza_registration.staff_shopper_commerce_overview\(.*?AS \$fn\$(.*?)\$fn\$;",raw,re.S)
 need(m is not None,"Overview definition unavailable")
 return hashlib.sha256(m[1]).hexdigest()
def installed_hash():
 return sql("SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid='teyza_registration.staff_shopper_commerce_overview(bytea)'::regprocedure;")
ACL="""DO $$ BEGIN
 IF teyza_registration.shopper_card_release_ready() OR
 has_table_privilege('teyza_staff_app','teyza_registration.shopper_financial_reconciliation','SELECT,INSERT,UPDATE,DELETE') OR
 has_table_privilege('teyza_commerce_payment','teyza_registration.shopper_financial_reconciliation','SELECT,INSERT,UPDATE,DELETE') OR
 has_function_privilege('teyza_staff_app','teyza_registration.shopper_financial_record(uuid,text,text,integer,text[],text,text)','EXECUTE') OR
 NOT has_function_privilege('teyza_staff_app','teyza_registration.staff_shopper_commerce_overview(bytea)','EXECUTE') THEN
 RAISE EXCEPTION 'Financial role or gate mismatch'; END IF;
END $$;
SET LOCAL ROLE teyza_staff_app;
DO $$ BEGIN BEGIN PERFORM teyza_registration.staff_shopper_commerce_overview(decode(repeat('00',32),'hex'));
 RAISE EXCEPTION 'Unauthenticated financial overview accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END; END $$;
RESET ROLE;
"""
# Keep all existing Admin navigation and the independent banking review intact.
INSERT=r"""
   if(summary.reconciliation&&Array.isArray(summary.recentOrders)){
    const finance=summary.reconciliation;
    el('h3','Customer orders, refunds & settlements');
    el('p','Provider-confirmed payouts: '+finance.providerSettled+' | Refunds processing: '+finance.refundPending+' | Refunds needing review: '+finance.refundNeedsAttention+' | Fully processed refunds: '+finance.fullyRefunded);
    el('p','Last provider reconciliation: '+(finance.lastCheckedAt?new Date(finance.lastCheckedAt).toLocaleString():'No paid orders checked yet'));
    el('p','Refunds are authorised individually in Paystack. A pending refund is not marked refunded. A paid order is not automatically marked settled.');
    if(!summary.recentOrders.length)el('p','No customer orders yet.');
    const fmt=n=>'R '+(Number(n||0)/100).toFixed(2);
    for(const order of summary.recentOrders){
     const d=el('details',null);d.className='card';
     el('summary',(order.business||'Business')+' | '+fmt(order.total_cents)+' | '+order.order_status,d);
     el('p','Order: '+order.order_id+' | '+order.mode+' | '+order.payment_method,d);
     el('p','Delivery: '+fmt(order.delivery_fee_cents)+' | Payment: '+(order.payment_state||'arranged with shop'),d);
     if(order.reference)el('p','Paystack reference: '+order.reference,d);
     if(order.payment_method==='card'){
      el('p','Refund: '+order.refund_state+' | Processed amount: '+fmt(order.refunded_cents),d);
      el('p','Seller payout: '+order.settlement_state+(order.settlement_id?' | Settlement ID: '+order.settlement_id:''),d);
      if(order.refund_state==='awaiting_action'||order.payment_state==='refund_review')el('p','Review the original Paystack transaction before initiating any refund. Never refund twice. Reconciliation reads the provider result.',d);
     }
    }
   }
"""
def main():
 os.umask(0o077);need(os.geteuid()==0,"Root required")
 before=protected()
 need(out(["systemctl","--no-pager","show","teyza-staff.service","-p","WorkingDirectory","--value"])==str(STAFF),"Unexpected Admin directory")
 need(sql("SELECT count(*) FROM teyza_registration.shopper_order_payments WHERE environment='live';")=="0","Unexpected live card ledger; inspect before install")
 data=fetch()
 oldhash=source_hash(data["previous"]);newhash=source_hash(data["migration"])
 exists=sql("SELECT (to_regclass('teyza_registration.shopper_financial_reconciliation') IS NOT NULL)::int;")=="1"
 need(installed_hash()==(newhash if exists else oldhash),"Unexpected Admin overview function")
 current=trusted(UI)
 oldui=data["ui"]
 anchor=b"  el('h3','Seller banking review queue');"
 need(oldui.count(anchor)==1,"Unexpected banking UI anchor")
 # New section must remain inside the scope where summary is defined.
 a=b"  }\n  el('h3','Seller banking review queue');"
 need(oldui.count(a)==1,"Unexpected overview closing anchor")
 newui=oldui.replace(a,INSERT.encode()+a,1)
 if current.endswith(oldui):target=current[:-len(oldui)]+newui
 elif current.endswith(newui):target=current
 else:raise RuntimeError("Existing Admin banking source differs")
 need(http("admin.teyza.co.za",ROUTE)==current,"Served Admin source differs")
 run([NODE,"--check","-"],target)
 workerdata=data["worker"]
 with tempfile.TemporaryDirectory(prefix="teyza-finance-fixtures-",dir="/root") as tmp:
  test=Path(tmp)/"worker.py";test.write_bytes(workerdata)
  print(out(["python3","-I",test,"--self-test"]),flush=True)
 mig=data["migration"].decode()
 need(mig.count("BEGIN;")==1 and mig.count("COMMIT;")==1 and len(re.findall(r"^CREATE(?: OR REPLACE)? FUNCTION ",mig,re.M))==2 and mig.rstrip().endswith("COMMIT;"),"Unexpected migration transaction")
 if not exists:sql(mig.replace("COMMIT;",ACL+"\nROLLBACK;"))
 else:sql("BEGIN;\n"+ACL+"\nROLLBACK;")
 print("PASS: finance migration, Admin access and provider fixtures.",flush=True)
 backup=Path(tempfile.mkdtemp(prefix="teyza-shopper-finance-backup-",dir="/root"))
 (backup/"admin-banking.js").write_bytes(current)
 (backup/"old-overview.sql").write_bytes(data["previous"])
 print("Private recovery backup:",backup,flush=True)
 if not exists:sql(mig.replace("COMMIT;",ACL+"\nCOMMIT;"))
 need(installed_hash()==newhash,"Financial Admin function not installed")
 if not ROOT.exists():ROOT.mkdir(mode=0o700)
 need(ROOT.is_dir() and not ROOT.is_symlink() and ROOT.stat().st_uid==0 and stat.S_IMODE(ROOT.stat().st_mode)==0o700,"Unsafe reconciliation directory")
 if WORKER.exists():need(trusted(WORKER)==workerdata,"Existing worker differs")
 else:atomic(WORKER,workerdata,0o600)
 units={
 UNIT/SERVICE:b"[Unit]\nDescription=Teyza shopper finance read-only Paystack reconciliation\nAfter=postgresql.service network-online.target\nWants=network-online.target\n\n[Service]\nType=oneshot\nUser=root\nUMask=0077\nTimeoutStartSec=180\nExecStart=/usr/bin/python3 -I /opt/teyza-shopper-reconciliation/reconcile-shopper-finance.py --limit 10\n",
 UNIT/TIMER:b"[Unit]\nDescription=Periodic Teyza shopper finance reconciliation\n\n[Timer]\nOnBootSec=3min\nOnUnitInactiveSec=15min\nAccuracySec=30s\nUnit=teyza-shopper-finance-reconciliation.service\n\n[Install]\nWantedBy=timers.target\n"}
 for path,b in units.items():
  if path.exists():need(trusted(path)==b,"Existing reconciliation unit differs")
  else:atomic(path,b)
 run(["systemd-analyze","verify",*units])
 # Prove this deployment makes zero provider requests while the card ledger is empty.
 result=out(["python3","-I",WORKER,"--limit","10"])
 need("no paid shopper orders; no provider requests" in result,"Unexpected live reconciliation data")
 print(result,flush=True)
 meta=UI.stat()
 try:
  if target!=current:need(UI.read_bytes()==current,"Concurrent Admin edit");atomic(UI,target,meta=meta)
  # Gateway normally reads files on demand. Restart only if it serves cached bytes.
  if http("admin.teyza.co.za",ROUTE)!=target:
   run(["systemctl","restart","teyza-staff.service"])
   for i in range(15):
    try:
     if http("admin.teyza.co.za",ROUTE)==target:break
    except RuntimeError:pass
    if i==14:raise RuntimeError("Updated Admin UI not served")
    time.sleep(1)
  run(["systemctl","daemon-reload"])
  run(["systemctl","enable","--now",TIMER])
  need(out(["systemctl","is-active",TIMER])=="active","Finance timer unavailable")
  need(protected()==before,"Existing commerce readiness changed")
 except BaseException:
  if target!=current and UI.read_bytes()==target:atomic(UI,current,meta=meta)
  run(["systemctl","disable","--now",TIMER],check=False)
  print("Admin asset restored; additive reconciliation ledger retained. Resume only after inspecting failure.",flush=True);raise
 print("SHOPPER_FINANCIAL_RECONCILIATION_INSTALLED",flush=True)
 print("Customer order, refund and payout visibility live; read-only reconciliation scheduled every 15 minutes.",flush=True)
 print("No refunds, charges, transfers, subscription changes or shopper card activation.",flush=True)
if __name__=="__main__":
 try:
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   for attempt in range(20):
    try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);break
    except BlockingIOError:
     if attempt==19:raise
     time.sleep(3)
   main()
 except (RuntimeError,OSError,ValueError,KeyError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
