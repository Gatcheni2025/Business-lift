#!/usr/bin/env python3
"""Persistent red No Contact marker. Existing authentication and delivery paths unchanged."""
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

BASE="f6a77de25ed774263213b11ddbe659dbd80e5ec8"
ASSETS="0e331ff3b624ae1c89f018892e23f13840036a51"
GUIDANCE_PIN="e1a3371be3fc04c4a31691e347fcd216d8c0b152"
FOUNDING_PIN="cd37d4b657fbb6f121f379572e8810b9e11674eb"
DIR="services/teyza-staff-campaigns/"
PINS={
 "acquisition-channel-status.cjs":("4ab7051cf3bac804ae97b3792432e6259461b1e7","9a5a5ed4129ca5c2a3550354295b4ee19c987de2"),
 "acquisition-channel-ui.js":("cb0ff924c1a55800d9f44d9ab2c9699ad7702372","2aa6e29708d18f08a6fd2be6c02769b6eca87a71")
}
SQL_PIN="aaa6f44cc561864cda26c917ccdf5e72e059b4e8"
CSS_PIN="2e9fc5b8fa5628a2ba6143edfbedd55a3b2c9368"
CONTACT=b"}else if(req.method==='POST'&&req.url==='/admin/directory/contact'){"
DATA=b"const id=await auth.session(token);if(!mode(id))throw err(403,'Acquisition access required.');const d=await jsonBody(req);"
DATA_NEW=DATA+b"""
     const review=d.noContactReview;
     if(Object.hasOwn(d,'noContactReview')){
       only(d,['placeId','noContactReview']);
       if(!['missing','found'].includes(review))throw err(400,'Invalid contact review.');
       delete d.noContactReview;
     }"""
RESULT=b"result={...result,outreach:{...state,channelStatus:await require('./acquisition-channel-status.cjs').statusForEntry(db,token,state.entry)}};"
RESULT_NEW=b"result={...result,outreach:{...state,...await require('./acquisition-channel-status.cjs').contactReview(db,token,state.entry,state,result,review)}};"
CSS_ROUTE="/admin/staff-v72.css"
CSS_FILE="style.css"
TABLE="teyza.acquisition_contact_review"
FUNCTIONS=("teyza.acquisition_channel_review_v1(bytea,jsonb)","teyza.acquisition_review_contact_v1(bytea,text,text,boolean)")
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
def contact_bounds(raw):
 need(raw.count(CONTACT)==1,"Unknown directory contact route")
 a=raw.index(CONTACT)+len(CONTACT);b=raw.index(b"}else if(req.method",a)
 return a,b
def gateway_candidate(raw,acq,save):
 a,b=contact_bounds(raw);body=raw[a:b]
 if DATA_NEW in body or RESULT_NEW in body:
  need(body.count(DATA_NEW)==body.count(RESULT_NEW)==1,"Mixed contact review gateway")
  original=raw[:a]+body.replace(DATA_NEW,DATA,1).replace(RESULT_NEW,RESULT,1)+raw[b:]
  need(acq.gateway_candidate(original,save)==original,"Unexpected acquisition gateway")
  return raw
 need(acq.gateway_candidate(raw,save)==raw,"Existing acquisition gateway differs")
 body=replace(body,DATA,DATA_NEW)
 body=replace(body,RESULT,RESULT_NEW)
 return raw[:a]+body+raw[b:]
def ui_candidate(raw,before,after):
 if raw.count(after)==1 and before not in raw:return raw
 return replace(raw,before,after)
def css_candidate(raw,css):
 if raw.count(css)==1:return raw
 need(b"button.teyza-no-contact" not in raw,"Unknown missing-contact style")
 return raw+css
def schema_exists(m):
 answer=m.psql("SELECT concat((to_regclass('"+TABLE+"') IS NOT NULL)::int,("+ " IS NOT NULL)::int,(".join("to_regprocedure('"+sig+"')" for sig in FUNCTIONS)+" IS NOT NULL)::int)")
 need(answer in ("000","111"),"Partial contact review schema; inspect before deploying")
 return answer=="111"
