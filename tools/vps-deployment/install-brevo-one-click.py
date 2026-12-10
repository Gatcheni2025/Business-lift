#!/usr/bin/env python3
"""Deploy the validated stored-permission composer without changing the Brevo transport."""
import argparse
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

RELEASE="8d9d0d8c79615edf527bf8915155982c8a9f3971"
PREVIOUS="046ef29d7a2a3f8ff10a796ade4a822bbb312b13"
HELPER_PIN="bf692d4e8728a593434809334da634883a11f14a"
PINS={
 "business-mail-one-click-route.cjs":"0d3007f0d217a7524d43332118eec5f4ad563a02",
 "business-mail-one-click-ui.js":"20797021683fc920f71eb02f5f40939000a80e12",
 "business-mail-one-click.sql":"01dfdc920f7d16b0ea79b05116bf02db100a8ce5",
 "business-mail-final.sql":"8f34f0ffdd48465ec0ec697d440a1b97b13d3379",
}
OLD_ROUTE_PIN="344b502146e2cc15f338437a1dee44fd202399be"
OLD_UI_PIN="fc44cc0fddfe1b8b2414b1c148a4cfee41f8233f"
GUARD="teyza.mail_v6_allowed(uuid)"
QUEUE="teyza.business_mail_offer_queue(bytea,text,text,jsonb,text,text)"
TABLE="teyza.business_mail_offer_authorization"

def guard_body(raw):
 prefix=b"CREATE OR REPLACE FUNCTION teyza.mail_v6_allowed("
 if raw.count(prefix)!=1:raise RuntimeError("Unknown worker eligibility source")
 return raw.split(prefix,1)[1].split(b" AS $$",1)[1].split(b"$$;",1)[0]

# Recognize only the two reviewed production inactivity variants. Keep all
# other eligibility predicates byte-for-byte identical to the pinned release.
IDLE_ANCHOR=b"s.last_activity_at>statement_timestamp()-interval '5 minutes'"

def guard_with_window(raw,minutes):
 if minutes not in (5,10):raise RuntimeError("Unknown inactivity window")
 if guard_body(raw).count(IDLE_ANCHOR)!=1 or raw.count(IDLE_ANCHOR)!=1:
  raise RuntimeError("Unexpected inactivity guard anchor")
 return raw.replace(IDLE_ANCHOR,IDLE_ANCHOR.replace(b"5 minutes",str(minutes).encode()+b" minutes"),1)

def match_guard_window(current,old,sql):
 for minutes in (5,10):
  old_variant=guard_with_window(old,minutes)
  new_variant=guard_with_window(sql,minutes)
  if current in (guard_body(old_variant),guard_body(new_variant)):
   return old_variant,new_variant,minutes
 raise RuntimeError("Existing worker eligibility differs beyond reviewed inactivity window")

def queue_body(raw):
 prefix=b"CREATE FUNCTION teyza.business_mail_offer_queue("
 if raw.count(prefix)!=1:raise RuntimeError("Unknown one-click queue source")
 return raw.split(prefix,1)[1].split(b" AS $$",1)[1].split(b"$$;",1)[0]

def dryrun(raw):
 if raw.count(b"COMMIT;")!=1:raise RuntimeError("Unknown migration transaction")
 return raw.replace(b"COMMIT;",b"ROLLBACK;",1)

def load_helper(folder):
 raw=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+PREVIOUS+"/tools/vps-deployment/install-brevo-requested-mail.py"],timeout=50)
 import hashlib
 if hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()!=HELPER_PIN:raise RuntimeError("Pinned deployment helper differs")
 path=Path(folder)/"brevo_helper.py";path.write_bytes(raw)
 spec=importlib.util.spec_from_file_location("brevo_helper",path)
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
 return m

def verify_schema(m,sql,old):
 current=m.function_body(GUARD);q=m.function_body(QUEUE)
 table=m.psql("SELECT (to_regclass('"+TABLE+"') IS NOT NULL)::int;")=="1"
 if not table and q is None:
  m.need(current==guard_body(old),"Existing worker eligibility differs")
  return False
 m.need(table and q==queue_body(sql) and current==guard_body(sql),"Mixed or unexpected one-click schema")
 m.need(m.psql("SELECT (has_function_privilege('teyza_staff_app','"+QUEUE+"','EXECUTE') AND NOT has_table_privilege('teyza_staff_app','"+TABLE+"','INSERT') AND NOT has_table_privilege('teyza_mail_live','"+TABLE+"','INSERT') AND has_function_privilege('teyza_mail_live','"+GUARD+"','EXECUTE') AND NOT EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=to_regprocedure('"+QUEUE+"') AND a.grantee=0 AND a.privilege_type='EXECUTE'))::int;")=="1","Unexpected queue privileges")
 return True

