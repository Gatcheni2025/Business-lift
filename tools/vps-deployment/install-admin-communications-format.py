#!/usr/bin/env python3
"""Guarded Admin-only email/WhatsApp update: official sender, latest offer and manual tracking."""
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
OLD_ASSETS="9dd91970b8862591a6d96112ac37fbe822f09004"
OLD_PINS={
 "whatsapp-manual-ui.js":"2e7228ed4cec1ae4fab9082ca79c9e454f8f76c0",
 "business-mail-manual-ui.js":"c5a7512c34e21873fd5cd417c730f02596676bda",
 "business-mail-voucher-copy-route.cjs":"74b1d2535790e5fd1d8fbe9baa8ce9cdaa71b805",
 "business-introduction-email.js":"21b23d0800ca688913b6bba00c110be30a5376ec",
}
EMAIL_ASSETS="d519802b3ebc802976e10228c5100d8bd0843241"
EMAIL_UI_PIN="216db8226949244792b1541bae5586a228bbc8b7"
DEPLOYED_ASSETS="03398aad5cb185dc3cbfa573d475fe7830691e42"
DEPLOYED_PINS={
 "whatsapp-manual-ui.js":"4f6376563b2908537bf81f015166624ce7146f3b",
 "business-mail-manual-ui.js":"ac7a1a4c3740a5c632f7294a3c1f0748cd83f193",
 "business-mail-voucher-copy-route.cjs":"f0b7cdd2fb26af172e1ad6d4be6771474aa1b679",
 "business-introduction-email.js":"714d6238158a6b2dd7ef0a1488a5f5463326752a",
}
CURRENT_ASSETS="5e0cf03cec84c107156e18da2dd1800c160e95ed"
CURRENT_PINS={
 "whatsapp-manual-ui.js":"f709be48a1d1bf16df472f6d902a29cb2cf68289",
 "business-mail-manual-ui.js":"214696fc3445828f641d85d102bd3a7111ae3984",
 "business-introduction-email.js":"4b951e58a3640c57bffcdd37e3e902cf76334b7d",
}
ASSETS="762f1ad1a27c8d689fbfb3c06f3d9f2e350dfdc2"
PINS={
 "whatsapp-manual-ui.js":"ee86bc6f91d215c047848e8fd2e17f3472d14459",
 "business-mail-manual-ui.js":"caeb6cf8c40f47f9b92c4ba550b437b2d8eedf45",
 "business-mail-voucher-copy-route.cjs":"f0b7cdd2fb26af172e1ad6d4be6771474aa1b679",
 "business-introduction-email.js":"4b951e58a3640c57bffcdd37e3e902cf76334b7d",
}
HOOK=b"  view(composerChannel==='email');"
HOOK_NEW=HOOK+b"\n  refreshTeyzaWhatsAppSent();"
RENDER=b"function renderContactState(){if(!currentContact)return;const st=currentContact.state,"
RENDER_NEW=b"function renderContactState(){if(!currentContact)return;queueMicrotask(()=>refreshTeyzaWhatsAppSent());const st=currentContact.state,"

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
def combined(helper,email):
 need(email.count(HOOK)==1 and HOOK_NEW not in email,"Email view hook differs")
 return helper+b"\n"+email.replace(HOOK,HOOK_NEW,1)
def official_probe(route,expected):
 need(route.startswith("/admin/"),"Unexpected Admin verification route")
 data=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","30","-H","Cache-Control: no-cache","https://admin.teyza.co.za"+route],timeout=35)
 need(data==expected,"Official Admin subdomain asset differs: "+route)
 print("OFFICIAL ADMIN PROBE: https://admin.teyza.co.za"+route+" matched",flush=True)
def candidate(raw,old,intermediate,deployed,assets,current=None):
 new=assets["business-introduction-email.js"]+b"\n"+combined(assets["whatsapp-manual-ui.js"],assets["business-mail-manual-ui.js"])
 if raw.count(new)==1:
  need(raw.count(RENDER_NEW)==1 and raw.count(RENDER)==0,"New composer has unexpected activity hook")
  return raw
 if current is not None:
  prior=current["business-introduction-email.js"]+b"\n"+combined(current["whatsapp-manual-ui.js"],current["business-mail-manual-ui.js"])
  if raw.count(prior)==1:
   need(raw.count(RENDER_NEW)==1 and raw.count(RENDER)==0,"Current composer activity hook differs")
   return raw.replace(prior,new,1)
 old_helper=old["whatsapp-manual-ui.js"]
 variants=(combined(old_helper,old["business-mail-manual-ui.js"]),combined(old_helper,intermediate),combined(deployed["whatsapp-manual-ui.js"],deployed["business-mail-manual-ui.js"]))
 matches=[v for v in variants if raw.count(v)==1]
 if matches:
  need(len(matches)==1 and raw.count(RENDER_NEW)==1 and raw.count(RENDER)==0,"Existing combined Admin hook differs")
  return raw.replace(matches[0],new,1)
 standalones=[v for v in (old["business-mail-manual-ui.js"],intermediate) if raw.count(v)==1]
 need(len(standalones)==1 and raw.count(RENDER)==1 and raw.count(RENDER_NEW)==0 and old_helper not in raw and assets["whatsapp-manual-ui.js"] not in raw,"Unknown Admin composer baseline; no changes applied")
 return raw.replace(standalones[0],new,1).replace(RENDER,RENDER_NEW,1)
