#!/usr/bin/env python3
"""Install founding listing wording only, without changing login, channel controls or payment policy."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

BASE="4f2bd7b2157cdeeb759cefaa997e4c00681def63"
ASSET="ff8e9a10bade8a067f7c2e1676506b5b9a7687e8"
GUIDANCE_PIN="e1a3371be3fc04c4a31691e347fcd216d8c0b152"
EMAIL_COMMIT="24f889adeab76b93ae448ab36120c4fd66047ef0"
EMAIL_PIN="23b83673396bc48b92709892d3c5379e9de70075"
HELPER_PIN="d222aef548f2f942d99d8828457d3533d4d891fa"
REOPEN_COMMIT="6ac651eb14a60ebbd3e50cd9fcfcf5e595443ca6"
TEMPLATES={
 "business-introduction-email.js":("4b951e58a3640c57bffcdd37e3e902cf76334b7d","96a8dda9f09d93ae7466da2d527f51eef967302e"),
 "whatsapp-manual-ui.js":("ace320b54d8807a0c2a33c2cc79de2979c1a614d","a07080830c1cb72259e3ecb7fb864ecc9b296189"),
}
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
def replace_exact(raw,before,after):
 if raw.count(after)==1 and before not in raw:return raw
 need(raw.count(before)==1 and after not in raw,"Unknown template baseline; no changes applied")
 return raw.replace(before,after,1)
def candidate(raw,before,after):
 for key in TEMPLATES:raw=replace_exact(raw,before[key],after[key])
 return raw
def verify_wa_controls(before,after):
 anchor=b"\nconst refreshTeyzaWhatsAppSent="
 need(before.count(anchor)==after.count(anchor)==1 and before.split(anchor,1)[1]==after.split(anchor,1)[1],"WhatsApp controls or permissions changed")
def install(root,acq,prior,save,loc,guidance,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 gw=loc.trusted(loc.STAFF/"gateway.cjs")
 need(acq.gateway_candidate(gw,save)==gw,"Existing acquisition gateway differs")
 sql=fetch(acq.ASSETS,"services/teyza-staff-campaigns/acquisition-channel-status.sql",acq.PINS["acquisition-channel-status.sql"])
 need(acq.schema_exists(m),"Existing acquisition status missing");acq.verify_schema(m,sql)
 old={k:fetch(BASE,"services/teyza-staff-campaigns/"+k,pins[0]) for k,pins in TEMPLATES.items()}
 new={k:fetch(ASSET,"services/teyza-staff-campaigns/"+k,pins[1]) for k,pins in TEMPLATES.items()}
 verify_wa_controls(old["whatsapp-manual-ui.js"],new["whatsapp-manual-ui.js"])
 rows=fetch(BASE,"services/teyza-staff-campaigns/acquisition-channel-ui.js",ROW_PIN)
 email=fetch(EMAIL_COMMIT,"services/teyza-staff-campaigns/business-mail-manual-ui.js",EMAIL_PIN)
 need(email.count(prior.HOOK)==1,"Email helper hook differs")
 email=email.replace(prior.HOOK,prior.HOOK_NEW,1)
 helper=fetch(REOPEN_COMMIT,"tools/vps-deployment/admin-contact-reopen.js",HELPER_PIN)
 auth=loc.trusted(loc.STAFF/"auth.cjs")
 plan={}
 template=loc.STAFF/"business-introduction-email.js";raw=loc.trusted(template)
 need(raw in (old[template.name],new[template.name]),"Unknown server email template")
 plan[template]=(raw,new[template.name],template.stat(),None)
 html=loc.trusted(loc.STAFF/"index.html")
 need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs");prior.official_probe("/admin/",html)
 for key,(name,route) in loc.BUNDLES.items():
  path=loc.STAFF/name
  if key!="v5" and not os.path.lexists(path):continue
  raw=loc.trusted(path)
  need(raw.count(acq.ROW_NEW)==1 and raw.count(rows)==1 and raw.count(email)==1 and raw.count(helper)==1,"Latest acquisition and WhatsApp helper must be installed")
  need(g.checked_admin_probe(route,200)==raw,"Existing Admin asset differs");prior.official_probe(route,raw)
  updated=candidate(raw,old,new)
  need(updated.count(acq.ROW_NEW)==1 and updated.count(rows)==1 and updated.count(email)==1 and updated.count(helper)==1 and all(updated.count(v)==1 for v in new.values()),"Independent channel helper changed")
  plan[path]=(raw,updated,path.stat(),route)
 need(sum(html.count(b'src="'+v[3].encode()+b'"') for v in plan.values() if v[3])==1,"Unknown active Admin bundle")
 pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
 need(pid.isdigit() and int(pid)>1,"Staff service inactive")
 node=m.root_path(Path("/proc")/pid/"exe")
 for i,(_,(_,data,_,_)) in enumerate(plan.items()):
  js=root/(str(i)+".cjs");js.write_bytes(data);m.command([node,"--check",js])
 print("PASS: New founding listing copy, preserved contact reopening, channel controls, ledgers and Admin syntax",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no production assets or records changed.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-founding-templates-backup-",dir="/root"))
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
   need(loc.trusted(path)==after,"Installed template differs")
  if route:
   need(g.checked_admin_probe(route,200)==after,"Updated helper not served");prior.official_probe(route,after)
  need(loc.trusted(loc.STAFF/"auth.cjs")==auth and loc.trusted(loc.STAFF/"gateway.cjs")==gw and g.checked_admin_probe("/admin/",200)==html,"Existing gateway/page changed");prior.official_probe("/admin/",html)
  g.checked_admin_probe("/admin/directory/search",401,post=True)
  g.checked_admin_probe("/admin/communications/queue",401,post=True)
 except BaseException:
  for path in reversed(changed):
   before,after,meta,_=plan[path];need(loc.trusted(path)==after,"Concurrent source change; inspect backup")
   g.atomic(path,before,meta)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  print("PREVIOUS ADMIN ASSETS RESTORED. Backup:",backup,flush=True);raise
 print("FOUNDING LISTING EMAIL AND WHATSAPP TEMPLATES INSTALLED. Authentication unchanged. No messages or activity records created. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-founding-templates-",dir="/root") as tmp:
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