def deploy(m,apply):
 m.need(m.show("WorkingDirectory")==str(m.ROOT),"Unexpected Admin installation")
 pid=m.wait();node=Path("/proc",pid,"exe").resolve(strict=True);m.trusted(node)
 m.need(m.run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
 m.active(m.MAIL_UNIT)
 m.need(m.mail_show("WorkingDirectory")==str(m.MAIL_ROOT) and str(m.NEW_WORKER) in m.mail_show("ExecStart"),"Brevo outbound must already be installed")
 m.verify_credential_bindings(True)
 m.verify_grants()
 m.need(m.trusted(m.PROVIDER)==m.fetch(m.ASSET,m.PROVIDER.name,m.PINS[m.PROVIDER.name]),"Unexpected Brevo provider")
 m.need(m.trusted(m.NEW_WORKER)==m.worker_candidate(m.trusted(m.OLD_WORKER)),"Unexpected live Brevo worker")
 m.inventory()
 assets={name:m.fetch(RELEASE,name,pin) for name,pin in PINS.items()}
 old,sql,minutes=match_guard_window(m.function_body(GUARD),assets["business-mail-final.sql"],assets["business-mail-one-click.sql"])
 print("PASS: exact worker eligibility matches reviewed "+str(minutes)+"-minute inactivity policy; preserving it.",flush=True)
 exists=verify_schema(m,sql,old)
 if not exists:
  m.psql(dryrun(sql));m.need(not verify_schema(m,sql,old),"Preflight persisted schema")
 root=m.ROOT
 gateway=m.trusted(root/"gateway.cjs");html=m.trusted(root/"index.html")
 m.need(b"require('./voucher-save-send-route.cjs').run" in gateway,"Unexpected queue route")
 m.need(m.probe("/admin/",200)==html,"Unexpected served Admin HTML")
 routepath=root/"voucher-save-send-route.cjs";before=m.trusted(routepath)
 newroute=assets["business-mail-one-click-route.cjs"]
 m.need(m.blob(before)==OLD_ROUTE_PIN or before==newroute,"Unexpected deployed correspondence route")
 oldui=m.hooked(m.fetch(PREVIOUS,m.UI,OLD_UI_PIN));newui=m.hooked(assets["business-mail-one-click-ui.js"])
 plan={routepath:(before,newroute,routepath.stat(),None)}
 active=0
 for name,route in (("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")):
  path=root/name
  if not os.path.lexists(path):
   m.need(name!="app-advertising-studio-v5.js","Missing expected Admin asset");continue
  raw=m.trusted(path);served=None
  if b'src="'+route.encode()+b'"' in html:
   active+=1;m.need(m.probe(route,200)==raw,"Unexpected served bundle");served=route
  revised=raw if raw.count(newui)==1 and oldui not in raw else m.replace(raw,oldui,newui)
  plan[path]=(raw,revised,path.stat(),served)
 m.need(active==1,"Unknown active Admin bundle")
 with tempfile.TemporaryDirectory(prefix="teyza-one-click-check-",dir="/root") as folder:
  for i,(_,after,_,_) in enumerate(plan.values()):
   p=Path(folder)/(str(i)+".cjs");p.write_bytes(after);m.run([node,"--check",p])
 print("PASS: current Brevo worker, exact release, queue permissions, reversible schema and Admin bundles.",flush=True)
 print("Existing verified permission records (active):",m.psql("SELECT count(*) FROM teyza.voucher_campaign_permission WHERE revoked_at IS NULL;"),flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no persistent changes and no email sent.",flush=True);return
 if exists and all(before==after for before,after,_,_ in plan.values()):
  print("ONE-CLICK BREVO COMPOSER ALREADY INSTALLED.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-one-click-backup-",dir="/root"))
 for i,(p,(before,_,_,_)) in enumerate(plan.items()):(backup/str(i)).write_bytes(before)
 (backup/"paths.json").write_text(json.dumps([str(p) for p in plan]))
 (backup/"previous-worker-guard.sql").write_bytes(b"CREATE OR REPLACE FUNCTION teyza.mail_v6_allowed("+old.split(b"CREATE OR REPLACE FUNCTION teyza.mail_v6_allowed(",1)[1].split(b"$$;",1)[0]+b"$$;\n")
 print("PRIVATE RECOVERY BACKUP:",backup,flush=True)
 changed=[];stopped=False
 try:
  m.inventory()
  m.run(["systemctl","stop",m.UNIT],90);stopped=True
  m.inventory()
  if not exists:
   m.need(not verify_schema(m,sql,old),"Concurrent schema modification");m.psql(sql)
  m.need(verify_schema(m,sql,old),"One-click authorization schema missing")
  for p,(before,after,meta,_) in plan.items():
   if before==after:continue
   m.need(m.trusted(p)==before,"Concurrent Admin source modification")
   m.atomic(p,after,meta);changed.append(p)
  m.run(["systemctl","start",m.UNIT],90);stopped=False;m.wait()
  for p,(_,after,_,route) in plan.items():
   m.need(m.trusted(p)==after,"Unexpected installed Admin file")
   if route:m.need(m.probe(route,200)==after,"Updated browser asset not served")
  m.probe("/admin/communications/queue",401,post=True)
  m.active(m.MAIL_UNIT)
 except BaseException:
  if not stopped:m.run(["systemctl","stop",m.UNIT],90)
  for p in reversed(changed):
   before,after,meta,_=plan[p];m.need(m.trusted(p)==after,"Concurrent update; inspect backup");m.atomic(p,before,meta)
  m.run(["systemctl","start",m.UNIT],90);m.wait()
  print("PREVIOUS ADMIN FILES RESTORED. Additive schema may remain; no queued jobs reset. Backup:",backup,flush=True);raise
 print("ONE-CLICK BREVO COMPOSER INSTALLED FOR VERIFIED PERMISSION. Zoho and Brevo transport unchanged; installer queued no mail. Backup:",backup,flush=True)

def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);a=p.parse_args()
 os.umask(0o077)
 if os.geteuid()!=0:raise RuntimeError("Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  with tempfile.TemporaryDirectory(prefix="teyza-one-click-helper-",dir="/root") as folder:deploy(load_helper(folder),a.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,TypeError,KeyError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