def install(root,loc,previous,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 assets={k:fetch(ASSETS,"services/teyza-staff-campaigns/"+k,v) for k,v in PINS.items()}
 deployed_assets={k:fetch(DEPLOYED_ASSETS,"services/teyza-staff-campaigns/"+k,v) for k,v in DEPLOYED_PINS.items()}
 current_assets={k:fetch(CURRENT_ASSETS,"services/teyza-staff-campaigns/"+k,v) for k,v in CURRENT_PINS.items()}
 old={k:fetch(OLD_ASSETS,"services/teyza-staff-campaigns/"+k,v) for k,v in OLD_PINS.items()}
 intermediate=fetch(EMAIL_ASSETS,"services/teyza-staff-campaigns/business-mail-manual-ui.js",EMAIL_UI_PIN)
 gateway=loc.trusted(loc.STAFF/"gateway.cjs")
 need(gateway.count(previous.QUEUE_NEW)==1 and gateway.count(previous.DIRECTORY_NEW)==1,"Existing acquisition gateway differs")
 plan={};routes={}
 for deployed,asset in (("voucher-save-send-route.cjs","business-mail-voucher-copy-route.cjs"),("business-introduction-email.js","business-introduction-email.js")):
  path=loc.STAFF/deployed
  raw=loc.trusted(path)
  need(raw in (old[asset],deployed_assets[asset],assets[asset]),"Unknown deployed baseline: "+deployed)
  plan[path]=(raw,assets[asset],path.stat())
 for key,(name,route) in loc.BUNDLES.items():
  path=loc.STAFF/name
  if key!="v5" and not os.path.lexists(path):continue
  raw=loc.trusted(path);need(g.checked_admin_probe(route,200)==raw,"Existing Admin asset differs")
  official_probe(route,raw)
  plan[path]=(raw,candidate(raw,old,intermediate,deployed_assets,assets,current_assets),path.stat());routes[path]=route
 html=loc.trusted(loc.STAFF/"index.html")
 need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs")
 official_probe("/admin/",html)
 pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
 need(pid.isdigit() and int(pid)>1,"Staff service inactive")
 node=m.root_path(Path("/proc")/pid/"exe")
 for i,(_,(_,data,_)) in enumerate(plan.items()):
  js=root/(str(i)+".cjs");js.write_bytes(data);m.command([node,"--check",js])
 need(m.psql("SELECT (to_regprocedure('teyza.nbc_ops_v5(bytea,text,text,jsonb)') IS NOT NULL AND has_function_privilege('teyza_staff_app','teyza.nbc_ops_v5(bytea,text,text,jsonb)','EXECUTE') AND position('whatsapp_sent' in pg_get_functiondef(to_regprocedure('teyza.nbc_ops_v5(bytea,text,text,jsonb)')))>0 AND position('whatsapp_consent' in pg_get_functiondef(to_regprocedure('teyza.nbc_ops_v5(bytea,text,text,jsonb)')))>0)::int")=="1","Existing WhatsApp activity ledger unavailable")
 need(m.psql("SELECT (to_regprocedure('teyza.business_mail_state(bytea,text,text)') IS NOT NULL AND to_regprocedure('teyza.business_mail_queue(bytea,text,text,jsonb,text,text,text,boolean)') IS NOT NULL AND to_regprocedure('teyza.mailbox_correspondence_record(bytea,text,text,jsonb,text,boolean)') IS NOT NULL AND to_regprocedure('teyza.voucher_campaign_state(bytea,text,text)') IS NOT NULL)::int")=="1","Existing correspondence and permission functions unavailable")
 print("PASS: Existing email and WhatsApp ledgers, official sender route, latest template and Admin JavaScript",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no production assets or records changed.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-admin-communications-backup-",dir="/root"))
 for i,(path,(old,_,_)) in enumerate(plan.items()):m.write_private(backup/str(i),old)
 m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
 changed=[]
 try:
  for path,(old,new,meta) in plan.items():
   if old==new:continue
   need(loc.trusted(path)==old,"Concurrent source change: "+path.name)
   g.atomic(path,new,meta);changed.append(path)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
  g.wait_staff()
  for path,route in routes.items():
   need(g.checked_admin_probe(route,200)==plan[path][1],"Updated communications UI not served")
   official_probe(route,plan[path][1])
  need(g.checked_admin_probe("/admin/",200)==html,"Unexpected Admin page change")
  official_probe("/admin/",html)
  for path in plan:need(loc.trusted(path)==plan[path][1],"Installed asset changed: "+path.name)
  g.checked_admin_probe("/admin/communications/queue",401,post=True)
 except BaseException:
  for path in reversed(changed):
   old,new,meta=plan[path];need(loc.trusted(path)==new,"Concurrent change during rollback: "+str(backup))
   g.atomic(path,old,meta)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  print("PREVIOUS ADMIN ASSETS RESTORED. Backup:",backup,flush=True);raise
 print("ADMIN EMAIL AND WHATSAPP COPY AND DESKTOP HANDOFF INSTALLED. Official Admin subdomain verified. No messages sent. Backup:",backup,flush=True)
def main():
 parser=argparse.ArgumentParser();parser.add_argument("operation",choices=["preflight","install"]);args=parser.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized VPS root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-admin-communications-",dir="/root") as tmp:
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
