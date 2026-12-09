#!/usr/bin/env python3
"""Install the requested business correspondence release on the existing Admin."""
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
ASSETS="53742b711b4c2138e6200da4b9fe15625862381d"
PINS={
 "requested-introduction-email.js":"753df19630baa6a38b3153cf92ccdc2a858322b2",
 "business-mail-final.sql":"8f34f0ffdd48465ec0ec697d440a1b97b13d3379",
 "business-mail-final-route.cjs":"8dc041f24f15125552f62b14eb821d59057a054a",
 "business-mail-final-ui.js":"1f4b323977bc46d48e99d32fe9291a4620cec388",
 "introduction-pilot-route.cjs":"3ba9b2e241ce227b3931cf40c9e04c862a30902d",
 "introduction-pilot-ui.js":"676c36237ea3d1d7c8b3bf1a01b00c586fd31e5c",
 "first-introduction-email.js":"aa5a1d816e9f932fb14875a43dfcb6453748bf2f",
}
STATE="to_regprocedure('teyza.business_mail_state(bytea,text,text)')"
QUEUE="to_regprocedure('teyza.business_mail_queue(bytea,text,text,jsonb,text,text,text,boolean)')"
CONTROL="to_regclass('teyza.business_mail_control')"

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
 old=assets["introduction-pilot-ui.js"];new=assets["business-mail-final-ui.js"]
 need(raw.count(assets["first-introduction-email.js"])==1,"Installed introduction template differs")
 if raw.count(new)==1 and old not in raw:return raw
 need(raw.count(old)==1 and new not in raw,"Installed pilot composer differs")
 return raw.replace(old,new,1)
