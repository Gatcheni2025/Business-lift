#!/usr/bin/env python3
"""Website-only R99 self-checkout and verified selling admission catch-up.
No new provider plans, charges, payment jobs, subscriptions or historical imports.
"""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

BASE="d0fd515f4d8cf4abb88328dc14302131d6fe115e"
ASSETS="f0c638fd1879c5bca65a15761ff3749cf0c9a01d"
GROWTH=Path("/opt/teyza-business-growth-site")
MANAGER=Path("/opt/teyza-growth-admin/install-address-only-advertising.py")
MANAGER_PIN="0253a07467b7f0ac1b35f48bb632f752f80b1fe2"
WEB="web/app-first/public/"
SQL="services/teyza-vps-registration/commerce/catch-up-selling-clearance.sql"
SQL_PIN="6c33cca826eed298d31779f21244da7321e4a994"
VERSIONS={
 "v2": {
  "growth-js":("js/business-growth.mjs","c0482b4fde9cea2399420cb61562cc24dc863100","af581c51886a3db22e48cf767b03e1bbe4d85012"),
  "growth-page":("business-growth.html","5aeee3f20a55f069faf60466457f37a4fc8dfb15","c542f5fae181defc9969851dde36210ec1d4250f")},
 "v3": {
  "growth-js":("js/business-growth-v3.mjs","f768fe367db4a8526199aec6a9a0a6353310c761","cce212b9e63e3233f5ab2ddc09735a01a71b9960"),
  "growth-page":("business-growth-v3.html","d56a9640401ba9d58e33b3ff75350b253da0df73","1d22cb71d39828479b49460e29cd9bf734a6a7ed")}
}
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def trusted(path):
 need(path.is_file() and not path.is_symlink() and path.resolve()==path,"Unexpected production file: "+path.name)
 for p in (path,*path.parents):
  s=p.stat();need(s.st_uid==0 and not s.st_mode&0o022,"Untrusted production file permissions")
 return path.read_bytes()
def fetch(commit,path,pin):
 raw=subprocess.check_output(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+path],timeout=50)
 need(blob(raw)==pin,"Pinned source mismatch: "+path)
 return raw
def select_version(before):
 matches=[name for name,items in VERSIONS.items() if
  all(blob(before[key])==items[key][1] for key in items) or
  all(blob(before[key])==items[key][2] for key in items)]
 need(len(matches)==1,"Unrecognized or mixed website release; no changes applied")
 return matches[0]
def selling_policy(before,calculated):
 # Never change advertising admission. Root operator explicitly requested
 # opening R99 checkout; only the established reconciled policy may admit it.
 need(before.get("schema")==calculated.get("schema")==1,"Unexpected admission schema")
 return {"schema":1,"sell":calculated["sell"],"advertise":before["advertise"]}
def load():
 need(blob(trusted(MANAGER))==MANAGER_PIN,"Existing commercial admission manager differs")
 spec=importlib.util.spec_from_file_location("address",MANAGER)
 address=importlib.util.module_from_spec(spec);spec.loader.exec_module(address)
 commercial,g=address.load()
 return address,commercial,g
def run_sql(m,sql,apply):
 # Preview uses the identical transaction, rolled back in the same session.
 data=(b"BEGIN;\n"+sql+(b"\nCOMMIT;\n" if apply else b"\nROLLBACK;\n"))
 out=m.command(m.PSQL+["-qAt","-v","ON_ERROR_STOP=1","-f","-"],data=data,timeout=80).stdout.decode().strip()
 lines=[s for s in out.splitlines() if s.startswith("{")]
 need(len(lines)==1,"Unexpected selling reconciliation result")
 report=json.loads(lines[0])
 need(report.get("newAdvertisingClearances")==0 and report.get("historicalSubscriptionsModified")==0 and report.get("customerChargesInitiated")==0,"Unexpected selling reconciliation scope")
 return report
def public_probe(g,key):
 route="/business-growth.html" if key=="growth-page" else "/js/business-growth.mjs"
 return g.duration.checked_probe(route,200)
