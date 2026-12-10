#!/usr/bin/env python3
"""Reauthorize a visible directory row on stale-page rejection; no session or ledger changes."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

BASE="9f145be574886eb7a3beeb7f614d614d47000ee8"
ASSET="6ac651eb14a60ebbd3e50cd9fcfcf5e595443ca6"
GUIDANCE_PIN="e1a3371be3fc04c4a31691e347fcd216d8c0b152"
EMAIL_COMMIT="24f889adeab76b93ae448ab36120c4fd66047ef0"
EMAIL_PIN="23b83673396bc48b92709892d3c5379e9de70075"
HELPER_PIN="d222aef548f2f942d99d8828457d3533d4d891fa"
OPEN=b"async function openContact(e,mark=()=>{},saved=false,channel=null){"
OLD=b"const r=await api(saved?'operations/contact':'directory/contact',{placeId:e.placeId});"
NEW=b"const r=await teyzaLoadContact(e,saved,seq,g);"
ROW_PIN="cb0ff924c1a55800d9f44d9ab2c9699ad7702372"
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def fetch(commit,path,pin):
 raw=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+path],timeout=50)
 need(blob(raw)==pin,"Pinned source differs: "+path)
 return raw
def module(root,name,raw):
 path=root/(name+".py");path.write_bytes(raw)
 spec=importlib.util.spec_from_file_location(name,path)
 obj=importlib.util.module_from_spec(spec);spec.loader.exec_module(obj);return obj
def candidate(raw,helper):
 need(raw.count(OPEN)==1,"Unexpected contact modal function")
 if raw.count(helper)==1:
  need(raw.count(NEW)==1 and OLD not in raw,"Mixed contact restoration policy")
  return raw
 need(raw.count(OLD)==1 and NEW not in raw and helper not in raw,"Unexpected contact lookup anchor; no changes applied")
 a=raw.index(OPEN);b=raw.index(OLD)
 need(a<b<a+1800,"Contact lookup is not in the expected modal")
 need(b"const seq=++contactGeneration,g=generation;" in raw[a:b],"Unexpected contact generation guard")
 return raw.replace(OPEN,helper+b"\n"+OPEN,1).replace(OLD,NEW,1)
def install(root,acq,prior,save,loc,guidance,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 gw=loc.trusted(loc.STAFF/"gateway.cjs")
 need(acq.gateway_candidate(gw,save)==gw,"Existing acquisition gateway differs")
 sql=fetch(acq.ASSETS,"services/teyza-staff-campaigns/acquisition-channel-status.sql",acq.PINS["acquisition-channel-status.sql"])
 need(acq.schema_exists(m),"Existing acquisition status missing");acq.verify_schema(m,sql)
 whatsapp=fetch(guidance.ASSET,guidance.HELPER,guidance.NEW_PIN)
 rows=fetch(BASE,"services/teyza-staff-campaigns/acquisition-channel-ui.js",ROW_PIN)
 email=fetch(EMAIL_COMMIT,"services/teyza-staff-campaigns/business-mail-manual-ui.js",EMAIL_PIN)
 need(email.count(prior.HOOK)==1,"Email helper hook differs")
 email=email.replace(prior.HOOK,prior.HOOK_NEW,1)
 helper=fetch(ASSET,"tools/vps-deployment/admin-contact-reopen.js",HELPER_PIN)
 auth=loc.trusted(loc.STAFF/"auth.cjs")
 plan={}
 html=loc.trusted(loc.STAFF/"index.html")
 need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs");prior.official_probe("/admin/",html)
 for key,(name,route) in loc.BUNDLES.items():
  path=loc.STAFF/name
  if key!="v5" and not os.path.lexists(path):continue
  raw=loc.trusted(path)
  need(raw.count(acq.ROW_NEW)==1 and raw.count(whatsapp)==1 and raw.count(rows)==1 and raw.count(email)==1,"Latest acquisition and WhatsApp helper must be installed")
  need(g.checked_admin_probe(route,200)==raw,"Existing Admin asset differs");prior.official_probe(route,raw)
  updated=candidate(raw,helper)
  need(updated.count(acq.ROW_NEW)==1 and updated.count(whatsapp)==1 and updated.count(rows)==1 and updated.count(email)==1,"Independent channel helper changed")
  plan[path]=(raw,updated,path.stat(),route)
 need(sum(html.count(b'src="'+v[3].encode()+b'"') for v in plan.values())==1,"Unknown active Admin bundle")
 pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
 need(pid.isdigit() and int(pid)>1,"Staff service inactive")
 node=m.root_path(Path("/proc")/pid/"exe")
 for i,(_,(_,data,_,_)) in enumerate(plan.items()):
  js=root/(str(i)+".cjs");js.write_bytes(data);m.command([node,"--check",js])
 print("PASS: Contact reopen, existing channel ledgers, unchanged communications and Admin syntax",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no production assets or records changed.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-contact-reopen-backup-",dir="/root"))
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
   need(loc.trusted(path)==after and g.checked_admin_probe(route,200)==after,"Updated helper not served");prior.official_probe(route,after)
  need(loc.trusted(loc.STAFF/"auth.cjs")==auth and loc.trusted(loc.STAFF/"gateway.cjs")==gw and g.checked_admin_probe("/admin/",200)==html,"Existing gateway/page changed");prior.official_probe("/admin/",html)
  g.checked_admin_probe("/admin/directory/search",401,post=True)
  g.checked_admin_probe("/admin/communications/queue",401,post=True)
 except BaseException:
  for path in reversed(changed):
   before,after,meta,_=plan[path];need(loc.trusted(path)==after,"Concurrent source change; inspect backup")
   g.atomic(path,before,meta)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  print("PREVIOUS ADMIN ASSETS RESTORED. Backup:",backup,flush=True);raise
 print("ACQUISITION CONTACT REOPEN INSTALLED. Authentication unchanged. No messages or activity records created. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-contact-reopen-",dir="/root") as tmp:
  root=Path(tmp)
  guidance=module(root,"guidance",fetch(BASE,"tools/vps-deployment/install-whatsapp-sent-guidance.py",GUIDANCE_PIN))
  acq=module(root,"acquisition",fetch(guidance.BASE,"tools/vps-deployment/install-acquisition-channel-status.py",guidance.BASE_PIN))
  prior=module(root,"communications",fetch(acq.BASE,"tools/vps-deployment/install-admin-communications-format.py",acq.BASE_PIN))
  save=module(root,"save_send",fetch(prior.BASE,"tools/vps-deployment/install-voucher-save-send.py",prior.BASE_PIN))
  base=module(root,"campaigns",fetch(save.BASE_COMMIT,"tools/vps-deployment/install-voucher-campaigns.py",save.BASE_PIN))
  loc=module(root,"location",fetch(base.LOCATION_COMMIT,"tools/vps-deployment/install-signup-location-reuse.py",base.LOCATION_PIN))
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(root,acq,prior,save,loc,guidance,args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
