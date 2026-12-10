#!/usr/bin/env python3
"""Place direct-email review fields beside Send email without changing sending eligibility."""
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

BASE="36a5d89b73062520e3625d453bdd39036f3c2d28"
ASSET="baae6305f3c53729231416b1329c90acc8876817"
REL="services/teyza-staff-campaigns/"
UI="business-mail-manual-ui.js"
ROUTE="business-mail-voucher-copy-route.cjs"
PINS={UI:("65e61301d504b80472c5838837ffeac4891fcfa7","b0a5923ec9e70d973632152a603f0928d2e9164d")}
ROUTE_PIN="344b502146e2cc15f338437a1dee44fd202399be"
HOOK=b"  view(composerChannel==='email');"
HOOK_NEW=HOOK+b"\n  refreshTeyzaWhatsAppSent();"
WA_PIN="9799ed8b9759e280cd38f5beed4a7e501da56fb0"
EMAIL_PIN="8cf386fdb135a1f5bd44aa00fa70b744b1d6b99f"
ROOT=Path("/opt/teyza-staff-v72-email-411566186bb8da63")
UNIT="teyza-staff.service"
ORIGIN="https://admin.teyza.co.za"
SQL_CMD=["runuser","-u","postgres","--","psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-d","teyza_staff"]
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
def fetch(commit,name,pin):
 raw=run(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+REL+name],50)
 need(blob(raw)==pin,"Pinned email composer source differs")
 return raw
def atomic(p,raw,meta):
 fd,tmp=tempfile.mkstemp(prefix=".teyza-email-controls-",dir=p.parent)
 try:
  with os.fdopen(fd,"wb") as f:
   os.fchown(f.fileno(),meta.st_uid,meta.st_gid)
   os.fchmod(f.fileno(),meta.st_mode&0o777)
   f.write(raw);f.flush();os.fsync(f.fileno())
  os.replace(tmp,p)
 finally:
  if os.path.lexists(tmp):os.unlink(tmp)
def psql(sql):
 return run(SQL_CMD,timeout=90,data=sql if isinstance(sql,bytes) else sql.encode()).decode().strip()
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
def candidate(raw,before,after):
 if raw.count(after)==1 and before not in raw:return raw
 need(raw.count(before)==1 and after not in raw,"Unexpected deployed email composer; no changes made")
 return raw.replace(before,after,1)
def hooked(raw):
 need(raw.count(HOOK)==1 and HOOK_NEW not in raw,"Unknown email refresh hook")
 return raw.replace(HOOK,HOOK_NEW,1)
