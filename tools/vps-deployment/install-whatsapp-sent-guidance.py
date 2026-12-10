#!/usr/bin/env python3
"""Install only the reviewed manual WhatsApp recording helper."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

BASE="820bd083a8bdc08d58b4d8b0a347aebf9ab8942f"
BASE_PIN="5055f3a33cfebf6ac5630c1397a6bc68648eead7"
ASSET="e9a9854c64204c9b638cb466b7da851119076202"
OLD_PIN="fa4756a2e78e882b1af1d210dbd7acbf07a01b6f"
NEW_PIN="ace320b54d8807a0c2a33c2cc79de2979c1a614d"
HELPER="services/teyza-staff-campaigns/whatsapp-manual-ui.js"

def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def fetch(commit,path,pin):
 raw=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+path],timeout=50)
 need(blob(raw)==pin,"Pinned source differs: "+path)
 return raw
def module(root,name,raw):
 p=root/(name+".py");p.write_bytes(raw)
 spec=importlib.util.spec_from_file_location(name,p)
 obj=importlib.util.module_from_spec(spec);spec.loader.exec_module(obj);return obj
def candidate(raw,old,new):
 if raw.count(new)==1 and old not in raw:return raw
 need(raw.count(old)==1 and new not in raw,"Unexpected deployed WhatsApp helper; no update applied")
 return raw.replace(old,new,1)
def install(root,acq,prior,save,loc,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 old=fetch(BASE,HELPER,OLD_PIN);new=fetch(ASSET,HELPER,NEW_PIN)
 gw=loc.trusted(loc.STAFF/"gateway.cjs")
 need(acq.gateway_candidate(gw,save)==gw,"Acquisition status gateway must be installed first")
 sql=fetch(acq.ASSETS,"services/teyza-staff-campaigns/acquisition-channel-status.sql",acq.PINS["acquisition-channel-status.sql"])
 need(acq.schema_exists(m),"Acquisition status function missing")
 acq.verify_schema(m,sql)
 need(m.psql("SELECT (to_regprocedure('teyza.nbc_ops_v5(bytea,text,text,jsonb)') IS NOT NULL AND to_regclass('teyza.nbc_operations_events') IS NOT NULL)::int")=="1","Existing WhatsApp activity ledger unavailable")
 plan={}
 for key,(name,route) in loc.BUNDLES.items():
  path=loc.STAFF/name
  if key!="v5" and not os.path.lexists(path):continue
  raw=loc.trusted(path)
  need(raw.count(acq.ROW_NEW)==1,"Acquisition row status helper not installed")
  need(g.checked_admin_probe(route,200)==raw,"Existing Admin asset differs")
  prior.official_probe(route,raw)
  plan[path]=(raw,candidate(raw,old,new),path.stat(),route)
 html=loc.trusted(loc.STAFF/"index.html")
 need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs")
 prior.official_probe("/admin/",html)
 pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
 need(pid.isdigit() and int(pid)>1,"Staff service inactive")
 node=m.root_path(Path("/proc")/pid/"exe")
 for i,(_,(_,data,_,_)) in enumerate(plan.items()):
  js=root/(str(i)+".cjs");js.write_bytes(data);m.command([node,"--check",js])
 print("PASS: Exact WhatsApp helper, acquisition status, existing ledgers and Admin syntax",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no production assets or records changed.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-whatsapp-sent-guidance-backup-",dir="/root"))
 for i,(path,(before,_,_,_)) in enumerate(plan.items()):m.write_private(backup/str(i),before)
 m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
 changed=[]
 try:
  for path,(before,after,meta,_) in plan.items():
   if before==after:continue
   need(loc.trusted(path)==before,"Concurrent source change: "+path.name)
   g.atomic(path,after,meta);changed.append(path)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
  g.wait_staff()
  for path,(_,after,_,route) in plan.items():
   need(loc.trusted(path)==after and g.checked_admin_probe(route,200)==after,"Updated WhatsApp helper not served")
   prior.official_probe(route,after)
  need(g.checked_admin_probe("/admin/",200)==html,"Unexpected Admin page change")
  prior.official_probe("/admin/",html)
  g.checked_admin_probe("/admin/directory/search",401,post=True)
  g.checked_admin_probe("/admin/communications/queue",401,post=True)
 except BaseException:
  for path in reversed(changed):
   before,after,meta,_=plan[path];need(loc.trusted(path)==after,"Concurrent source change during rollback")
   g.atomic(path,before,meta)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  print("PREVIOUS ADMIN ASSETS RESTORED. Backup:",backup,flush=True);raise
 print("WHATSAPP SENT GUIDANCE INSTALLED. Official Admin verified. No messages or activity records created. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized VPS root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-whatsapp-guidance-",dir="/root") as tmp:
  root=Path(tmp)
  acq=module(root,"acquisition",fetch(BASE,"tools/vps-deployment/install-acquisition-channel-status.py",BASE_PIN))
  prior=module(root,"communications",fetch(acq.BASE,"tools/vps-deployment/install-admin-communications-format.py",acq.BASE_PIN))
  save=module(root,"save_send",fetch(prior.BASE,"tools/vps-deployment/install-voucher-save-send.py",prior.BASE_PIN))
  base=module(root,"campaigns",fetch(save.BASE_COMMIT,"tools/vps-deployment/install-voucher-campaigns.py",save.BASE_PIN))
  loc=module(root,"location",fetch(base.LOCATION_COMMIT,"tools/vps-deployment/install-signup-location-reuse.py",base.LOCATION_PIN))
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(root,acq,prior,save,loc,args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
