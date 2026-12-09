#!/usr/bin/env python3
"""Install the first-introduction composer and existing mailbox pilot adapter."""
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
ASSETS="76299d467376dd6ba4a31a05f25a2ba2dca747e5"
PINS={
 "first-introduction-email.js":"aa5a1d816e9f932fb14875a43dfcb6453748bf2f",
 "introduction-pilot.sql":"2c60293e82267f155e40862ea3efa83eee1719d8",
 "introduction-pilot-route.cjs":"3ba9b2e241ce227b3931cf40c9e04c862a30902d",
 "introduction-pilot-ui.js":"676c36237ea3d1d7c8b3bf1a01b00c586fd31e5c",
 "mailbox-correspondence-route.cjs":"bf308088356f6937e169d01cfbcbc2bad9f10f09",
 "mailbox-correspondence-ui.js":"81c7955af4a75a3822adcd2059365040e9db1fd9",
 "voucher-email-v2.js":"8fd9d06595eebc3145e17552340c1e8916d7428c",
}
STATE="to_regprocedure('teyza.introduction_pilot_state(bytea,text,text)')"
QUEUE="to_regprocedure('teyza.introduction_pilot_queue(bytea,text,text,jsonb,text,text,boolean)')"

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
 old_ui=assets["mailbox-correspondence-ui.js"];new_ui=assets["introduction-pilot-ui.js"]
 old_template=assets["voucher-email-v2.js"].replace(
  b"your included voucher is redeemed",b"your issued voucher is redeemed").replace(
  b"Use your included voucher and complete business verification.",
  b"Contact our team to request your voucher reference and complete business verification.")
 new_template=b"// Teyza Staff email composer.\n"+assets["first-introduction-email.js"]+b"\nfunction teyzaVoucherDrafts(state){return teyzaFirstIntroduction(state);}\n"
 if raw.count(new_ui)==1 and raw.count(new_template)==1 and old_ui not in raw and old_template not in raw:return raw
 need(raw.count(old_ui)==1 and raw.count(old_template)==1 and new_ui not in raw and new_template not in raw,
      "Installed mailbox composer or template differs")
 return raw.replace(old_ui,new_ui,1).replace(old_template,new_template,1)
def install(root,loc,previous,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 need(m.output(["systemctl","is-active","teyza-mail-live.service"])=="active","Existing mail worker is inactive")
 assets={k:fetch(ASSETS,"services/teyza-staff-campaigns/"+k,v) for k,v in PINS.items()}
 gw=loc.STAFF/"gateway.cjs";gateway=loc.trusted(gw)
 need(gateway.count(previous.QUEUE_NEW)==1 and gateway.count(previous.DIRECTORY_NEW)==1,"Existing acquisition gateway differs")
 plan={};routes={}
 path=loc.STAFF/"voucher-save-send-route.cjs";raw=loc.trusted(path)
 new=assets["introduction-pilot-route.cjs"]
 need(raw in (assets["mailbox-correspondence-route.cjs"],new),"Existing mailbox route differs")
 plan[path]=(raw,new,path.stat())
 path=loc.STAFF/"first-introduction-email.js";raw=loc.trusted(path) if os.path.lexists(path) else None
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
  "Send voucher introductions in Business Acquisition to businesses with recorded permission.":"Review first introductions in Business Acquisition. Direct sending is restricted to the approved internal pilot.",
  "Open a contact and send a voucher introduction via Zoho Campaigns.":"Open a contact to review the first introduction and approved mailbox test.",
  "Use Business Acquisition to review each introduction and send it via Zoho Campaigns to a business with recorded email permission.":"Review each first introduction. The existing mailbox worker handles the approved internal test.",
  "Voucher introductions via Zoho Campaigns":"First business introductions",
  "Send individual voucher introductions in Business Acquisition. Check confirmed sending and bounces in Zoho Campaigns.":"Review first introductions in Business Acquisition. Check the existing mailbox for sending and replies.",
  "Click Send to submit the email to Zoho Campaigns. Recorded permission is checked on the server.":"The Send button is enabled only for the approved internal pilot.",
 }.items():revised=revised.replace(old.encode(),new.encode())
 plan[index]=(html,revised,index.stat());routes[index]="/admin/"
 required=["teyza.mail_v6_staff(bytea,text,jsonb)","teyza.mail_v6_claim()","teyza.mail_v6_allowed(uuid)","teyza.mail_v6_finish(uuid,text,text,text)"]
 need(m.psql("SELECT ("+" AND ".join("to_regprocedure('"+p+"') IS NOT NULL" for p in required)+")::int")=="1","Existing mail worker functions missing")
 need(m.psql("SELECT (to_regclass('teyza.mailbox_correspondence_sent') IS NOT NULL AND to_regclass('teyza.mail_v6_policy') IS NOT NULL)::int")=="1","Required mail schema missing")
 marker=PINS["introduction-pilot.sql"]
 absent=m.psql("SELECT ("+STATE+" IS NULL AND "+QUEUE+" IS NULL)::int")=="1"
 sql=assets["introduction-pilot.sql"]
 need(sql.endswith(b"COMMIT;\n") and sql.count(b"COMMIT;")==1,"Unexpected migration boundary")
 if absent:
  m.command(m.PSQL+["-w","-f","-"],data=sql.replace(b"COMMIT;",b"ROLLBACK;"),timeout=60)
 else:
  need(m.psql("SELECT obj_description("+STATE+",'pg_proc')")==marker and m.psql("SELECT ("+QUEUE+" IS NOT NULL)::int")=="1","Unexpected introduction schema")
 print("PASS: Existing mail worker, Admin sources, JavaScript and pilot schema preflight",flush=True)
 print("Existing approved pilot enabled:",m.psql("SELECT coalesce((SELECT enabled::text FROM teyza.mail_v6_policy WHERE singleton),'false')"),flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no email, policy or production asset changed.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-introduction-pilot-backup-",dir="/root"))
 for i,(path,(old,_,_)) in enumerate(plan.items()):
  if old is not None:m.write_private(backup/str(i),old)
 m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
 if absent:
  migration=sql.replace(b"COMMIT;",("COMMENT ON FUNCTION teyza.introduction_pilot_state(bytea,text,text) IS '"+marker+"';\nCOMMIT;").encode())
  m.command(m.PSQL+["-w","-f","-"],data=migration,timeout=60)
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
  need(m.psql("SELECT obj_description("+STATE+",'pg_proc')")==marker,"Introduction schema not verified")
  need(m.output(["systemctl","is-active","teyza-mail-live.service"])=="active","Existing mail worker is inactive")
 except BaseException:
  for path in reversed(changed):
   old,new,meta=plan[path];need(loc.trusted(path)==new,"Concurrent change during rollback: "+str(backup))
   if old is None:path.unlink()
   else:g.atomic(path,old,meta)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  print("PREVIOUS ADMIN ASSETS RESTORED; additive pilot functions retained. Backup:",backup,flush=True);raise
 print("FIRST INTRODUCTION PILOT INSTALLED. No external email was sent. Backup:",backup,flush=True)
def main():
 parser=argparse.ArgumentParser();parser.add_argument("operation",choices=["preflight","install"]);args=parser.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized VPS root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-introduction-pilot-",dir="/root") as tmp:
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
