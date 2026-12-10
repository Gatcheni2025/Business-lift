#!/usr/bin/env python3
"""Repair worker DB binding; leave messages, credentials, schema and policies intact."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

RELEASE="07deab717513c59179fc74c8f23bf3d4a606b545"
MODULE="zoho-dashboard-worker-binding.cjs"
MODULE_PIN="6351d3e9db131da236f6c5f6c2fd73ccfc12ae2e"
PREVIOUS="1999913e6bd7e71281afab856a7e16163dd4a4e0"
PREVIOUS_PIN="019045db80d95fcbdb091ce63edd7b975055bb2c"
OLD_BIND=b"const dual=require('./zoho-dashboard-transport.cjs').transport({zoho:inbox,brevo:mail,value:(...args)=>value(...args),log:m=>console.error(m)});"
NEW_BIND=b"const dual=require('./zoho-dashboard-transport.cjs').bindWorker({zoho:inbox,brevo:mail,connect:()=>pool.connect(),log:m=>console.error(m)});"
OLD_SEND=b"await dual.sendBusiness(job,a)"
NEW_SEND=b"await dual.forBusiness(value).sendBusiness(job,a)"
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def candidate(m,raw):
 need(b"pool.connect(" in raw,"Existing database client acquisition differs")
 need(b"const value=async(sql,args=[])=>{const {rows}=await db.query(sql,args)" in raw,"Existing business query helper differs")
 need(raw.count(b".then(()=>dual.runTest())")==1,"Existing scheduled test anchor differs")
 return m.replace(m.replace(raw,OLD_BIND,NEW_BIND),OLD_SEND,NEW_SEND)
def load_previous(folder):
 name="install-zoho-self-test.py"
 raw=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+PREVIOUS+"/tools/vps-deployment/"+name],timeout=50)
 need(blob(raw)==PREVIOUS_PIN,"Pinned self-test installer differs")
 p=Path(folder)/name;p.write_bytes(raw)
 spec=importlib.util.spec_from_file_location("selftest",p);s=importlib.util.module_from_spec(spec);spec.loader.exec_module(s);return s
def pending(m):
 s=m.psql("SELECT jsonb_build_object('queued',count(*) FILTER(WHERE status='queued'),'attempting',count(*) FILTER(WHERE status='attempting'),'unconfirmed',count(*) FILTER(WHERE status='unconfirmed')) FROM teyza.zoho_dashboard_test_jobs;")
 data=json.loads(s);print("INTERNAL TEST INVENTORY:",json.dumps(data,sort_keys=True),flush=True)
 need(data["attempting"]==0,"Existing attempting test requires reconciliation; no records reset")
 return data
def deploy(m,z,s,patch,apply):
 need(m.show("WorkingDirectory")==str(m.ROOT),"Unexpected Admin installation")
 m.wait();m.active(m.MAIL_UNIT)
 need(m.mail_show("WorkingDirectory")==str(m.MAIL_ROOT) and m.mail_show("User")==m.mail_show("Group")=="teyza_mail_live" and str(m.NEW_WORKER) in m.mail_show("ExecStart"),"Unexpected mail installation")
 pid=m.mail_show("MainPID");need(pid.isdigit() and int(pid)>1,"Mail worker inactive")
 node=Path("/proc",pid,"exe").resolve(strict=True);m.trusted(node)
 need(m.run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
 m.verify_credential_bindings(True);m.verify_grants()
 need(m.trusted(m.PROVIDER)==m.fetch(m.ASSET,m.PROVIDER.name,m.PINS[m.PROVIDER.name]),"Unexpected Brevo provider")
 old_worker=m.trusted(m.OLD_WORKER);prior_worker=patch.candidate(m,old_worker,m.worker_candidate(old_worker))
 revised_worker=candidate(m,prior_worker)
 old_module=m.fetch(s.RELEASE,"zoho-dashboard-self-test-transport.cjs",s.PINS["zoho-dashboard-self-test-transport.cjs"])
 revised_module=m.fetch(RELEASE,MODULE,MODULE_PIN)
 sql=m.fetch(z.RELEASE,"business-mail-zoho-dashboard.sql",z.PINS["business-mail-zoho-dashboard.sql"])
 need(s.schema_state(m,z,sql),"Existing self-address test schema not installed")
 route=m.ROOT/"voucher-save-send-route.cjs"
 need(m.trusted(route)==m.fetch(s.RELEASE,"business-mail-zoho-self-test-route.cjs",s.PINS["business-mail-zoho-self-test-route.cjs"]),"Unexpected current correspondence route")
 module=m.MAIL_ROOT/"zoho-dashboard-transport.cjs"
 raw_worker=m.trusted(m.NEW_WORKER);raw_module=m.trusted(module)
 need((raw_worker,raw_module) in ((prior_worker,old_module),(revised_worker,revised_module)),"Unknown or mixed mail worker release")
 m.inventory();pending(m)
 plan={m.NEW_WORKER:(raw_worker,revised_worker,m.NEW_WORKER.stat()),module:(raw_module,revised_module,module.stat())}
 with tempfile.TemporaryDirectory(prefix="teyza-zoho-binding-check-",dir="/root") as folder:
  for i,(_,after,_) in enumerate(plan.values()):
   p=Path(folder)/(str(i)+".cjs");p.write_bytes(after);m.run([node,"--check",p])
 # Real worker check runs its existing read-only provider/database checks.
 m.transient_check(node,m.NEW_WORKER,True)
 print("PASS: pinned mail worker, original pool and query helper, restricted roles, existing schema and new JavaScript.",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no persistent changes or emails.",flush=True);return
 if all(before==after for before,after,_ in plan.values()):
  print("ZOHO WORKER DB BINDING ALREADY UPDATED.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-zoho-binding-backup-",dir="/root"))
 for i,(p,(before,_,_)) in enumerate(plan.items()):(backup/str(i)).write_bytes(before)
 (backup/"paths.json").write_text(json.dumps([str(p) for p in plan]))
 print("PRIVATE RECOVERY BACKUP:",backup,flush=True)
 changed=[];stopped=False
 try:
  m.run(["systemctl","stop",m.MAIL_UNIT],90);stopped=True
  need(m.mail_show("ActiveState")=="inactive","Mail worker did not stop")
  m.inventory();pending(m)
  need(s.schema_state(m,z,sql),"Concurrent schema change")
  for p,(before,after,meta) in plan.items():
   need(m.trusted(p)==before,"Concurrent file change")
   m.atomic(p,after,meta);changed.append(p)
  m.transient_check(node,m.NEW_WORKER,True)
  m.run(["systemctl","start",m.MAIL_UNIT],90);stopped=False;time.sleep(3);m.active(m.MAIL_UNIT)
  for p,(_,after,_) in plan.items():need(m.trusted(p)==after,"Installed source differs")
  m.verify_credential_bindings(True);m.active(m.UNIT)
 except BaseException:
  if not stopped:m.run(["systemctl","stop",m.MAIL_UNIT],90)
  for p in reversed(changed):
   before,after,meta=plan[p];need(m.trusted(p)==after,"Concurrent file change; inspect backup")
   m.atomic(p,before,meta)
  m.run(["systemctl","start",m.MAIL_UNIT],90);m.active(m.MAIL_UNIT)
  print("PREVIOUS WORKER RESTORED; no test records reset. Backup:",backup,flush=True);raise
 print("ZOHO WORKER DB BINDING UPDATED. Existing queue and permissions retained. Running worker may process still-authorized queued jobs normally. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);a=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  with tempfile.TemporaryDirectory(prefix="teyza-zoho-binding-helper-",dir="/root") as folder:
   s=load_previous(folder);z=s.load_previous(folder)
   m=z.load_helper(folder,"brevo");patch=z.load_helper(folder,"worker")
   deploy(m,z,s,patch,a.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