def install(root,loc,previous,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 need(m.output(["systemctl","is-active","teyza-mail-live.service"])=="active","Existing mail worker is inactive")
 assets={k:fetch(ASSETS,"services/teyza-staff-campaigns/"+k,v) for k,v in PINS.items()}
 gw=loc.STAFF/"gateway.cjs";gateway=loc.trusted(gw)
 need(gateway.count(previous.QUEUE_NEW)==1 and gateway.count(previous.DIRECTORY_NEW)==1,"Existing acquisition gateway differs")
 plan={};routes={}
 path=loc.STAFF/"voucher-save-send-route.cjs";raw=loc.trusted(path)
 new=assets["business-mail-final-route.cjs"]
 need(raw in (assets["introduction-pilot-route.cjs"],new),"Existing introduction route differs")
 plan[path]=(raw,new,path.stat())
 need(loc.trusted(loc.STAFF/"first-introduction-email.js")==assets["first-introduction-email.js"],"Existing introduction template differs")
 path=loc.STAFF/"requested-introduction-email.js";raw=loc.trusted(path) if os.path.lexists(path) else None
 new=assets[path.name]
 need(raw in (None,new),"Existing first-introduction template differs")
 plan[path]=(raw,new,gw.stat() if raw is None else path.stat())
 for key,(name,route) in loc.BUNDLES.items():
  path=loc.STAFF/name
  if key!="v5" and not os.path.lexists(path):continue
  raw=loc.trusted(path);need(g.checked_admin_probe(route,200)==raw,"Existing Admin asset differs")
  plan[path]=(raw,candidate(raw,assets),path.stat());routes[path]=route
 pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
 need(pid.isdigit() and int(pid)>1,"Staff service inactive")
 node=m.root_path(Path("/proc")/pid/"exe")
 for i,(_,(_,data,_)) in enumerate(plan.items()):
  js=root/(str(i)+".cjs");js.write_bytes(data);m.command([node,"--check",js])
 index=loc.STAFF/"index.html";html=loc.trusted(index)
 need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs")
 revised=html
 for old,new in {
  "Review first introductions in Business Acquisition. Direct sending is restricted to the approved internal pilot.":"Review first introductions in Business Acquisition. Send only individual correspondence requested by the recipient.",
  "Open a contact to review the first introduction and approved mailbox test.":"Open a contact to review the first introduction or reply to an actual business request.",
  "Review each first introduction. The existing mailbox worker handles the approved internal test.":"Review the personalized reply to an actual business request. The existing mailbox worker records the result.",
  "First business introductions":"Business introductions and correspondence",
  "The Send button is enabled only for the approved internal pilot.":"The Send button is enabled only for individually requested correspondence.",
 }.items():revised=revised.replace(old.encode(),new.encode())
 plan[index]=(html,revised,index.stat());routes[index]="/admin/"
 required=["teyza.mail_v6_staff(bytea,text,jsonb)","teyza.mail_v6_claim()","teyza.mail_v6_allowed(uuid)","teyza.mail_v6_finish(uuid,text,text,text)"]
 need(m.psql("SELECT ("+" AND ".join("to_regprocedure('"+p+"') IS NOT NULL" for p in required)+")::int")=="1","Existing mail worker functions missing")
 need(m.psql("SELECT (to_regclass('teyza.mailbox_correspondence_sent') IS NOT NULL AND to_regclass('teyza.mail_v6_policy') IS NOT NULL)::int")=="1","Required mail schema missing")
 marker=PINS["business-mail-final.sql"]
 absent=m.psql("SELECT ("+STATE+" IS NULL AND "+QUEUE+" IS NULL AND "+CONTROL+" IS NULL)::int")=="1"
 sql=assets["business-mail-final.sql"]
 need(sql.endswith(b"COMMIT;\n") and sql.count(b"COMMIT;")==1,"Unexpected migration boundary")
 if absent:
  m.command(m.PSQL+["-w","-f","-"],data=sql.replace(b"COMMIT;",b"ROLLBACK;"),timeout=60)
 else:
  need(m.psql("SELECT obj_description("+STATE+",'pg_proc')")==marker and m.psql("SELECT ("+QUEUE+" IS NOT NULL AND "+CONTROL+" IS NOT NULL)::int")=="1","Unexpected correspondence schema")
 need(m.psql("SELECT (NOT EXISTS(SELECT 1 FROM teyza.mail_v6_jobs WHERE status IN ('queued','attempting')))::int")=="1","Reconcile existing pending email jobs first")
 print("PASS: Existing mail worker, Admin source anchors, JavaScript and requested correspondence schema preflight",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no email, policy or production asset changed.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-business-mail-backup-",dir="/root"))
 for i,(path,(old,_,_)) in enumerate(plan.items()):
  if old is not None:m.write_private(backup/str(i),old)
 m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
 if absent:
  migration=sql.replace(b"COMMIT;",("COMMENT ON FUNCTION teyza.business_mail_state(bytea,text,text) IS '"+marker+"';\nCOMMIT;").encode())
  m.command(m.PSQL+["-w","-f","-"],data=migration,timeout=60)
 else:
  m.command(m.PSQL+["-w","-f","-"],data=b"UPDATE teyza.business_mail_control SET enabled=false WHERE singleton;\n",timeout=60)
 changed=[]
 try:
  for path,(old,new,meta) in plan.items():
   if old==new:continue
   need((loc.trusted(path) if os.path.lexists(path) else None)==old,"Concurrent source change: "+path.name)
   g.atomic(path,new,meta);changed.append(path)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
  g.wait_staff()
  for path,route in routes.items():need(g.checked_admin_probe(route,200)==plan[path][1],"New introduction asset is not served")
  g.checked_admin_probe("/admin/communications/queue",401,post=True)
  need(m.psql("SELECT obj_description("+STATE+",'pg_proc')")==marker,"Correspondence schema not verified")
  need(m.output(["systemctl","is-active","teyza-mail-live.service"])=="active","Existing mail worker is inactive")
  m.command(m.PSQL+["-w","-f","-"],data=b"BEGIN; UPDATE teyza.mail_v6_policy SET enabled=false WHERE singleton; UPDATE teyza.business_mail_control SET enabled=true WHERE singleton; COMMIT;\n",timeout=60)
  need(m.psql("SELECT (enabled)::int FROM teyza.business_mail_control WHERE singleton")=="1","Requested correspondence activation failed")
 except BaseException:
  m.command(m.PSQL+["-w","-f","-"],data=b"UPDATE teyza.business_mail_control SET enabled=false WHERE singleton;\n",timeout=60)
  for path in reversed(changed):
   old,new,meta=plan[path];need(loc.trusted(path)==new,"Concurrent change during rollback: "+str(backup))
   if old is None:path.unlink()
   else:g.atomic(path,old,meta)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  print("PREVIOUS ADMIN ASSETS RESTORED; new correspondence disabled and history retained. Backup:",backup,flush=True);raise
 print("BUSINESS CORRESPONDENCE ENABLED. Old internal pilot closed. No external email was sent. Backup:",backup,flush=True)
def main():
 parser=argparse.ArgumentParser();parser.add_argument("operation",choices=["preflight","install"]);args=parser.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized VPS root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-business-mail-",dir="/root") as tmp:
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
