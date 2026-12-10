#!/usr/bin/env python3
"""Combine directory categories, surface No Contact and add national dashboard aggregates."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

BASE="5382bbd52a361d534051cd24cb188303a80ab931"
ASSETS="c4c0f5b437d682e5d45562c3577623082bcc25a4"
NO_CONTACT_PIN="35a174e7a141283fd81bac4e586feda50e475b0c"
FOUNDING_PIN="cd37d4b657fbb6f121f379572e8810b9e11674eb"
GUIDANCE_PIN="e1a3371be3fc04c4a31691e347fcd216d8c0b152"
DIR="services/teyza-staff-campaigns/"
PINS={
 "acquisition-channel-status.cjs":("9a5a5ed4129ca5c2a3550354295b4ee19c987de2","a9c32cf39437eed1c9f5d9de80106f24047f6174"),
 "acquisition-channel-ui.js":("2aa6e29708d18f08a6fd2be6c02769b6eca87a71","cb54d3499ce56b78d1a9064ae23799defcdfe05c")
}
NEW_PINS={
 "admin-acquisition-overview.cjs":"26d8001ea859970d855e5f290e069311430e29b5",
 "admin-acquisition-overview.sql":"d96635d090266a37008a8cd97d244bb83f6b6a06",
 "admin-acquisition-overview-ui.js":"ebfa9b55547395dd9ab1745675ba076b18c6a47e",
 "admin-acquisition-overview.css":"853ae3ffa02cc0d86e24925be2fd6dc03749f942"
}
SEARCH=b"result=await directory[isSearch?'search':'suggest'](id,d);"
SEARCH_NEW=b"result=isSearch?await require('./admin-acquisition-overview.cjs').search(directory,id,token,d):await directory.suggest(id,d);"
CRM=b"const id=await auth.session(token);result=await crm(id,token,await jsonBody(req));if(!same(await auth.session(token),id))throw err(403,'Session changed.');"
CRM_NEW=b"const id=await auth.session(token);const input=await jsonBody(req);if(input.acquisitionOverview===true){only(input,['acquisitionOverview']);requireAdmin(id);result=await require('./admin-acquisition-overview.cjs').overview(db,token);}else result=await crm(id,token,input);if(!same(await auth.session(token),id))throw err(403,'Session changed.');"
RESET=b"function resetDashCrm(){"
RESET_NEW=RESET+b"teyzaResetAcquisitionOverview();"
LOAD=b"async function loadDashCrm(){if(!token||identity?.role!=='admin'||identity.scope!=='full'||dashBusy)return;"
LOAD_NEW=LOAD+b"void teyzaLoadAcquisitionOverview();"
HTML_NEW=b'<option value="all">All businesses</option>'
SIGNATURE="teyza.acquisition_overview_v1(bytea)"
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
def replace(raw,a,b):
 need(raw.count(a)==1 and b not in raw,"Unexpected exact source anchor")
 return raw.replace(a,b,1)
def gateway_candidate(raw,contact,acq,save):
 if SEARCH_NEW in raw or CRM_NEW in raw:
  need(raw.count(SEARCH_NEW)==raw.count(CRM_NEW)==1 and SEARCH not in raw and CRM not in raw,"Mixed overview gateway")
  original=raw.replace(SEARCH_NEW,SEARCH,1).replace(CRM_NEW,CRM,1)
  need(contact.gateway_candidate(original,acq,save)==original,"Existing contact review gateway differs")
  return raw
 need(contact.gateway_candidate(raw,acq,save)==raw,"Existing contact review gateway differs")
 return replace(replace(raw,SEARCH,SEARCH_NEW),CRM,CRM_NEW)
def html_candidate(raw):
 matches=list(re.finditer(rb'(<select\b[^>]*\bid="category"[^>]*>)(.*?)(</select>)',raw,re.S))
 need(len(matches)==1,"Unknown business category selector")
 m=matches[0]
 if m.group(2)==HTML_NEW:return raw
 need(sorted(re.findall(rb'<option\b[^>]*\bvalue="([^"]+)"',m.group(2)))==[b"spaza",b"variety",b"wholesale"],"Unknown business category options")
 return raw[:m.start(2)]+HTML_NEW+raw[m.end(2):]
def ui_candidate(raw,old,new,helper):
 if raw.count(new)==1 and old not in raw:
  need(raw.count(helper)==1 and raw.count(RESET_NEW)==raw.count(LOAD_NEW)==1,"Mixed overview UI")
  return raw
 raw=replace(raw,old,new)
 # Preserve existing Dashboard and reset behavior; insert the helper once.
 raw=replace(raw,RESET,helper+b"\n"+RESET_NEW)
 return replace(raw,LOAD,LOAD_NEW)
def schema_exists(m):
 return m.psql("SELECT (to_regprocedure('"+SIGNATURE+"') IS NOT NULL)::int")=="1"
def verify_schema(m,sql):
 body=sql.split(b" AS $$",1)[1].split(b"$$;",1)[0]
 need(m.psql("SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('"+SIGNATURE+"')")==hashlib.md5(body).hexdigest(),"Existing dashboard function differs")
 need(m.psql("SELECT (prosecdef AND has_function_privilege('teyza_staff_app',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))::int FROM pg_proc WHERE oid=to_regprocedure('"+SIGNATURE+"')")=="1","Dashboard function privileges differ")
def install(root,contact,founding,acq,prior,save,loc,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 gw=loc.STAFF/"gateway.cjs";gw_raw=loc.trusted(gw)
 auth=loc.trusted(loc.STAFF/"auth.cjs")
 old_sql=fetch(acq.ASSETS,DIR+"acquisition-channel-status.sql",acq.PINS["acquisition-channel-status.sql"])
 need(acq.schema_exists(m),"Existing sent-status ledger missing");acq.verify_schema(m,old_sql)
 review_sql=fetch(contact.ASSETS,DIR+"acquisition-contact-review.sql",contact.SQL_PIN)
 need(contact.schema_exists(m),"Existing No Contact schema missing");contact.verify_schema(m,review_sql)
 old={k:fetch(BASE,DIR+k,pins[0]) for k,pins in PINS.items()}
 new={k:fetch(ASSETS,DIR+k,pins[1]) for k,pins in PINS.items()}
 assets={k:fetch(ASSETS,DIR+k,pin) for k,pin in NEW_PINS.items()}
 intro=fetch(BASE,DIR+"business-introduction-email.js",founding.TEMPLATES["business-introduction-email.js"][1])
 wa=fetch(BASE,DIR+"whatsapp-manual-ui.js",founding.TEMPLATES["whatsapp-manual-ui.js"][1])
 email=fetch(founding.EMAIL_COMMIT,DIR+"business-mail-manual-ui.js",founding.EMAIL_PIN)
 need(email.count(prior.HOOK)==1,"Email hook differs");email=email.replace(prior.HOOK,prior.HOOK_NEW,1)
 reopen=fetch(founding.REOPEN_COMMIT,"tools/vps-deployment/admin-contact-reopen.js",founding.HELPER_PIN)
 need(loc.trusted(loc.STAFF/"business-introduction-email.js")==intro,"Existing email template differs")
 plan={gw:(gw_raw,gateway_candidate(gw_raw,contact,acq,save),gw.stat(),None)}
 for key in ("acquisition-channel-status.cjs","admin-acquisition-overview.cjs"):
  path=loc.STAFF/key
  raw=loc.trusted(path) if os.path.lexists(path) else None
  after=new.get(key,assets.get(key))
  need(raw in ((old[key],after) if key in old else (None,after)),"Unexpected server adapter "+key)
  plan[path]=(raw,after,path.stat() if raw is not None else gw.stat(),None)
 htmlpath=loc.STAFF/"index.html";html=loc.trusted(htmlpath)
 need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs");prior.official_probe("/admin/",html)
 plan[htmlpath]=(html,html_candidate(html),htmlpath.stat(),"/admin/")
 csspath=loc.STAFF/contact.CSS_FILE;raw=loc.trusted(csspath)
 review_css=fetch(contact.ASSETS,DIR+"acquisition-contact-review.css",contact.CSS_PIN)
 need(raw.count(review_css)==1,"Existing red No Contact stylesheet missing")
 need(g.checked_admin_probe(contact.CSS_ROUTE,200)==raw,"Existing stylesheet differs");prior.official_probe(contact.CSS_ROUTE,raw)
 css=assets["admin-acquisition-overview.css"]
 need(raw.count(css)<=1,"Duplicate overview CSS")
 if css not in raw:need(b".teyza-acquisition-metrics" not in raw,"Unexpected overview CSS")
 plan[csspath]=(raw,raw if css in raw else raw+css,csspath.stat(),contact.CSS_ROUTE)
 active=0
 for key,(name,route) in loc.BUNDLES.items():
  path=loc.STAFF/name
  if key!="v5" and not os.path.lexists(path):continue
  raw=loc.trusted(path)
  need(all(raw.count(v)==1 for v in (acq.ROW_NEW,intro,wa,email,reopen)),"Existing Admin communications or reopen helpers differ")
  need(g.checked_admin_probe(route,200)==raw,"Existing Admin bundle differs");prior.official_probe(route,raw)
  updated=ui_candidate(raw,old["acquisition-channel-ui.js"],new["acquisition-channel-ui.js"],assets["admin-acquisition-overview-ui.js"])
  need(all(updated.count(v)==1 for v in (acq.ROW_NEW,intro,wa,email,reopen)),"Existing Admin functionality changed")
  plan[path]=(raw,updated,path.stat(),route)
  active+=html.count(b'src="'+route.encode()+b'"')
 need(active==1,"Unknown active Admin browser bundle")
 pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
 need(pid.isdigit() and int(pid)>1,"Staff service inactive")
 node=m.root_path(Path("/proc")/pid/"exe")
 for i,(path,(_,data,_,_)) in enumerate(plan.items()):
  if path.suffix not in (".js",".cjs"):continue
  js=root/(str(i)+".cjs");js.write_bytes(data);m.command([node,"--check",js])
 # Validate actual data columns as well as the reviewed function text before installation.
 need(m.psql("SELECT (to_regclass('teyza.mail_v6_replies') IS NOT NULL AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('teyza.mail_v6_replies') AND attname='job_id' AND NOT attisdropped) AND EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('teyza.nbc_prospects') AND attname='area' AND NOT attisdropped))::int")=="1","Saved reply or locality ledger unavailable")
 sql=assets["admin-acquisition-overview.sql"];existed=schema_exists(m)
 if existed:verify_schema(m,sql)
 else:
  need(sql.count(b"COMMIT;")==1,"Unexpected migration transaction")
  acq.sql_run(m,sql.replace(b"COMMIT;",b"ROLLBACK;"))
  need(not schema_exists(m),"Preflight unexpectedly persisted schema")
 print("PASS: All-business search, visible red No Contact action, national aggregates and protected communication assets",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no production assets or records changed.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-acquisition-overview-backup-",dir="/root"))
 for i,(path,(raw,_,_,_)) in enumerate(plan.items()):
  if raw is not None:m.write_private(backup/str(i),raw)
 m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
 m.write_private(backup/"previously_absent.json",json.dumps([str(p) for p,v in plan.items() if v[0] is None]).encode())
 changed=[]
 try:
  if not existed:
   need(not schema_exists(m),"Concurrent schema change")
   acq.sql_run(m,sql)
  verify_schema(m,sql)
  for path,(raw,after,meta,_) in plan.items():
   if raw==after:continue
   need((loc.trusted(path) if os.path.lexists(path) else None)==raw,"Concurrent source change: "+path.name)
   g.atomic(path,after,meta);changed.append(path)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
  g.wait_staff()
  for path,(_,after,_,route) in plan.items():
   need(loc.trusted(path)==after,"Installed asset differs")
   if route:
    need(g.checked_admin_probe(route,200)==after,"Updated Admin asset not served");prior.official_probe(route,after)
  need(loc.trusted(loc.STAFF/"auth.cjs")==auth,"Authentication changed")
  for route in ("/admin/directory/contact","/admin/directory/search","/admin/crm/list","/admin/communications/queue"):
   g.checked_admin_probe(route,401,post=True)
 except BaseException:
  for path in reversed(changed):
   raw,after,meta,_=plan[path];need(loc.trusted(path)==after,"Concurrent change; inspect backup")
   if raw is None:path.unlink()
   else:g.atomic(path,raw,meta)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  print("PREVIOUS ADMIN ASSETS RESTORED; read-only aggregate function retained if committed. Backup:",backup,flush=True);raise
 print("ALL BUSINESSES, RED NO CONTACT AND NATIONAL ACQUISITION DASHBOARD INSTALLED. Authentication and communication history preserved. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-acquisition-overview-",dir="/root") as tmp:
  root=Path(tmp)
  contact=module(root,"no_contact",fetch(BASE,"tools/vps-deployment/install-no-contact-status.py",NO_CONTACT_PIN))
  founding=module(root,"founding",fetch(BASE,"tools/vps-deployment/install-founding-listing-templates.py",FOUNDING_PIN))
  guidance=module(root,"guidance",fetch(BASE,"tools/vps-deployment/install-whatsapp-sent-guidance.py",GUIDANCE_PIN))
  acq=module(root,"acquisition",fetch(guidance.BASE,"tools/vps-deployment/install-acquisition-channel-status.py",guidance.BASE_PIN))
  prior=module(root,"communications",fetch(acq.BASE,"tools/vps-deployment/install-admin-communications-format.py",acq.BASE_PIN))
  save=module(root,"save_send",fetch(prior.BASE,"tools/vps-deployment/install-voucher-save-send.py",prior.BASE_PIN))
  base=module(root,"campaigns",fetch(save.BASE_COMMIT,"tools/vps-deployment/install-voucher-campaigns.py",save.BASE_PIN))
  loc=module(root,"location",fetch(base.LOCATION_COMMIT,"tools/vps-deployment/install-signup-location-reuse.py",base.LOCATION_PIN))
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(root,contact,founding,acq,prior,save,loc,args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