def verify_transport():
 need(run(["systemctl","is-active","teyza-mail-live.service"]).decode().strip()=="active","Existing Zoho mail worker is inactive; investigate before deployment")
 state=psql("SELECT jsonb_build_object('requestedMailEnabled',(SELECT enabled FROM teyza.business_mail_control WHERE singleton),'oldPilotDisabled',(SELECT NOT enabled FROM teyza.mail_v6_policy WHERE singleton),'queueAvailable',to_regprocedure('teyza.business_mail_queue(bytea,text,text,jsonb,text,text,text,boolean)') IS NOT NULL,'permissionAvailable',to_regprocedure('teyza.voucher_campaign_state(bytea,text,text)') IS NOT NULL,'workerGuardAvailable',to_regprocedure('teyza.mail_v6_allowed(uuid)') IS NOT NULL,'registrationFeedAvailable',to_regprocedure('teyza.dashboard_business_feed_v1(bytea,text,integer)') IS NOT NULL,'queued',(SELECT count(*) FROM teyza.mail_v6_jobs WHERE status='queued'),'attempting',(SELECT count(*) FROM teyza.mail_v6_jobs WHERE status='attempting'),'accepted',(SELECT count(*) FROM teyza.mail_v6_jobs WHERE status='accepted'),'unconfirmed',(SELECT count(*) FROM teyza.mail_v6_jobs WHERE status='unconfirmed'));")
 data=json.loads(state)
 print("EXISTING EMAIL TRANSPORT INVENTORY:",json.dumps(data,sort_keys=True),flush=True)
 need(all(data.get(k) is True for k in ("requestedMailEnabled","oldPilotDisabled","queueAvailable","permissionAvailable","workerGuardAvailable","registrationFeedAvailable")),"Existing mail transport is not ready; no policy was changed")
 need(psql("SELECT (has_function_privilege('teyza_staff_app','teyza.business_mail_queue(bytea,text,text,jsonb,text,text,text,boolean)','EXECUTE') AND has_function_privilege('teyza_mail_live','teyza.mail_v6_allowed(uuid)','EXECUTE'))::int;")=="1","Existing restricted queue or worker grants differ")
 # Do not invoke a provider send or change policy here. A real message is
 # submitted only by an authorized staff member after reviewing the composer.
 print("EXISTING ZOHO WORKER ACTIVE; requested-mail policy and restricted queue verified (no provider send attempted).",flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  need(show("WorkingDirectory")==str(ROOT),"Unexpected staff installation")
  pid=wait();node=Path("/proc",pid,"exe").resolve(strict=True);trusted(node)
  need(run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
  protected={ROOT/k:trusted(ROOT/k) for k in ("auth.cjs","gateway.cjs","directory.cjs","index.html","style.css","acquisition-channel-status.cjs","admin-acquisition-overview.cjs","live-business-registration-feed.cjs","business-introduction-email.js","requested-introduction-email.js")}
  routepath=ROOT/"voucher-save-send-route.cjs"
  protected[routepath]=trusted(routepath)
  need(blob(protected[routepath])==ROUTE_PIN,"Existing direct-email queue adapter differs")
  old={name:fetch(BASE,name,pins[0]) for name,pins in PINS.items()}
  new={name:fetch(ASSET,name,pins[1]) for name,pins in PINS.items()}
  wa=fetch(BASE,"whatsapp-manual-ui.js",WA_PIN)
  email=fetch(BASE,"business-introduction-email.js",EMAIL_PIN)
  need(protected[ROOT/"business-introduction-email.js"]==email,"Updated listing email template differs")
  need(b"require('./voucher-save-send-route.cjs').run" in protected[ROOT/"gateway.cjs"],"Existing correspondence route differs")
  html=protected[ROOT/"index.html"]
  need(html.count(b'id="send-disabled"')==1 and html.count(b'id="compose-status"')==1,"Composer controls not found in deployed HTML")
  need(probe("/admin/",200)==html,"Existing Admin page differs")
  verify_transport()
  plan={};active=0
  for name,route in (("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")):
   path=ROOT/name
   if not os.path.lexists(path):
    need(name!="app-advertising-studio-v5.js","Current browser bundle missing");continue
   raw=trusted(path);served=None
   if b'src="'+route.encode()+b'"' in html:
    active+=1;need(probe(route,200)==raw,"Active browser asset differs");served=route
   need(raw.count(wa)==1 and raw.count(email)==1,"Latest WhatsApp and email templates must be installed")
   revised=candidate(raw,hooked(old[UI]),hooked(new[UI]))
   need(revised.count(wa)==1 and revised.count(email)==1,"Latest templates changed")
   plan[path]=(raw,revised,path.stat(),served)
  need(active==1,"Unknown active Admin browser bundle")
  with tempfile.TemporaryDirectory(prefix="teyza-email-controls-check-",dir="/root") as tmp:
   for i,(_,after,_,_) in enumerate(plan.values()):
    check=Path(tmp)/(str(i)+".cjs");check.write_bytes(after);run([node,"--check",check])
  need(all(trusted(p)==v for p,v in protected.items()),"Concurrent protected-source change")
  print("PASS: Visible request controls, disabled reason, protected sending policy and existing Admin assets.",flush=True)
  if args.operation=="preflight":
   print("PREFLIGHT COMPLETE; no production files or activity records changed.",flush=True);return
  backup=Path(tempfile.mkdtemp(prefix="teyza-email-controls-backup-",dir="/root"))
  for i,(path,(before,_,_,_)) in enumerate(plan.items()):(backup/str(i)).write_bytes(before)
  (backup/"paths.json").write_text(json.dumps([str(p) for p in plan]))
  changed=[]
  try:
   for path,(before,after,meta,_) in plan.items():
    if before==after:continue
    need(trusted(path)==before,"Concurrent source change: "+path.name)
    atomic(path,after,meta);changed.append(path)
   if changed:run(["systemctl","restart",UNIT]);wait()
   for path,(_,after,_,route) in plan.items():
    need(trusted(path)==after,"Installed browser asset differs")
    if route:need(probe(route,200)==after,"Updated browser asset not served")
   need(probe("/admin/",200)==html,"Unexpected Admin page change")
   for route in ("/admin/communications/queue","/admin/registrations/list","/admin/directory/search"):
    probe(route,401,post=True)
   need(all(trusted(p)==v for p,v in protected.items()),"Protected source changed")
   verify_transport()
  except BaseException:
   for path in reversed(changed):
    before,after,meta,_=plan[path];need(trusted(path)==after,"Concurrent change; inspect backup")
    atomic(path,before,meta)
   if changed:run(["systemctl","restart",UNIT]);wait()
   print("PREVIOUS ADMIN ASSETS RESTORED. Backup:",backup,flush=True);raise
  print("EMAIL SEND CONTROLS INSTALLED. Existing sending eligibility and Zoho queue retained. No email or record created by installation. Backup:",backup,flush=True)
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