def install(address,commercial,g,apply):
 m=g.m;live=g.live
 pid=g.duration.verified_live()
 before_policy=address.health(g)
 baseline=m.public_baseline()
 unit,before,expected=address.timer_plan(commercial,g)
 need(before==expected and m.output(["systemctl","is-active",g.TIMER])=="active","Automatic approved-business admission timer is not installed or active")
 need(str(MANAGER) in m.output(["systemctl","show",g.SERVICE,"-p","ExecStart","--value"]),"Expected approved-business admission manager not loaded")
 # Refresh only the existing read-only finance inventory if it is stale.
 live.verify_history()
 need(m.psql("SELECT teyza_registration.combined_history_ready()::text")=="true","Current accepted history required")
 # The existing verified live plan and signed receiver remain untouched.
 secret=live.trusted(g.duration.stage.SECRET,mode=0o600).decode().strip()
 live.verify_provider(secret,initial=False)
 del secret
 need(g.duration.checked_probe(m.ROUTE+"/payment",401,True,"POST","{}") is not None,"Owner authentication check failed")
 before={k:trusted(GROWTH/k) for k in ("growth-js","growth-page")}
 version=select_version(before)
 new={k:fetch(ASSETS,WEB+v[0],v[2]) for k,v in VERSIONS[version].items()}
 for k in before:need(public_probe(g,k)==before[k],"Current public website differs: "+k)
 with tempfile.TemporaryDirectory(prefix="teyza-selling-check-",dir="/root") as tmp:
  js=Path(tmp)/"growth.mjs";js.write_bytes(new["growth-js"])
  node=m.root_path(Path("/proc")/pid/"exe")
  m.command([node,"--check",js])
 sql=fetch(ASSETS,SQL,SQL_PIN)
 report=run_sql(m,sql,False)
 print("SELLING CLEARANCE PREVIEW (ROLLED BACK):",json.dumps(report,sort_keys=True),flush=True)
 print("PASS: Existing live Paystack, exact website version, history, owner authentication and future-admission timer",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no new selling clearance, admission, payment or subscription persisted.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-selling-self-checkout-backup-",dir="/root"))
 for k,raw in before.items():m.write_private(backup/k,raw)
 m.write_private(backup/"previous-admission.json",trusted(live.ADMISSION))
 changed=[]
 try:
  need(g.duration.verified_live()==pid and m.public_baseline()==baseline and address.health(g)==before_policy,"Concurrent production change")
  for k in ("growth-js","growth-page"):
   path=GROWTH/k;need(trusted(path)==before[k],"Concurrent website change: "+k)
   if before[k]!=new[k]:
    m.atomic_public(path,new[k],0o644);changed.append(k)
  for k in new:need(public_probe(g,k)==new[k],"Updated checkout asset not served: "+k)
  need(g.duration.verified_live()==pid and address.health(g)==before_policy,"Payment state changed during website update")
 except BaseException:
  for k in reversed(changed):
   path=GROWTH/k;need(trusted(path)==new[k],"Concurrent website update; inspect backup")
   m.atomic_public(path,before[k],0o644)
  print("PREVIOUS WEBSITE RESTORED. Backup:",backup,flush=True);raise
 # From here do not undo admission after an owner may have started checkout.
 # Insert only previously missing independently reconciled selling clearance.
 report=run_sql(m,sql,True)
 calculated=live.policy(json.loads(m.psql(live.POLICY_SQL)))
 after=live.policy(selling_policy(before_policy,calculated))
 need(address.health(g)==before_policy,"Concurrent admission change; existing checkout preserved")
 if after!=before_policy:m.atomic_public(live.ADMISSION,(json.dumps(after,sort_keys=True)+"\n").encode(),0o644)
 need(address.health(g)==after and g.duration.verified_live()==pid,"Live admission verification failed; inspect status without rerunning charges")
 need(m.public_baseline()==baseline,"Existing public route changed")
 for k in new:need(public_probe(g,k)==new[k],"Updated checkout asset changed")
 print("SELLING CLEARANCE CATCH-UP:",json.dumps(report,sort_keys=True),flush=True)
 print("LIVE R99 SELLING CHECKOUT ELIGIBLE:",len(after["sell"]),flush=True)
 print("EXISTING ADVERTISING ADMISSION UNCHANGED:",len(after["advertise"]),flush=True)
 print("DIRECT R99 SELLING CHECKOUT INSTALLED. No charges initiated. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 address,commercial,g=load()
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(address,commercial,g,args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
