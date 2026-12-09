#!/usr/bin/env python3
"""Install manual email tracking and the updated permitted voucher draft without mail policy changes."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

BASE="60e2ea924b70079f7102be97df6075d276ddb181"
BASE_PIN="8bdaba30bbee7477f871bdaa3a033beff095772f"
ASSETS="fae8c769deafc36a18a778e239e8ac5ffb90c093"
PINS={
 "business-mail-voucher-copy-route.cjs":"74b1d2535790e5fd1d8fbe9baa8ce9cdaa71b805",
 "business-introduction-email.js":"21b23d0800ca688913b6bba00c110be30a5376ec",
 "business-mail-manual-route.cjs":"813df0888ac2dcdec89e7bb563b82177b59cc46c",
 "business-mail-manual-ui.js":"c5a7512c34e21873fd5cd417c730f02596676bda",
 "business-mail-final-route.cjs":"8dc041f24f15125552f62b14eb821d59057a054a",
 "business-mail-final-ui.js":"1f4b323977bc46d48e99d32fe9291a4620cec388",
}

def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(data):
 return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()
def fetch(commit,path,pin):
 data=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+path],timeout=50)
 need(blob(data)==pin,"Source verification failed: "+path);return data
def module(root,name,data):
 p=root/(name+".py");p.write_bytes(data)
 spec=importlib.util.spec_from_file_location(name,p)
 obj=importlib.util.module_from_spec(spec);spec.loader.exec_module(obj);return obj
def candidate(raw,assets):
 old=assets["business-mail-final-ui.js"];new=assets["business-mail-manual-ui.js"]
 if raw.count(new)==1 and old not in raw:return raw
 need(raw.count(old)==1 and new not in raw,"Installed correspondence composer differs")
 return raw.replace(old,new,1)
def install(root,loc,previous,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 assets={k:fetch(ASSETS,"services/teyza-staff-campaigns/"+k,v) for k,v in PINS.items()}
 gateway=loc.trusted(loc.STAFF/"gateway.cjs")
 need(gateway.count(previous.QUEUE_NEW)==1 and gateway.count(previous.DIRECTORY_NEW)==1,"Existing acquisition gateway differs")
 plan={};routes={}
 path=loc.STAFF/"voucher-save-send-route.cjs";raw=loc.trusted(path)
 new=assets["business-mail-voucher-copy-route.cjs"]
 need(raw in (assets["business-mail-final-route.cjs"],assets["business-mail-manual-route.cjs"],new),"Existing correspondence route differs")
 plan[path]=(raw,new,path.stat())
 path=loc.STAFF/"business-introduction-email.js"
 raw=loc.trusted(path) if os.path.lexists(path) else None
 new=assets[path.name]
 need(raw is None or raw==new or blob(raw)=="0a33380683ade281f08fa763037ea76e30b15b2b","Existing welcome offer template differs")
 plan[path]=(raw,new,path.stat() if raw is not None else (loc.STAFF/"gateway.cjs").stat())
 for key,(name,route) in loc.BUNDLES.items():
  path=loc.STAFF/name
  if key!="v5" and not os.path.lexists(path):continue
  raw=loc.trusted(path);need(g.checked_admin_probe(route,200)==raw,"Existing Admin asset differs")
  plan[path]=(raw,candidate(raw,assets),path.stat());routes[path]=route
 html=loc.trusted(loc.STAFF/"index.html")
 need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs")
 pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
 need(pid.isdigit() and int(pid)>1,"Staff service inactive")
 node=m.root_path(Path("/proc")/pid/"exe")
 for i,(_,(_,data,_)) in enumerate(plan.items()):
  js=root/(str(i)+".cjs");js.write_bytes(data);m.command([node,"--check",js])
 need(m.psql("SELECT (to_regclass('teyza.mailbox_correspondence_sent') IS NOT NULL AND to_regprocedure('teyza.mailbox_correspondence_record(bytea,text,text,jsonb,text,boolean)') IS NOT NULL AND to_regprocedure('teyza.business_mail_state(bytea,text,text)') IS NOT NULL AND to_regprocedure('teyza.business_mail_queue(bytea,text,text,jsonb,text,text,text,boolean)') IS NOT NULL AND to_regprocedure('teyza.voucher_campaign_state(bytea,text,text)') IS NOT NULL AND has_function_privilege('teyza_staff_app','teyza.voucher_campaign_state(bytea,text,text)','EXECUTE'))::int")=="1","Existing manual ledger or correspondence functions missing")
 print("PASS: Existing Admin sources, JavaScript and manual ledger",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no production assets, email or policies changed.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-manual-email-backup-",dir="/root"))
 for i,(path,(old,_,_)) in enumerate(plan.items()):
  if old is not None:m.write_private(backup/str(i),old)
 m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
 changed=[]
 try:
  for path,(old,new,meta) in plan.items():
   if old==new:continue
   need((loc.trusted(path) if os.path.lexists(path) else None)==old,"Concurrent source change: "+path.name)
   g.atomic(path,new,meta);changed.append(path)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
  g.wait_staff()
  for path,route in routes.items():need(g.checked_admin_probe(route,200)==plan[path][1],"Manual tracking UI not served")
  need(g.checked_admin_probe("/admin/",200)==html,"Unexpected Admin page change")
  g.checked_admin_probe("/admin/communications/queue",401,post=True)
 except BaseException:
  for path in reversed(changed):
   old,new,meta=plan[path];need(loc.trusted(path)==new,"Concurrent change during rollback: "+str(backup))
   if old is None:path.unlink()
   else:g.atomic(path,old,meta)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  print("PREVIOUS ADMIN ASSETS RESTORED. Backup:",backup,flush=True);raise
 print("MANUAL EMAIL TRACKING AND VOUCHER DRAFT INSTALLED. No emails sent or policies changed. Backup:",backup,flush=True)
def main():
 parser=argparse.ArgumentParser();parser.add_argument("operation",choices=["preflight","install"]);args=parser.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized VPS root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-manual-email-",dir="/root") as tmp:
  root=Path(tmp)
  prior=module(root,"save_send",fetch(BASE,"tools/vps-deployment/install-voucher-save-send.py",BASE_PIN))
  base=module(root,"campaigns",fetch(prior.BASE_COMMIT,"tools/vps-deployment/install-voucher-campaigns.py",prior.BASE_PIN))
  loc=module(root,"location",fetch(base.LOCATION_COMMIT,"tools/vps-deployment/install-signup-location-reuse.py",base.LOCATION_PIN))
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(root,loc,prior,args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
