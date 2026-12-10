#!/usr/bin/env python3
"""Deploy the previously tested individual-correspondence and internal-test release.
No directory consent request, marketing enablement, or send during installation."""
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
import time

RELEASE="268d12abc339af58c382ffa83d7e25d762e7e2f9"
PREVIOUS="9bf6bb6f2a7e58c0caba11776fb8f21395262448"
BREVO="046ef29d7a2a3f8ff10a796ade4a822bbb312b13"
HELPERS={
 "brevo":(BREVO,"install-brevo-requested-mail.py","bf692d4e8728a593434809334da634883a11f14a"),
 "one_click":(PREVIOUS,"install-brevo-one-click.py","fa6fce4bc6006ae466d89acf32b705c7bee8ca9a"),
 "worker":(RELEASE,"zoho-dashboard-worker-candidate.py","5c71e0c7f294526f6358a5df3a0fe77f62817310"),
}
PINS={
 "business-mail-zoho-route.cjs":"a7192fdd737cfdb97b8ea7e5d26ce437adf192e2",
 "business-mail-zoho-ui.js":"eb5bdc60ee98ccb019fc4db5aad5467433773fda",
 "business-mail-zoho-dashboard.sql":"a414c122911a7973cdbfad8251d5508b1debd211",
 "zoho-dashboard-transport.cjs":"2885bdbc780ec1eeae2c0a6e691810bf92b2cf91",
 "business-mail-one-click-route.cjs":"0d3007f0d217a7524d43332118eec5f4ad563a02",
 "business-mail-one-click-ui.js":"20797021683fc920f71eb02f5f40939000a80e12",
 "business-mail-one-click.sql":"01dfdc920f7d16b0ea79b05116bf02db100a8ce5",
 "business-mail-final.sql":"8f34f0ffdd48465ec0ec697d440a1b97b13d3379",
}
TABLE="teyza.zoho_dashboard_test_jobs"
WORKER_SIGS={
 "teyza.mail_v6_dashboard_transport(uuid)",
 "teyza.mail_v6_dashboard_finish(uuid,text,text,text)",
 "teyza.zoho_dashboard_test_claim()",
 "teyza.zoho_dashboard_test_allowed(uuid)",
 "teyza.zoho_dashboard_test_finish(uuid,text,text,text)",
}
ADMIN_SIGS={
 "teyza.zoho_dashboard_test_access(bytea)",
 "teyza.zoho_dashboard_test_queue(bytea,text)",
 "teyza.zoho_dashboard_test_status(bytea,uuid)",
}
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def load_helper(folder,key):
 commit,name,pin=HELPERS[key]
 raw=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/tools/vps-deployment/"+name],timeout=50)
 need(blob(raw)==pin,"Pinned helper differs: "+key)
 p=Path(folder)/(key+".py");p.write_bytes(raw)
 spec=importlib.util.spec_from_file_location(key,p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
 return m
def bodies(raw):
 result={}
 for match in re.finditer(rb"CREATE FUNCTION (teyza\.[a-z0-9_]+)\(([^)]*)\)[\s\S]*? AS \$\$([\s\S]*?)\$\$;",raw):
  name,args,body=match.groups()
  types=[x.strip().split()[-1] for x in args.split(b",") if x.strip()]
  sig=name.decode()+"("+b",".join(types).decode()+")"
  need(sig not in result,"Duplicate function in migration")
  result[sig]=body
 need(set(result)==WORKER_SIGS|ADMIN_SIGS,"Unexpected Zoho schema inventory")
 return result
def schema(m,sql):
 expected=bodies(sql)
 existing={sig:m.function_body(sig) for sig in expected}
 table=m.psql("SELECT (to_regclass('"+TABLE+"') IS NOT NULL)::int;")=="1"
 if not table and all(x is None for x in existing.values()):return False
 need(table and existing==expected,"Mixed or unexpected Zoho dashboard schema")
 for sig in sorted(expected):
  yes,no=("teyza_mail_live","teyza_staff_app") if sig in WORKER_SIGS else ("teyza_staff_app","teyza_mail_live")
  q="SELECT (prosecdef AND has_function_privilege('"+yes+"',oid,'EXECUTE') AND NOT has_function_privilege('"+no+"',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))::int FROM pg_proc WHERE oid=to_regprocedure('"+sig+"');"
  need(m.psql(q)=="1","Unexpected Zoho function privileges: "+sig)
 for role in ("teyza_staff_app","teyza_mail_live"):
  for privilege in ("INSERT","UPDATE","DELETE"):
   need(m.psql("SELECT (NOT has_table_privilege('"+role+"','"+TABLE+"','"+privilege+"'))::int;")=="1","Unexpected direct test-table write access")
 return True
def inventory(m,exists):
 m.inventory()
 if exists:
  raw=m.psql("SELECT jsonb_build_object('queued',count(*) FILTER(WHERE status='queued'),'attempting',count(*) FILTER(WHERE status='attempting'),'unconfirmed',count(*) FILTER(WHERE status='unconfirmed')) FROM "+TABLE+";")
  d=json.loads(raw);print("INTERNAL TEST INVENTORY:",json.dumps(d,sort_keys=True),flush=True)
  need(d["queued"]==d["attempting"]==0,"Reconcile queued/attempting internal test mail first")
def bundle(m,raw,old,new):
 if raw.count(new)==1 and old not in raw:return raw
 return m.replace(raw,old,new)
def deploy(m,one,patch,apply):
 need(m.show("WorkingDirectory")==str(m.ROOT),"Unexpected Admin installation")
 pid=m.wait();node=Path("/proc",pid,"exe").resolve(strict=True);m.trusted(node)
 need(m.run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
 m.active(m.MAIL_UNIT)
 need(m.mail_show("WorkingDirectory")==str(m.MAIL_ROOT) and m.mail_show("User")==m.mail_show("Group")=="teyza_mail_live","Unexpected mail worker installation")
 need(str(m.NEW_WORKER) in m.mail_show("ExecStart"),"Brevo worker must be installed first")
 config=("[Service]\nExecStart=\nExecStart="+str(node)+" "+str(m.NEW_WORKER)+"\nLoadCredential=brevo.key:"+str(m.KEY)+"\nTimeoutStopSec=60s\n").encode()
 need(m.trusted(m.DROP)==config,"Unexpected existing mail unit override")
 m.verify_credential_bindings(True);m.verify_grants()
 need(m.trusted(m.PROVIDER)==m.fetch(m.ASSET,m.PROVIDER.name,m.PINS[m.PROVIDER.name]),"Unexpected Brevo adapter")
 assets={name:m.fetch(RELEASE,name,pin) for name,pin in PINS.items()}
 old,new,minutes=one.match_guard_window(m.function_body(one.GUARD),assets["business-mail-final.sql"],assets["business-mail-one-click.sql"])
 need(one.verify_schema(m,new,old),"One-click release must already be deployed")
 print("PASS: existing "+str(minutes)+"-minute inactivity policy retained.",flush=True)
 sql=assets["business-mail-zoho-dashboard.sql"]
 exists=schema(m,sql);inventory(m,exists)
 if not exists:
  m.psql(one.dryrun(sql));need(not schema(m,sql),"Preflight persisted the schema")
 legacy=m.trusted(m.OLD_WORKER);base_worker=m.worker_candidate(legacy)
 worker=m.trusted(m.NEW_WORKER);candidate=patch.candidate(m,legacy,base_worker)
 need(worker in (base_worker,candidate),"Unexpected existing mail worker")
 module=m.MAIL_ROOT/"zoho-dashboard-transport.cjs";module_raw=assets[module.name]
 module_before=m.trusted(module) if os.path.lexists(module) else None
 need(module_before is None or module_before==module_raw,"Unexpected Zoho transport module")
 need(worker!=candidate or (module_before==module_raw and exists),"Partial worker installation")
 root=m.ROOT;html=m.trusted(root/"index.html");gateway=m.trusted(root/"gateway.cjs")
 need(b"require('./voucher-save-send-route.cjs').run" in gateway,"Unexpected Admin mail gateway")
 need(m.probe("/admin/",200)==html,"Unexpected served Admin page")
 routepath=root/"voucher-save-send-route.cjs";route_before=m.trusted(routepath);route_new=assets["business-mail-zoho-route.cjs"]
 need(route_before in (assets["business-mail-one-click-route.cjs"],route_new),"Unexpected deployed correspondence route")
 old_ui=m.hooked(assets["business-mail-one-click-ui.js"]);new_ui=m.hooked(assets["business-mail-zoho-ui.js"])
 plan={routepath:(route_before,route_new,routepath.stat(),None),m.NEW_WORKER:(worker,candidate,m.NEW_WORKER.stat(),None)}
 active=0
 for name,url in (("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")):
  path=root/name
  if not os.path.lexists(path):
   need(name!="app-advertising-studio-v5.js","Missing expected browser asset");continue
  raw=m.trusted(path);served=None
  if b'src="'+url.encode()+b'"' in html:
   active+=1;need(m.probe(url,200)==raw,"Unexpected served Admin bundle");served=url
  plan[path]=(raw,bundle(m,raw,old_ui,new_ui),path.stat(),served)
 need(active==1,"Unknown active browser asset")
 with tempfile.TemporaryDirectory(prefix="teyza-zoho-check-",dir="/root") as folder:
  for i,raw in enumerate([module_raw]+[x[1] for x in plan.values()]):
   p=Path(folder)/(str(i)+".cjs");p.write_bytes(raw);m.run([node,"--check",p])
 m.transient_check(node,m.NEW_WORKER,True)
 print("PASS: existing credential refresh, Zoho inbox, Brevo checks, JavaScript and reversible Zoho schema. Outbound Zoho CREATE permission still needs an authorized internal send.",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no persistent changes or emails.",flush=True);return
 if exists and module_before==module_raw and all(a==b for a,b,_,_ in plan.values()):
  print("ZOHO DASHBOARD ALREADY INSTALLED; internal test still required.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-zoho-dashboard-backup-",dir="/root"))
 for i,(path,(raw,_,_,_)) in enumerate(plan.items()):(backup/str(i)).write_bytes(raw)
 (backup/"paths.json").write_text(json.dumps([str(p) for p in plan]))
 print("PRIVATE RECOVERY BACKUP:",backup,flush=True)
 changed=[];created=False;services_touched=False
 try:
  inventory(m,exists)
  services_touched=True
  m.run(["systemctl","stop",m.UNIT],90)
  m.run(["systemctl","stop",m.MAIL_UNIT],90)
  need(m.mail_show("ActiveState")=="inactive","Mail service did not stop")
  inventory(m,exists)
  if not exists:
   need(not schema(m,sql),"Concurrent schema change");m.psql(sql)
  need(schema(m,sql),"Zoho dashboard schema missing")
  if module_before is None:
   need(not os.path.lexists(module),"Concurrent module creation")
   m.atomic(module,module_raw,m.OLD_WORKER.stat());created=True
  for path,(before,after,meta,_) in plan.items():
   if before==after:continue
   need(m.trusted(path)==before,"Concurrent production change")
   m.atomic(path,after,meta);changed.append(path)
  m.transient_check(node,m.NEW_WORKER,True)
  m.run(["systemctl","start",m.MAIL_UNIT],90);time.sleep(3);m.active(m.MAIL_UNIT)
  m.run(["systemctl","start",m.UNIT],90);m.wait()
  for path,(_,after,_,url) in plan.items():
   need(m.trusted(path)==after,"Installed file differs")
   if url:need(m.probe(url,200)==after,"Updated Admin asset not served")
  m.probe("/admin/communications/queue",401,post=True);m.verify_credential_bindings(True);m.active(m.MAIL_UNIT)
 except BaseException:
  if services_touched:
   m.run(["systemctl","stop",m.UNIT],90);m.run(["systemctl","stop",m.MAIL_UNIT],90)
   for path in reversed(changed):
    before,after,meta,_=plan[path];need(m.trusted(path)==after,"Concurrent production change; inspect backup");m.atomic(path,before,meta)
   if created:module.unlink()
   m.run(["systemctl","start",m.MAIL_UNIT],90);m.active(m.MAIL_UNIT)
   m.run(["systemctl","start",m.UNIT],90);m.wait()
  print("PREVIOUS ADMIN AND MAIL WORKER RESTORED. Additive schema may remain; no mail jobs reset. Backup:",backup,flush=True);raise
 print("ZOHO INDIVIDUAL CORRESPONDENCE AND INTERNAL TEST COMPOSER INSTALLED. Brevo retained for opted-in offers; no emails sent by installer. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  with tempfile.TemporaryDirectory(prefix="teyza-zoho-helper-",dir="/root") as folder:
   m=load_helper(folder,"brevo");one=load_helper(folder,"one_click");patch=load_helper(folder,"worker")
   deploy(m,one,patch,args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
