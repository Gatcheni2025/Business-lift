#!/usr/bin/env python3
"""Durable acquisition view grouping; preserve mail, outreach records and search cursor."""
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

RELEASE="f17bee029ad93721bb1f095cf48890aa9fb824bf"
BASE="e9af2e17d65847b0e30672992384fe4cea47d51a"
HELPER_COMMIT="046ef29d7a2a3f8ff10a796ade4a822bbb312b13"
HELPER_PIN="bf692d4e8728a593434809334da634883a11f14a"
OLD={
 "acquisition-channel-status.cjs":"a9c32cf39437eed1c9f5d9de80106f24047f6174",
 "acquisition-channel-ui.js":"cb54d3499ce56b78d1a9064ae23799defcdfe05c",
 "acquisition-contact-review.sql":"aaa6f44cc561864cda26c917ccdf5e72e059b4e8",
}
NEW={
 "acquisition-view-status.cjs":"707eb70b8db3df10c94b87ce825f059670fbd972",
 "acquisition-view-ui.js":"3a47a9f9da794f4f084b49773b0cec25bd02eadc",
 "acquisition-contact-views.sql":"70898c089b42eddf3f91a00671c7df59e9c736f9",
 "acquisition-view-groups.css":"770fa65f1fca6bc71ce4f0603fcc9cb42c3b92f5",
}
TABLE="teyza.acquisition_contact_views"
FUNCTIONS={"teyza.acquisition_view_status_v1(bytea,jsonb)","teyza.acquisition_mark_viewed_v1(bytea,text,text,text)"}
PREVIOUS_FUNCTIONS={"teyza.acquisition_channel_review_v1(bytea,jsonb)","teyza.acquisition_review_contact_v1(bytea,text,text,boolean)"}
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def bodies(raw):
 result={}
 for match in re.finditer(rb"CREATE FUNCTION (teyza\.[a-z0-9_]+)\(([^)]*)\)[\s\S]*? AS \$\$([\s\S]*?)\$\$;",raw):
  name,args,body=match.groups()
  types=[x.strip().split()[-1] for x in args.split(b",") if x.strip()]
  sig=name.decode()+"("+b",".join(types).decode()+")"
  need(sig not in result,"Duplicate function")
  result[sig]=body
 return result
def verify_grants(m,sig):
 q="SELECT (prosecdef AND has_function_privilege('teyza_staff_app',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))::int FROM pg_proc WHERE oid=to_regprocedure('"+sig+"');"
 need(m.psql(q)=="1","Unexpected acquisition function privileges: "+sig)
def state(m,sql):
 expected=bodies(sql);need(set(expected)==FUNCTIONS,"Unexpected view schema inventory")
 table=m.psql("SELECT (to_regclass('"+TABLE+"') IS NOT NULL)::int;")=="1"
 existing={sig:m.function_body(sig) for sig in expected}
 if not table and all(v is None for v in existing.values()):return False
 need(table and existing==expected,"Partial or unexpected view schema")
 for sig in expected:
  verify_grants(m,sig)
  need(m.psql("SELECT (NOT has_function_privilege('teyza_mail_live','"+sig+"','EXECUTE'))::int;")=="1","Unexpected mail worker view permission")
 need(m.psql("SELECT string_agg(attname,',' ORDER BY attnum) FROM pg_attribute WHERE attrelid='"+TABLE+"'::regclass AND attnum>0 AND NOT attisdropped")=="place_id,province,area,first_viewed_by,first_viewed_at","Unexpected view ledger columns")
 for role in ("teyza_staff_app","teyza_mail_live"):
  for privilege in ("SELECT","INSERT","UPDATE","DELETE","TRUNCATE"):
   need(m.psql("SELECT (NOT has_table_privilege('"+role+"','"+TABLE+"','"+privilege+"'))::int;")=="1","Unexpected direct view table access")
 return True
def previous_schema(m,sql):
 expected=bodies(sql);need(set(expected)==PREVIOUS_FUNCTIONS,"Unknown existing review schema")
 for sig,body in expected.items():
  need(m.function_body(sig)==body,"Existing contact review function differs")
  verify_grants(m,sig)
def bundle(raw,old,new):
 if raw.count(new)==1 and old not in raw:return raw
 need(raw.count(old)==1 and new not in raw,"Unexpected acquisition browser bundle")
 return raw.replace(old,new,1)
def style(raw,css):
 if raw.count(css)==1:return raw
 need(b"tr.teyza-view-group" not in raw,"Unexpected existing view group style")
 return raw+css
def dryrun(sql):
 need(sql.count(b"COMMIT;")==1,"Unexpected migration")
 return sql.replace(b"COMMIT;",b"ROLLBACK;",1)
