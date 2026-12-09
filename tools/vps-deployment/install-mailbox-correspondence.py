#!/usr/bin/env python3
"""Install record-only support-mailbox tracking on the existing Save & Send release."""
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
ASSETS="b38c687e70116ac4b89c0cfd74852c86f7587307"
PINS={
 "mailbox-correspondence.sql":"a849b0de436cba5b7b8dbaee14c8c056caa24821",
 "mailbox-correspondence-route.cjs":"bf308088356f6937e169d01cfbcbc2bad9f10f09",
 "mailbox-correspondence-ui.js":"81c7955af4a75a3822adcd2059365040e9db1fd9",
 "voucher-save-send-ui.js":"e849f98b61a9a63e903d0d1e18261889a1ba5751",
 "voucher-save-send-route.cjs":"6dc3f34d27450091ab9c095e5268d915b4c689a8",
 "voucher-email-v2.js":"8fd9d06595eebc3145e17552340c1e8916d7428c",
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
 old=assets["voucher-save-send-ui.js"];new=assets["mailbox-correspondence-ui.js"]
 if raw.count(new)==1 and old not in raw:return raw
 need(raw.count(old)==1 and new not in raw,"Installed Save & Send composer differs")
 return raw.replace(old,new,1)
def install(root,loc,previous,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 assets={k:fetch(ASSETS,"services/teyza-staff-campaigns/"+k,v) for k,v in PINS.items()}
 gateway=loc.trusted(loc.STAFF/"gateway.cjs")
 need(gateway.count(previous.QUEUE_NEW)==1 and gateway.count(previous.DIRECTORY_NEW)==1,"Install the verified Save & Send release first")
 plan={};routes={}
 path=loc.STAFF/"voucher-save-send-route.cjs";raw=loc.trusted(path)
 new=assets["mailbox-correspondence-route.cjs"]
 need(raw in (assets["voucher-save-send-route.cjs"],new),"Unexpected installed acquisition route")
 plan[path]=(raw,new,path.stat())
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
 marker=PINS["mailbox-correspondence.sql"]
 table="to_regclass('teyza.mailbox_correspondence_sent')"
 absent=m.psql("SELECT ("+table+" IS NULL)::int")=="1"
 sql=assets["mailbox-correspondence.sql"]
 need(sql.endswith(b"COMMIT;\n") and sql.count(b"COMMIT;")==1,"Unexpected migration boundary")
 if absent:
  m.command(m.PSQL+["-w","-f","-"],data=sql.replace(b"COMMIT;",b"ROLLBACK;"),timeout=60)
 else:
  need(m.psql("SELECT obj_description("+table+",'pg_class')")==marker,"Unexpected mailbox ledger schema")
 print("PASS: Live source, JavaScript and mailbox ledger preflight",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no messages or production changes.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-mailbox-record-backup-",dir="/root"))
 for i,(path,(old,_,_)) in enumerate(plan.items()):m.write_private(backup/str(i),old)
 m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
 if absent:
  migration=sql.replace(b"COMMIT;",("COMMENT ON TABLE teyza.mailbox_correspondence_sent IS '"+marker+"';\nCOMMIT;").encode())
  m.command(m.PSQL+["-w","-f","-"],data=migration,timeout=60)
 changed=[]
 try:
  for path,(old,new,meta) in plan.items():
   if old==new:continue
   need(loc.trusted(path)==old,"Concurrent source change: "+path.name)
   g.atomic(path,new,meta);changed.append(path)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
  g.wait_staff()
  for path,route in routes.items():need(g.checked_admin_probe(route,200)==plan[path][1],"Mailbox recording UI not served")
  need(g.checked_admin_probe("/admin/",200)==html,"Unexpected Admin page change")
  g.checked_admin_probe("/admin/communications/queue",401,post=True)
  need(m.psql("SELECT obj_description("+table+",'pg_class')")==marker,"Ledger schema not verified")
 except BaseException:
  for path in reversed(changed):
   old,new,meta=plan[path];need(loc.trusted(path)==new,"Concurrent change during rollback: "+str(backup))
   g.atomic(path,old,meta)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  print("PREVIOUS ADMIN ASSETS RESTORED; mailbox ledger retained. Backup:",backup,flush=True);raise
 print("MAILBOX RECORDING INSTALLED. No external email was sent. Backup:",backup,flush=True)
def main():
 parser=argparse.ArgumentParser();parser.add_argument("operation",choices=["preflight","install"]);args=parser.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized VPS root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-mailbox-record-",dir="/root") as tmp:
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
