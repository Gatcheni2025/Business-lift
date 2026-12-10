#!/usr/bin/env python3
"""Read submitted business records directly; leave approvals, billing and authentication intact."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time

ASSET="0e748a2959630fa856b6fc45755edd7f26937911"
REL="services/teyza-staff-campaigns/"
PINS={
 "live-business-registration-feed.sql":"185eb1a030076c10d3d59ee3def5f26c0bb0cd41",
 "live-business-registration-feed.cjs":"6079044b2884ba1455754aedd852f42ddfee54d5"
}
ROOT=Path("/opt/teyza-staff-v72-email-411566186bb8da63")
UNIT="teyza-staff.service"
ORIGIN="https://admin.teyza.co.za"
VIEW="teyza_registration.dashboard_business_rows_v1"
FUNC="teyza.dashboard_business_feed_v1(bytea,text,integer)"
SQL_CMD=["runuser","-u","postgres","--","psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-d","teyza_staff"]
ROUTE=b"}else if(req.method==='POST'&&req.url==='/admin/registrations/list'){"
OLD=b"const id=await auth.session(token);requireAdmin(id);result=await registrations(id,token,await jsonBody(req));if(!same(await auth.session(token),id))throw err(403,'Session changed.');"
NEW=b"const id=await auth.session(token);requireAdmin(id);result=await require('./live-business-registration-feed.cjs').registrations(db,id,token,await jsonBody(req));if(!same(await auth.session(token),id))throw err(403,'Session changed.');"
HTML_PATCHES=(
 (b"Live totals once the Teyza App registration feed is connected.",b"Live submitted business registrations from Teyza's current registration service."),
 (b"<span>Registered businesses</span>",b"<span>Business registrations</span>"),
 (b"<small>All registration sources</small>",b"<small>Submitted applications, including approved businesses</small>"),
 (b"<small>Direct app registrations</small>",b"<small>Self-registered through the app-linked website</small>"),
 (b"<h2>Recent business registrations</h2>",b"<h2>App &amp; website business registrations</h2>"),
 (b"Direct app sign-ups and confirmed referrals, separate from directory prospects.",b"Submitted applications and approved businesses, newest registration first."),
 (b"<th>Business</th><th>Province</th><th>Registration source</th><th>Status</th><th>Registered (SAST)</th>",b"<th>Business</th><th>Area</th><th>Province</th><th>Registration source</th><th>Status</th><th>Registration date (SAST)</th>"),
 (b"Read-only registrations. Source attribution comes from the registration service, not directory or outreach matches.",b"Read-only current VPS submissions. Includes business signup through the app-linked website; not shopper accounts, unsubmitted drafts or unreconciled historical accounts. Registration date is the stored submission date. Unknown areas and sources remain unconfirmed.")
)
UI_PATCHES=(
 (b"App registrations not connected yet. The mobile registration feed must be integrated before actual totals and businesses appear here.",b"Business registration feed unavailable. Refresh to retry."),
 (b"if(!['connected','stale'].includes(r.feed)||!r.counts",b"if(r.coverage!=='vps_business_submissions'||r.feed!=='connected'||!r.counts"),
 (b"'App registration feed connected. '",b"'Live business registrations connected. '"),
 (b"'Last synchronized: '+when(r.lastSyncedAt)",b"'Last checked (SAST): '+teyzaRegistrationDate(r.lastSyncedAt)"),
 (b"const values=[item.business_name,item.province||'Not confirmed',registrationSourceLabels[item.source]||'Source not confirmed',registrationStatusLabels[item.status]||'Status not confirmed',when(item.registered_at)]",b"const values=[item.business_name,item.area||'Not confirmed',item.province||'Not confirmed',registrationSourceLabels[item.source]||'Source not confirmed',registrationStatusLabels[item.status]||'Status not confirmed',teyzaRegistrationDate(item.registered_at)]"),
 (b"['Business','Province','Source','Status','Registered'][i]",b"['Business','Area','Province','Source','Status','Registered'][i]"),
 (b"if(i===2||i===3)span.className='registration-pill '+((item.status==='approved'&&i===3)||(item.source==='self_registered'&&i===2)?'reg-green':item.status==='pending'&&i===3?'reg-amber':'reg-blue')",b"if(i===3||i===4)span.className='registration-pill '+((item.status==='approved'&&i===4)||(item.source==='self_registered'&&i===3)?'reg-green':item.status==='pending'&&i===4?'reg-amber':'reg-blue')"),
 (b"pending:'Awaiting approval',approved:'Approved',rejected:'Rejected',suspended:'Suspended'",b"pending:'Submitted - awaiting review',approved:'Approved',rejected:'Rejected',needs_correction:'Needs correction',suspended:'Suspended'"),
 (b"['Direct app registrations',c.selfRegistered",b"['Self-registered businesses',c.selfRegistered"),
 (b"All registered businesses by confirmed source.",b"Current submitted businesses by recorded source.")
)
DATE_ANCHOR=b"async function loadRegistrations(offset=0){"
DATE_HELPER=b"""function teyzaRegistrationDate(value){const d=new Date(value);return value&&Number.isFinite(d.getTime())?new Intl.DateTimeFormat('en-ZA',{timeZone:'Africa/Johannesburg',dateStyle:'medium',timeStyle:'short'}).format(d):'Not confirmed';}
"""
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def run(args,timeout=60,data=None):
 return subprocess.check_output([str(a) for a in args],input=data,timeout=timeout)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def trusted(p):
 need(p.is_file() and not p.is_symlink(),"Unexpected file: "+str(p))
 for item in (p,*p.parents):
  st=item.stat()
  need(st.st_uid==0 and not st.st_mode&0o022,"Unexpected permissions: "+str(item))
 return p.read_bytes()
def fetch(name):
 raw=run(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+ASSET+"/"+REL+name],50)
 need(blob(raw)==PINS[name],"Pinned source differs: "+name)
 return raw
def atomic(p,raw,meta):
 fd,tmp=tempfile.mkstemp(prefix=".teyza-registration-feed-",dir=p.parent)
 try:
  with os.fdopen(fd,"wb") as f:
   os.fchown(f.fileno(),meta.st_uid,meta.st_gid)
   os.fchmod(f.fileno(),meta.st_mode&0o777)
   f.write(raw);f.flush();os.fsync(f.fileno())
  os.replace(tmp,p)
 finally:
  if os.path.lexists(tmp):os.unlink(tmp)
def exact(raw,before,after):
 if raw.count(after)==1 and before not in raw:return raw
 need(raw.count(before)==1 and after not in raw,"Unknown registration patch anchor: "+before[:100].decode(errors="replace"))
 return raw.replace(before,after,1)
def gateway_candidate(raw):
 need(raw.count(ROUTE)==1,"Unknown registration route")
 a=raw.index(ROUTE)+len(ROUTE);b=raw.index(b"}else if(req.method",a)
 return raw[:a]+exact(raw[a:b],OLD,NEW)+raw[b:]
def html_candidate(raw):
 for before,after in HTML_PATCHES:raw=exact(raw,before,after)
 return raw
def browser_candidate(raw):
 for before,after in UI_PATCHES:raw=exact(raw,before,after)
 need(raw.count(DATE_ANCHOR)==1,"Unknown registration loader")
 if raw.count(DATE_HELPER)==1:
  need(raw.count(DATE_HELPER+DATE_ANCHOR)==1,"Misplaced date helper")
  return raw
 need(b"function teyzaRegistrationDate(" not in raw,"Unknown date helper")
 return raw.replace(DATE_ANCHOR,DATE_HELPER+DATE_ANCHOR,1)
def psql(sql):
 return run(SQL_CMD,timeout=90,data=sql if isinstance(sql,bytes) else sql.encode()).decode().strip()
def schema_state():
 state=psql("SELECT concat((to_regclass('"+VIEW+"') IS NOT NULL)::int,(to_regprocedure('"+FUNC+"') IS NOT NULL)::int);")
 need(state in ("00","11"),"Partial registration feed schema; inspect before deployment")
 return state=="11"
def inventory(sql):
 # Compare the deployed view against the pinned definition compiled in a
 # temporary schema. Return aggregate counts only, never customer data.
 start=b"CREATE VIEW "+VIEW.encode()+b" AS"
 need(sql.count(start)==1,"Unexpected view source")
 view_query=sql.split(start,1)[1].split(b";",1)[0]
 body=sql.split(b" AS $$",1)[1].split(b"$$;",1)[0]
 digest=hashlib.md5(body).hexdigest()
 checks=(
 "SELECT (pg_get_viewdef('"+VIEW+"'::regclass,false)=pg_get_viewdef('pg_temp.teyza_feed_expected'::regclass,false))::int;\n"
 "SELECT (md5(prosrc)='"+digest+"' AND prosecdef AND has_function_privilege('teyza_staff_app',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))::int FROM pg_proc WHERE oid=to_regprocedure('"+FUNC+"');\n"
 "SELECT (NOT has_table_privilege('teyza_staff_app','"+VIEW+"','SELECT,INSERT,UPDATE,DELETE'))::int;\n"
 "SELECT jsonb_build_object('submittedBusinesses',count(*),'pending',count(*) FILTER(WHERE status='pending'),'approved',count(*) FILTER(WHERE status='approved'),'withSavedArea',count(*) FILTER(WHERE area IS NOT NULL),'withRegistrationDate',count(registered_at),'duplicateKeys',count(*)-count(DISTINCT row_key)) FROM "+VIEW+";\n"
 ).encode()
 return b"CREATE TEMP VIEW teyza_feed_expected AS"+view_query+b";\n"+checks
def verify_inventory(output):
 lines=output.splitlines()
 need(len(lines)==4 and lines[:3]==["1","1","1"],"Unexpected registration view or permissions")
 totals=json.loads(lines[3])
 need(totals["duplicateKeys"]==0 and totals["withRegistrationDate"]==totals["submittedBusinesses"],"Unexpected duplicate or undated registration rows")
 print("LIVE REGISTRATION INVENTORY:",json.dumps(totals,sort_keys=True),flush=True)
def preview_schema(sql,existed):
 checks=inventory(sql)
 if existed:
  verify_inventory(psql(b"BEGIN; SET LOCAL statement_timeout='45s';\n"+checks+b"ROLLBACK;\n"))
 else:
  need(sql.count(b"COMMIT;")==1 and sql.count(b"BEGIN;")==1,"Unexpected migration transaction")
  dry=sql.replace(b"BEGIN;",b"BEGIN; SET LOCAL statement_timeout='45s';",1).replace(b"COMMIT;",checks+b"ROLLBACK;",1)
  verify_inventory(psql(dry))
  need(not schema_state(),"Preflight unexpectedly persisted schema")
def show(prop):
 return run(["systemctl","show",UNIT,"-p",prop,"--value"]).decode().strip()
def wait():
 for _ in range(25):
  if subprocess.run(["systemctl","is-active","--quiet",UNIT],check=False).returncode==0:
   pid=show("MainPID")
   if pid.isdigit() and int(pid)>1 and Path("/proc",pid,"exe").exists():return pid
  time.sleep(1)
 raise RuntimeError("Staff service inactive")
def probe(route,expected,post=False):
 cmd=["curl","--disable","--proto","=https","-sS","--max-time","20","-H","Cache-Control: no-cache"]
 if post:cmd+=["-H","X-Teyza-Admin: 1","-H","Origin: "+ORIGIN,"-H","Content-Type: application/json","--data","{}"]
 for delay in (2,4,8,16):
  time.sleep(delay)
  raw=run(cmd+["-w","\n%{http_code}",ORIGIN+route],25)
  body,status=raw.rsplit(b"\n",1)
  if status==b"429":continue
  need(status==str(expected).encode(),"Unexpected public HTTP status: "+route+" "+status.decode(errors="replace"))
  print("OFFICIAL ADMIN PROBE:",route,"HTTP",expected,flush=True)
  return body
 raise RuntimeError("Admin probe rate limited")
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  need(show("WorkingDirectory")==str(ROOT),"Unexpected staff installation")
  pid=wait();node=Path("/proc",pid,"exe").resolve(strict=True);trusted(node)
  need(run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
  protected={ROOT/k:trusted(ROOT/k) for k in ("auth.cjs","directory.cjs","style.css","acquisition-channel-status.cjs","admin-acquisition-overview.cjs","business-introduction-email.js","registrations.cjs")}
  gw=ROOT/"gateway.cjs";raw=trusted(gw);plan={gw:(raw,gateway_candidate(raw),gw.stat(),None)}
  adapter=ROOT/"live-business-registration-feed.cjs";after=fetch(adapter.name)
  before=trusted(adapter) if os.path.lexists(adapter) else None
  need(before in (None,after),"Unknown live registration adapter")
  plan[adapter]=(before,after,adapter.stat() if before is not None else gw.stat(),None)
  htmlpath=ROOT/"index.html";html=trusted(htmlpath)
  need(probe("/admin/",200)==html,"Existing Admin HTML differs")
  plan[htmlpath]=(html,html_candidate(html),htmlpath.stat(),"/admin/")
  active=0
  for name,route in (("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")):
   path=ROOT/name
   if not os.path.lexists(path):
    need(name!="app-advertising-studio-v5.js","Current Admin bundle missing")
    continue
   raw=trusted(path)
   # Patch the active asset, and also any alternate installed idle bundle.
   if b'src="'+route.encode()+b'"' in html:
    active+=1;need(probe(route,200)==raw,"Active browser asset differs");served=route
   else:served=None
   plan[path]=(raw,browser_candidate(raw),path.stat(),served)
  need(active==1,"Unknown active Admin browser bundle")
  sql=fetch("live-business-registration-feed.sql")
  # The live role needs schema visibility only for the existing staff schema;
  # grant no direct access to the registration schema or its tables.
  need(psql("SELECT has_schema_privilege('teyza_staff_app','teyza','USAGE')::int;")=="1","Staff schema usage unavailable")
  with tempfile.TemporaryDirectory(prefix="teyza-registration-feed-check-",dir="/root") as tmp:
   for i,(path,(_,data,_,_)) in enumerate(plan.items()):
    if path.suffix not in (".js",".cjs"):continue
    check=Path(tmp)/(str(i)+".cjs");check.write_bytes(data);run([node,"--check",check])
  existed=schema_state();preview_schema(sql,existed)
  need(all(trusted(p)==v for p,v in protected.items()),"Concurrent protected-source change")
  print("PASS: Live registration projection, area/date display, restricted access and protected Admin assets.",flush=True)
  if args.operation=="preflight":
   print("PREFLIGHT COMPLETE; no production files or registration records changed.",flush=True);return
  backup=Path(tempfile.mkdtemp(prefix="teyza-registration-feed-backup-",dir="/root"))
  for i,(path,(before,_,_,_)) in enumerate(plan.items()):
   if before is not None:(backup/str(i)).write_bytes(before)
  (backup/"paths.json").write_text(json.dumps([str(p) for p in plan]))
  (backup/"previously_absent.json").write_text(json.dumps([str(p) for p,v in plan.items() if v[0] is None]))
  changed=[]
  try:
   if not existed:
    need(not schema_state(),"Concurrent schema change");psql(sql)
   need(schema_state(),"Feed schema not installed");preview_schema(sql,True)
   for path,(before,after,meta,_) in plan.items():
    if before==after:continue
    need((trusted(path) if os.path.lexists(path) else None)==before,"Concurrent source change: "+path.name)
    atomic(path,after,meta);changed.append(path)
   if changed:run(["systemctl","restart",UNIT]);wait()
   for path,(_,after,_,route) in plan.items():
    need(trusted(path)==after,"Installed source differs")
    if route:need(probe(route,200)==after,"Live Admin asset differs")
   probe("/admin/registrations/list",401,post=True)
   need(all(trusted(p)==v for p,v in protected.items()),"Protected source changed")
  except BaseException:
   for path in reversed(changed):
    before,after,meta,_=plan[path];need(trusted(path)==after,"Concurrent source change; inspect backup")
    if before is None:path.unlink()
    else:atomic(path,before,meta)
   if changed:run(["systemctl","restart",UNIT]);wait()
   print("PREVIOUS ADMIN ASSETS RESTORED; additive read-only schema retained if committed. Backup:",backup,flush=True);raise
  print("LIVE BUSINESS REGISTRATION FEED INSTALLED. Registration records, approvals, authentication, communication history and payments unchanged. Backup:",backup,flush=True)
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