def load_helper(folder):
 raw=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+HELPER_COMMIT+"/tools/vps-deployment/install-brevo-requested-mail.py"],timeout=50)
 need(blob(raw)==HELPER_PIN,"Pinned deployment helper differs")
 p=Path(folder)/"helper.py";p.write_bytes(raw)
 spec=importlib.util.spec_from_file_location("brevo",p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def deploy(m,apply):
 need(m.show("WorkingDirectory")==str(m.ROOT),"Unexpected Admin installation")
 pid=m.wait();node=Path("/proc",pid,"exe").resolve(strict=True);m.trusted(node)
 need(m.run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
 m.active(m.MAIL_UNIT)
 root=m.ROOT
 protected={root/k:m.trusted(root/k) for k in ("index.html","gateway.cjs","auth.cjs","directory.cjs","voucher-save-send-route.cjs","business-introduction-email.js","first-introduction-email.js","requested-introduction-email.js")}
 html=protected[root/"index.html"];gw=protected[root/"gateway.cjs"]
 need(b"require('./acquisition-channel-status.cjs').annotateSearch(db,token,result)" in gw and b"require('./acquisition-channel-status.cjs').contactReview(db,token,state.entry,state,result,review)" in gw,"Unknown authorized acquisition gateway")
 need(m.probe("/admin/",200)==html,"Unexpected served Admin page")
 old={k:m.fetch(BASE,k,pin) for k,pin in OLD.items()}
 new={k:m.fetch(RELEASE,k,pin) for k,pin in NEW.items()}
 previous_schema(m,old["acquisition-contact-review.sql"])
 sql=new["acquisition-contact-views.sql"];installed=state(m,sql)
 if not installed:
  m.psql(dryrun(sql));need(not state(m,sql),"Preflight persisted view schema")
 plan={}
 path=root/"acquisition-channel-status.cjs";raw=m.trusted(path);target=new["acquisition-view-status.cjs"]
 need(raw in (old[path.name],target),"Unknown deployed acquisition adapter")
 plan[path]=(raw,target,path.stat(),None)
 path=root/"style.css";raw=m.trusted(path)
 need(b'href="/admin/staff-v72.css"' in html and m.probe("/admin/staff-v72.css",200)==raw,"Unexpected stylesheet")
 plan[path]=(raw,style(raw,new["acquisition-view-groups.css"]),path.stat(),"/admin/staff-v72.css")
 active=0
 for name,url in (("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")):
  p=root/name
  if not os.path.lexists(p):
   need(name!="app-advertising-studio-v5.js","Missing expected Admin bundle");continue
  before=m.trusted(p);served=None
  if b'src="'+url.encode()+b'"' in html:
   active+=1;need(m.probe(url,200)==before,"Unexpected served bundle");served=url
  revised=bundle(before,old["acquisition-channel-ui.js"],new["acquisition-view-ui.js"])
  plan[p]=(before,revised,p.stat(),served)
 need(active==1,"Unknown active Admin bundle")
 with tempfile.TemporaryDirectory(prefix="teyza-view-check-",dir="/root") as folder:
  for i,(p,(_,after,_,_)) in enumerate(plan.items()):
   if p.suffix==".css":continue
   tmp=Path(folder)/(str(i)+".cjs");tmp.write_bytes(after);m.run([node,"--check",tmp])
 need(all(m.trusted(p)==raw for p,raw in protected.items()),"Protected source changed")
 print("PASS: isolated view ledger, existing contact review and channel controls, area grouping, original directory cursor and email templates.",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no persistent changes or messages.",flush=True);return
 if installed and all(a==b for a,b,_,_ in plan.values()):
  print("ACQUISITION VIEW GROUPS ALREADY INSTALLED.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-view-groups-backup-",dir="/root"))
 for i,(p,(before,_,_,_)) in enumerate(plan.items()):(backup/str(i)).write_bytes(before)
 (backup/"paths.json").write_text(json.dumps([str(p) for p in plan]))
 print("PRIVATE RECOVERY BACKUP:",backup,flush=True)
 changed=[];stopped=False
 try:
  m.run(["systemctl","stop",m.UNIT],90);stopped=True
  need(state(m,sql)==installed,"Concurrent view schema change")
  if not installed:m.psql(sql)
  need(state(m,sql),"View migration not installed")
  for p,(before,after,meta,_) in plan.items():
   if before==after:continue
   need(m.trusted(p)==before,"Concurrent asset change");m.atomic(p,after,meta);changed.append(p)
  m.run(["systemctl","start",m.UNIT],90);stopped=False;m.wait()
  for p,(_,after,_,url) in plan.items():
   need(m.trusted(p)==after,"Installed source differs")
   if url:need(m.probe(url,200)==after,"Updated asset not served")
  need(m.probe("/admin/",200)==html,"Unexpected Admin page")
  m.probe("/admin/directory/contact",401,post=True)
  m.probe("/admin/directory/search",401,post=True)
  previous_schema(m,old["acquisition-contact-review.sql"])
  need(all(m.trusted(p)==raw for p,raw in protected.items()),"Protected source changed")
  m.active(m.MAIL_UNIT)
 except BaseException:
  if not stopped:m.run(["systemctl","stop",m.UNIT],90)
  for p in reversed(changed):
   before,after,meta,_=plan[p];need(m.trusted(p)==after,"Concurrent file change; inspect backup");m.atomic(p,before,meta)
  m.run(["systemctl","start",m.UNIT],90);m.wait()
  print("PREVIOUS ADMIN FILES RESTORED; view ledger retained if committed. Backup:",backup,flush=True);raise
 print("ACQUISITION VIEW GROUPS INSTALLED. No emails, WhatsApp messages, contact permissions, mail worker or existing history changed. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  with tempfile.TemporaryDirectory(prefix="teyza-view-groups-helper-",dir="/root") as folder:deploy(load_helper(folder),args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,TypeError,KeyError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
