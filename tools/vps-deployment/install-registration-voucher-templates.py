#!/usr/bin/env python3
"""Update voucher instructions only, preserving the current email and WhatsApp controls."""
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

BASE="6d693951655bb1a4465e129d15b4535b1d0a340a"
ASSET="45601f7ae02aed40cb212951293c1301e26bff43"
REL="services/teyza-staff-campaigns/"
EMAIL="business-introduction-email.js"
WA="whatsapp-manual-ui.js"
PINS={
 EMAIL:("8cf386fdb135a1f5bd44aa00fa70b744b1d6b99f","d805c50caaf543b90b8ea23c2a823076f166d6c6"),
 WA:("9799ed8b9759e280cd38f5beed4a7e501da56fb0","c386058d9a497eb199ca7107c2aa36b20bacb680"),
}
CONTROLS_PIN="b0a5923ec9e70d973632152a603f0928d2e9164d"
ROUTE_PIN="344b502146e2cc15f338437a1dee44fd202399be"
HOOK=b"  view(composerChannel==='email');"
HOOK_NEW=HOOK+b"\n  refreshTeyzaWhatsAppSent();"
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
 need(blob(raw)==pin,"Pinned communication template differs")
 return raw
def atomic(p,raw,meta):
 fd,tmp=tempfile.mkstemp(prefix=".teyza-registration-voucher-",dir=p.parent)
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
def candidate(raw,previous,after):
 if raw.count(after)==1 and all(v not in raw for v in previous):return raw
 matches=[v for v in previous if raw.count(v)==1]
 need(len(matches)==1 and after not in raw and sum(raw.count(v) for v in previous)==1,"Unexpected template baseline; no changes made")
 return raw.replace(matches[0],after,1)
def verify_wa_controls(confirmed,revised):
 anchor=b"const refreshTeyzaWhatsAppSent="
 need(confirmed.count(anchor)==revised.count(anchor)==1 and confirmed.split(anchor,1)[1]==revised.split(anchor,1)[1],"Existing single confirmation or WhatsApp controls changed")
 need(b"globalThis.prompt" not in revised,"Text-entry prompt returned")
def browser_candidate(raw,old_email,old_wa,new_email,new_wa):
 return candidate(candidate(raw,[old_email],new_email),old_wa,new_wa)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  need(show("WorkingDirectory")==str(ROOT),"Unexpected staff installation")
  pid=wait();node=Path("/proc",pid,"exe").resolve(strict=True);trusted(node)
  need(run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
  protected={ROOT/k:trusted(ROOT/k) for k in ("auth.cjs","gateway.cjs","directory.cjs","index.html","style.css","acquisition-channel-status.cjs","admin-acquisition-overview.cjs","live-business-registration-feed.cjs")}
  old_email=fetch(BASE,EMAIL,PINS[EMAIL][0]);new_email=fetch(ASSET,EMAIL,PINS[EMAIL][1])
  original=fetch(BASE,WA,PINS[WA][0]);new_wa=fetch(ASSET,WA,PINS[WA][1])
  verify_wa_controls(original,new_wa)
  need(b'DONE' not in new_email and b'DONE' not in new_wa.split(b"const refreshTeyzaWhatsAppSent=",1)[0],"Unexpected DONE step")
  controls=fetch(BASE,"business-mail-manual-ui.js",CONTROLS_PIN)
  need(controls.count(HOOK)==1 and HOOK_NEW not in controls,"Unknown email controls hook")
  controls=controls.replace(HOOK,HOOK_NEW,1)
  routepath=ROOT/"voucher-save-send-route.cjs"
  protected[routepath]=trusted(routepath)
  need(blob(protected[routepath])==ROUTE_PIN,"Existing direct email adapter differs")
  html=protected[ROOT/"index.html"]
  need(probe("/admin/",200)==html,"Existing Admin page differs")
  need(psql("SELECT (to_regprocedure('teyza.nbc_ops_v5(bytea,text,text,jsonb)') IS NOT NULL AND to_regclass('teyza.nbc_operations_events') IS NOT NULL AND to_regprocedure('teyza.dashboard_business_feed_v1(bytea,text,integer)') IS NOT NULL AND to_regclass('teyza_registration.welcome_listing_vouchers') IS NOT NULL)::int;")=="1","Required production ledgers or registration feed unavailable")
  template=ROOT/EMAIL;raw=trusted(template)
  need(raw in (old_email,new_email),"Unknown deployed server email template")
  plan={template:(raw,new_email,template.stat(),None)};active=0
  for name,route in (("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")):
   path=ROOT/name
   if not os.path.lexists(path):
    need(name!="app-advertising-studio-v5.js","Current browser bundle missing");continue
   raw=trusted(path);served=None
   if b'src="'+route.encode()+b'"' in html:
    active+=1;need(probe(route,200)==raw,"Active browser asset differs");served=route
   need(raw.count(controls)==1,"Latest email sending controls missing")
   revised=browser_candidate(raw,old_email,[original],new_email,new_wa)
   need(revised.count(controls)==1,"Email sending controls changed")
   plan[path]=(raw,revised,path.stat(),served)
  need(active==1,"Unknown active Admin browser bundle")
  with tempfile.TemporaryDirectory(prefix="teyza-registration-voucher-check-",dir="/root") as tmp:
   for i,(_,after,_,_) in enumerate(plan.values()):
    check=Path(tmp)/(str(i)+".cjs");check.write_bytes(after);run([node,"--check",check])
  need(all(trusted(p)==v for p,v in protected.items()),"Concurrent protected-source change")
  print("PASS: Registration voucher wording, no DONE reply, current email sending controls and WhatsApp confirmation preserved.",flush=True)
  if args.operation=="preflight":
   print("PREFLIGHT COMPLETE; no production files or activity records changed.",flush=True);return
  backup=Path(tempfile.mkdtemp(prefix="teyza-registration-voucher-backup-",dir="/root"))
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
   for route in ("/admin/operations/event","/admin/registrations/list","/admin/directory/search"):
    probe(route,401,post=True)
   need(all(trusted(p)==v for p,v in protected.items()),"Protected source changed")
  except BaseException:
   for path in reversed(changed):
    before,after,meta,_=plan[path];need(trusted(path)==after,"Concurrent change; inspect backup")
    atomic(path,before,meta)
   if changed:run(["systemctl","restart",UNIT]);wait()
   print("PREVIOUS ADMIN ASSETS RESTORED. Backup:",backup,flush=True);raise
  print("REGISTRATION VOUCHER EMAIL AND WHATSAPP TEMPLATES INSTALLED. Sending controls and existing ledgers retained. No messages or vouchers created by installation. Backup:",backup,flush=True)
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