def verify_schema(m,sql):
 for sig in FUNCTIONS:
  name=sig.split("(")[0]
  pattern=rb"CREATE FUNCTION "+re.escape(name.encode())+rb"\([^\n]+\)\nRETURNS[^\n]+ AS \$\$(.*?)\$\$;"
  matches=re.findall(pattern,sql,re.S);need(len(matches)==1,"Unknown SQL function body")
  need(m.psql("SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('"+sig+"')")==hashlib.md5(matches[0]).hexdigest(),"Existing contact review function differs")
  need(m.psql("SELECT (prosecdef AND has_function_privilege('teyza_staff_app',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))::int FROM pg_proc WHERE oid=to_regprocedure('"+sig+"')")=="1","Unexpected contact review function privileges")
 need(m.psql("SELECT (NOT has_table_privilege('teyza_staff_app','"+TABLE+"','SELECT,INSERT,UPDATE,DELETE'))::int")=="1","Unexpected contact review table privileges")
 need(m.psql("SELECT string_agg(attname,',' ORDER BY attnum) FROM pg_attribute WHERE attrelid='"+TABLE+"'::regclass AND attnum>0 AND NOT attisdropped")=="place_id,province,no_contact,reviewed_by,reviewed_at","Unexpected contact review table columns")
def install(root,founding,acq,prior,save,loc,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 gw=loc.STAFF/"gateway.cjs";gw_raw=loc.trusted(gw)
 auth=loc.trusted(loc.STAFF/"auth.cjs")
 old_sql=fetch(acq.ASSETS,DIR+"acquisition-channel-status.sql",acq.PINS["acquisition-channel-status.sql"])
 need(acq.schema_exists(m),"Existing sent-status ledger missing");acq.verify_schema(m,old_sql)
 old={k:fetch(BASE,DIR+k,pins[0]) for k,pins in PINS.items()}
 new={k:fetch(ASSETS,DIR+k,pins[1]) for k,pins in PINS.items()}
 css=fetch(ASSETS,DIR+"acquisition-contact-review.css",CSS_PIN)
 sql=fetch(ASSETS,DIR+"acquisition-contact-review.sql",SQL_PIN)
 intro=fetch(BASE,DIR+"business-introduction-email.js",founding.TEMPLATES["business-introduction-email.js"][1])
 wa=fetch(BASE,DIR+"whatsapp-manual-ui.js",founding.TEMPLATES["whatsapp-manual-ui.js"][1])
 email=fetch(founding.EMAIL_COMMIT,DIR+"business-mail-manual-ui.js",founding.EMAIL_PIN)
 need(email.count(prior.HOOK)==1,"Email hook differs")
 email=email.replace(prior.HOOK,prior.HOOK_NEW,1)
 reopen=fetch(founding.REOPEN_COMMIT,"tools/vps-deployment/admin-contact-reopen.js",founding.HELPER_PIN)
 need(loc.trusted(loc.STAFF/"business-introduction-email.js")==intro,"Existing email template differs")
 plan={gw:(gw_raw,gateway_candidate(gw_raw,acq,save),gw.stat(),None)}
 adapter=loc.STAFF/"acquisition-channel-status.cjs";raw=loc.trusted(adapter)
 need(raw in (old[adapter.name],new[adapter.name]),"Unexpected server channel status adapter")
 plan[adapter]=(raw,new[adapter.name],adapter.stat(),None)
 html=loc.trusted(loc.STAFF/"index.html")
 need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs");prior.official_probe("/admin/",html)
 need(b'href="'+CSS_ROUTE.encode()+b'"' in html and ("'"+CSS_ROUTE+"':['"+CSS_FILE+"','text/css; charset=utf-8']").encode() in gw_raw,"Unexpected active stylesheet; no changes made")
 csspath=loc.STAFF/CSS_FILE;raw=loc.trusted(csspath)
 need(g.checked_admin_probe(CSS_ROUTE,200)==raw,"Existing stylesheet differs");prior.official_probe(CSS_ROUTE,raw)
 plan[csspath]=(raw,css_candidate(raw,css),csspath.stat(),CSS_ROUTE)
 active=0
 for key,(name,route) in loc.BUNDLES.items():
  path=loc.STAFF/name
  if key!="v5" and not os.path.lexists(path):continue
  raw=loc.trusted(path)
  need(all(raw.count(v)==1 for v in (acq.ROW_NEW,intro,wa,email,reopen)),"Existing Admin communications or reopen helpers differ")
  need(g.checked_admin_probe(route,200)==raw,"Existing Admin bundle differs");prior.official_probe(route,raw)
  updated=ui_candidate(raw,old["acquisition-channel-ui.js"],new["acquisition-channel-ui.js"])
  need(all(updated.count(v)==1 for v in (acq.ROW_NEW,intro,wa,email,reopen)),"Existing Admin functionality changed")
  plan[path]=(raw,updated,path.stat(),route)
  active+=html.count(b'src="'+route.encode()+b'"')
 need(active==1,"Unknown active Admin browser bundle")
 pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
 need(pid.isdigit() and int(pid)>1,"Staff service inactive")
 node=m.root_path(Path("/proc")/pid/"exe")
 for i,(path,(_,data,_,_)) in enumerate(plan.items()):
  if path.suffix==".css":continue
  js=root/(str(i)+".cjs");js.write_bytes(data);m.command([node,"--check",js])
 existed=schema_exists(m)
 if existed:verify_schema(m,sql)
 else:
  need(sql.count(b"COMMIT;")==1,"Unexpected migration transaction")
  acq.sql_run(m,sql.replace(b"COMMIT;",b"ROLLBACK;"))
  need(not schema_exists(m),"Preflight unexpectedly persisted schema")
 print("PASS: Persistent No Contact status, red external stylesheet, protected channel records, existing templates and contact reopening",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no production assets or records changed.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-no-contact-backup-",dir="/root"))
 for i,(path,(raw,_,_,_)) in enumerate(plan.items()):m.write_private(backup/str(i),raw)
 m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
 changed=[]
 try:
  if not existed:
   need(not schema_exists(m),"Concurrent schema change")
   acq.sql_run(m,sql)
  verify_schema(m,sql)
  for path,(raw,new,meta,_) in plan.items():
   if raw==new:continue
   need(loc.trusted(path)==raw,"Concurrent source change: "+path.name)
   g.atomic(path,new,meta);changed.append(path)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
  g.wait_staff()
  for path,(_,new,_,route) in plan.items():
   need(loc.trusted(path)==new,"Installed asset differs")
   if route:
    need(g.checked_admin_probe(route,200)==new,"Updated Admin asset not served");prior.official_probe(route,new)
  need(loc.trusted(loc.STAFF/"auth.cjs")==auth and g.checked_admin_probe("/admin/",200)==html,"Authentication or Admin page changed");prior.official_probe("/admin/",html)
  g.checked_admin_probe("/admin/directory/contact",401,post=True)
  g.checked_admin_probe("/admin/directory/search",401,post=True)
  g.checked_admin_probe("/admin/communications/queue",401,post=True)
 except BaseException:
  for path in reversed(changed):
   raw,new,meta,_=plan[path];need(loc.trusted(path)==new,"Concurrent change; inspect backup")
   g.atomic(path,raw,meta)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  # Retain newly committed schema, in case staff saved a review after the assets were served.
  print("PREVIOUS ADMIN ASSETS RESTORED; contact review schema retained if committed. Backup:",backup,flush=True);raise
 print("RED NO CONTACT STATUS INSTALLED. Authentication, templates and sent records retained. No contacts marked and no messages sent by installation. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-no-contact-",dir="/root") as tmp:
  root=Path(tmp)
  founding=module(root,"founding",fetch(BASE,"tools/vps-deployment/install-founding-listing-templates.py",FOUNDING_PIN))
  guidance=module(root,"guidance",fetch(BASE,"tools/vps-deployment/install-whatsapp-sent-guidance.py",GUIDANCE_PIN))
  acq=module(root,"acquisition",fetch(guidance.BASE,"tools/vps-deployment/install-acquisition-channel-status.py",guidance.BASE_PIN))
  prior=module(root,"communications",fetch(acq.BASE,"tools/vps-deployment/install-admin-communications-format.py",acq.BASE_PIN))
  save=module(root,"save_send",fetch(prior.BASE,"tools/vps-deployment/install-voucher-save-send.py",prior.BASE_PIN))
  base=module(root,"campaigns",fetch(save.BASE_COMMIT,"tools/vps-deployment/install-voucher-campaigns.py",save.BASE_PIN))
  loc=module(root,"location",fetch(base.LOCATION_COMMIT,"tools/vps-deployment/install-signup-location-reuse.py",base.LOCATION_PIN))
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(root,founding,acq,prior,save,loc,args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
