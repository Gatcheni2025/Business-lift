#!/usr/bin/env python3
"""Enable the sender's address only in the isolated Administrator Zoho test."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

RELEASE="390c86e84c51179805133aac44004f6a961113f7"
PREVIOUS="2ae4085534644d9baaa8abb14ef909521b0440e3"
PREVIOUS_PIN="bc9d9ef18c9442f6d04234a6a0bece65ffac0637"
PINS={
 "business-mail-zoho-self-test-route.cjs":"b947f645ce181e0490716bdb404387c29ae1cbcd",
 "business-mail-zoho-self-test-ui.js":"33fef856cdaae3cfeecf51816fcf58acf4f35c61",
 "zoho-dashboard-self-test-transport.cjs":"91630efadf09630e0e8034cbd90457827fc3ae9b",
 "business-mail-zoho-self-test-migration.sql":"b174ad947d3b59bb64c0ed228adc24ef47003377",
}
QUEUE="teyza.zoho_dashboard_test_queue(bytea,text)"
TABLE="teyza.zoho_dashboard_test_jobs"
CONSTRAINT="zoho_dashboard_test_jobs_recipient_check"
OLD_CHECK=b"length(recipient)<=254 AND recipient ~ '^[a-z0-9.!#$%&''*+/=?^_~{}|-]+@teyza[.]co[.]za$' AND recipient<>'support@teyza.co.za'"
NEW_CHECK=OLD_CHECK.replace(b" AND recipient<>'support@teyza.co.za'",b"")

def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def one(raw,old,new):
 need(raw.count(old)==1,"Unexpected release anchor")
 return raw.replace(old,new,1)
def full_sql(old):
 return one(one(old,OLD_CHECK,NEW_CHECK),b" OR p_recipient='support@teyza.co.za'",b"")
def expected_migration(old):
 new=full_sql(old);prefix=b"CREATE FUNCTION teyza.zoho_dashboard_test_queue("
 need(new.count(prefix)==1,"Unexpected internal test queue")
 queue=prefix+new.split(prefix,1)[1].split(b"END $$;",1)[0]+b"END $$;"
 return (b"-- Internal Administrator test recipient only; all business rules remain unchanged.\nBEGIN;\nSET LOCAL lock_timeout='5s';\n"
  b"ALTER TABLE "+TABLE.encode()+b" DROP CONSTRAINT "+CONSTRAINT.encode()+b",\n ADD CONSTRAINT "+CONSTRAINT.encode()+b" CHECK("+NEW_CHECK+b");\n"
  +one(queue,b"CREATE FUNCTION",b"CREATE OR REPLACE FUNCTION")+b"\nCOMMIT;\n")
def verify_sources(old,new):
 need(new["business-mail-zoho-self-test-route.cjs"]==one(one(old["business-mail-zoho-route.cjs"],b"&&v!==officialSender&&/",b"&&/"),b"Choose an internal @teyza.co.za test mailbox other than the sender.",b"Choose an internal @teyza.co.za test mailbox."),"Unexpected business route change")
 need(new["business-mail-zoho-self-test-ui.js"]==one(one(old["business-mail-zoho-ui.js"],b"&&v!=='support@teyza.co.za'&&/",b"&&/"),b"testTo.placeholder='your.name@teyza.co.za'",b"testTo.placeholder='support@teyza.co.za'"),"Unexpected business composer change")
 need(new["zoho-dashboard-self-test-transport.cjs"]==one(old["zoho-dashboard-transport.cjs"],b"&&v!=='support@teyza.co.za'&&/",b"&&/"),"Unexpected business mail transport change")
 need(new["business-mail-zoho-self-test-migration.sql"]==expected_migration(old["business-mail-zoho-dashboard.sql"]),"Unexpected database migration")
def constraint_state(m):
 # Let PostgreSQL parse both pinned check expressions; compare its normalized
 # expression rather than relying on hand-written pretty-print formatting.
 q=(b"BEGIN;\nCREATE TEMP TABLE selftest_old_fixture(recipient text CHECK("+OLD_CHECK+b"));\n"
    b"CREATE TEMP TABLE selftest_new_fixture(recipient text CHECK("+NEW_CHECK+b"));\n"
    b"SELECT CASE WHEN c.contype='c' AND c.convalidated AND c.conislocal AND NOT c.connoinherit AND "
    b"c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='recipient')]::smallint[] "
    b"THEN CASE pg_get_expr(c.conbin,c.conrelid) WHEN (SELECT pg_get_expr(conbin,conrelid) FROM pg_constraint WHERE conrelid='pg_temp.selftest_old_fixture'::regclass AND contype='c') THEN 'old' "
    b"WHEN (SELECT pg_get_expr(conbin,conrelid) FROM pg_constraint WHERE conrelid='pg_temp.selftest_new_fixture'::regclass AND contype='c') THEN 'new' ELSE 'unknown' END ELSE 'unknown' END "
    b"FROM pg_constraint c WHERE c.conrelid='"+TABLE.encode()+b"'::regclass AND c.conname='"+CONSTRAINT.encode()+b"';\nROLLBACK;")
 return m.psql(q)
def schema_state(m,z,sql):
 new=full_sql(sql);body=m.function_body(QUEUE)
 if body==z.bodies(sql)[QUEUE]:
  need(z.schema(m,sql) and constraint_state(m)=="old","Unexpected existing test constraint")
  return False
 if body==z.bodies(new)[QUEUE]:
  need(z.schema(m,new) and constraint_state(m)=="new","Unexpected installed test constraint")
  return True
 raise RuntimeError("Unknown internal test queue function")
def load_previous(folder):
 name="install-zoho-dashboard.py"
 raw=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+PREVIOUS+"/tools/vps-deployment/"+name],timeout=50)
 need(blob(raw)==PREVIOUS_PIN,"Pinned Zoho release helper differs")
 p=Path(folder)/name;p.write_bytes(raw)
 spec=importlib.util.spec_from_file_location("zoho_release",p);z=importlib.util.module_from_spec(spec);spec.loader.exec_module(z)
 return z
def deploy(m,z,one_click,patch,apply):
 need(m.show("WorkingDirectory")==str(m.ROOT),"Unexpected Admin installation")
 pid=m.wait();node=Path("/proc",pid,"exe").resolve(strict=True);m.trusted(node)
 need(m.run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
 m.active(m.MAIL_UNIT)
 need(m.mail_show("WorkingDirectory")==str(m.MAIL_ROOT) and m.mail_show("User")==m.mail_show("Group")=="teyza_mail_live" and str(m.NEW_WORKER) in m.mail_show("ExecStart"),"Unexpected live mail installation")
 m.verify_credential_bindings(True);m.verify_grants()
 need(m.trusted(m.PROVIDER)==m.fetch(m.ASSET,m.PROVIDER.name,m.PINS[m.PROVIDER.name]),"Unexpected Brevo provider")
 legacy=m.trusted(m.OLD_WORKER);expected_worker=patch.candidate(m,legacy,m.worker_candidate(legacy))
 need(m.trusted(m.NEW_WORKER)==expected_worker,"Install the exact previous Zoho dashboard release first")
 old={name:m.fetch(z.RELEASE,name,pin) for name,pin in z.PINS.items()}
 new={name:m.fetch(RELEASE,name,pin) for name,pin in PINS.items()}
 verify_sources(old,new)
 old_guard,new_guard,minutes=one_click.match_guard_window(m.function_body(one_click.GUARD),old["business-mail-final.sql"],old["business-mail-one-click.sql"])
 need(one_click.verify_schema(m,new_guard,old_guard),"Existing business authorization differs")
 sql=old["business-mail-zoho-dashboard.sql"];migration=new["business-mail-zoho-self-test-migration.sql"]
 installed=schema_state(m,z,sql);z.inventory(m,True)
 if not installed:
  m.psql(one_click.dryrun(migration));need(not schema_state(m,z,sql),"Preflight persisted schema")
 root=m.ROOT;html=m.trusted(root/"index.html")
 need(b"require('./voucher-save-send-route.cjs').run" in m.trusted(root/"gateway.cjs"),"Unexpected Admin gateway")
 need(m.probe("/admin/",200)==html,"Unexpected served Admin page")
 plan={}
 for path,prior,target in (
  (root/"voucher-save-send-route.cjs",old["business-mail-zoho-route.cjs"],new["business-mail-zoho-self-test-route.cjs"]),
  (m.MAIL_ROOT/"zoho-dashboard-transport.cjs",old["zoho-dashboard-transport.cjs"],new["zoho-dashboard-self-test-transport.cjs"])):
  raw=m.trusted(path);need(raw in (prior,target),"Unexpected installed file: "+str(path));plan[path]=(raw,target,path.stat(),None)
 old_ui=m.hooked(old["business-mail-zoho-ui.js"]);new_ui=m.hooked(new["business-mail-zoho-self-test-ui.js"])
 count=0
 for name,url in (("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")):
  path=root/name
  if not os.path.lexists(path):
   need(name!="app-advertising-studio-v5.js","Missing expected Admin bundle");continue
  raw=m.trusted(path);served=None
  if b'src="'+url.encode()+b'"' in html:
   count+=1;need(m.probe(url,200)==raw,"Unexpected served bundle");served=url
  plan[path]=(raw,z.bundle(m,raw,old_ui,new_ui),path.stat(),served)
 need(count==1,"Unknown active Admin bundle")
 with tempfile.TemporaryDirectory(prefix="teyza-selftest-check-",dir="/root") as folder:
  for i,(_,after,_,_) in enumerate(plan.values()):
   p=Path(folder)/(str(i)+".cjs");p.write_bytes(after);m.run([node,"--check",p])
 print("PASS: only Administrator test-recipient rules changed; business eligibility, rate limits, CRM and "+str(minutes)+"-minute inactivity policy unchanged.",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no persistent changes or emails.",flush=True);return
 if installed and all(a==b for a,b,_,_ in plan.values()):
  print("ZOHO SELF-ADDRESS TEST ALREADY INSTALLED.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-zoho-selftest-backup-",dir="/root"))
 for i,(p,(raw,_,_,_)) in enumerate(plan.items()):(backup/str(i)).write_bytes(raw)
 (backup/"paths.json").write_text(json.dumps([str(p) for p in plan]))
 print("PRIVATE RECOVERY BACKUP:",backup,flush=True)
 changed=[];services_touched=False
 try:
  z.inventory(m,True);services_touched=True
  m.run(["systemctl","stop",m.UNIT],90);m.run(["systemctl","stop",m.MAIL_UNIT],90)
  need(m.mail_show("ActiveState")=="inactive","Mail service did not stop")
  z.inventory(m,True)
  need(schema_state(m,z,sql)==installed,"Concurrent database change")
  if not installed:m.psql(migration)
  need(schema_state(m,z,sql),"Internal test migration not installed")
  for p,(before,after,meta,_) in plan.items():
   if before==after:continue
   need(m.trusted(p)==before,"Concurrent file change");m.atomic(p,after,meta);changed.append(p)
  m.transient_check(node,m.NEW_WORKER,True)
  m.run(["systemctl","start",m.MAIL_UNIT],90);time.sleep(3);m.active(m.MAIL_UNIT)
  m.run(["systemctl","start",m.UNIT],90);m.wait()
  for p,(_,after,_,url) in plan.items():
   need(m.trusted(p)==after,"Installed file differs")
   if url:need(m.probe(url,200)==after,"New browser bundle not served")
  m.probe("/admin/communications/queue",401,post=True)
  need(one_click.verify_schema(m,new_guard,old_guard),"Business authorization changed")
  m.verify_credential_bindings(True);m.active(m.MAIL_UNIT)
 except BaseException:
  if services_touched:
   m.run(["systemctl","stop",m.UNIT],90);m.run(["systemctl","stop",m.MAIL_UNIT],90)
   for p in reversed(changed):
    before,after,meta,_=plan[p];need(m.trusted(p)==after,"Concurrent file change; inspect backup");m.atomic(p,before,meta)
   m.run(["systemctl","start",m.MAIL_UNIT],90);m.active(m.MAIL_UNIT)
   m.run(["systemctl","start",m.UNIT],90);m.wait()
  print("PREVIOUS FILES RESTORED. Internal-test-only schema may remain; no job reset. Backup:",backup,flush=True);raise
 print("ZOHO ADMINISTRATOR SELF-ADDRESS TEST ENABLED. No business email rule changed; no email sent by installer. Backup:",backup,flush=True)

def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);a=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  with tempfile.TemporaryDirectory(prefix="teyza-selftest-helper-",dir="/root") as folder:
   z=load_previous(folder);m=z.load_helper(folder,"brevo");one_click=z.load_helper(folder,"one_click");patch=z.load_helper(folder,"worker")
   deploy(m,z,one_click,patch,a.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,TypeError,KeyError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
