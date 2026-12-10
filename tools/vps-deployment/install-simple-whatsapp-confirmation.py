#!/usr/bin/env python3
"""Install one-click WhatsApp sent confirmation, preserving the live ledgers."""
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

BASE="57a82355ac2b4bea1b8614ee069bf0566a0e8be2"
ASSET="5b2ef03ffcfd0524a1e5c05073b0864a6dbc975b"
REL="services/teyza-staff-campaigns/whatsapp-manual-ui.js"
OLD_PIN="a07080830c1cb72259e3ecb7fb864ecc9b296189"
NEW_PIN="5fb61f350769037bdc19d03fe8d36c86438b150f"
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
def fetch(commit,pin):
 raw=run(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+REL],50)
 need(blob(raw)==pin,"Pinned WhatsApp source differs")
 return raw
def atomic(p,raw,meta):
 fd,tmp=tempfile.mkstemp(prefix=".teyza-whatsapp-confirm-",dir=p.parent)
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
def candidate(raw,old,new):
 if raw.count(new)==1 and old not in raw:return raw
 need(raw.count(old)==1 and new not in raw,"Unexpected WhatsApp helper; no changes made")
 return raw.replace(old,new,1)
def verify_change(old,new):
 anchor=b"const refreshTeyzaWhatsAppSent="
 need(old.count(anchor)==new.count(anchor)==1 and old.split(anchor,1)[0]==new.split(anchor,1)[0],"Existing WhatsApp template changed")
 mark=b" mark.onclick=async()=>{"
 guard=b"  if(!isCurrent(c,seq,g))return;"
 for v in (old,new):need(v.count(mark)==1,"Unknown WhatsApp recording handler")
 a=old.split(mark,1)[1];b=new.split(mark,1)[1]
 need(guard in a and guard in b and a.split(guard,1)[1]==b.split(guard,1)[1],"Existing save, permission, and reconciliation logic changed")
 need(b"globalThis.prompt" not in b and b.count(b"globalThis.confirm(")==1,"Expected a single confirmation")
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  need(show("WorkingDirectory")==str(ROOT),"Unexpected staff installation")
  pid=wait();node=Path("/proc",pid,"exe").resolve(strict=True);trusted(node)
  need(run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
  protected={ROOT/k:trusted(ROOT/k) for k in ("auth.cjs","gateway.cjs","directory.cjs","index.html","style.css","acquisition-channel-status.cjs","admin-acquisition-overview.cjs","live-business-registration-feed.cjs","business-introduction-email.js")}
  old=fetch(BASE,OLD_PIN);new=fetch(ASSET,NEW_PIN);verify_change(old,new)
  html=protected[ROOT/"index.html"]
  need(probe("/admin/",200)==html,"Existing Admin page differs")
  need(psql("SELECT (to_regprocedure('teyza.nbc_ops_v5(bytea,text,text,jsonb)') IS NOT NULL AND to_regclass('teyza.nbc_operations_events') IS NOT NULL AND to_regprocedure('teyza.dashboard_business_feed_v1(bytea,text,integer)') IS NOT NULL)::int;")=="1","Required production ledgers or registration feed unavailable")
  plan={};active=0
  for name,route in (("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")):
   path=ROOT/name
   if not os.path.lexists(path):
    need(name!="app-advertising-studio-v5.js","Current browser bundle missing");continue
   raw=trusted(path);served=None
   if b'src="'+route.encode()+b'"' in html:
    active+=1;need(probe(route,200)==raw,"Active browser asset differs");served=route
   plan[path]=(raw,candidate(raw,old,new),path.stat(),served)
  need(active==1,"Unknown active Admin browser bundle")
  with tempfile.TemporaryDirectory(prefix="teyza-whatsapp-confirm-check-",dir="/root") as tmp:
   for i,(_,after,_,_) in enumerate(plan.values()):
    check=Path(tmp)/(str(i)+".cjs");check.write_bytes(after);run([node,"--check",check])
  need(all(trusted(p)==v for p,v in protected.items()),"Concurrent protected-source change")
  print("PASS: Single WhatsApp confirmation; approved message, permissions, sent records and registration feed preserved.",flush=True)
  if args.operation=="preflight":
   print("PREFLIGHT COMPLETE; no production files or activity records changed.",flush=True);return
  backup=Path(tempfile.mkdtemp(prefix="teyza-whatsapp-confirm-backup-",dir="/root"))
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
  print("SINGLE WHATSAPP SENT CONFIRMATION INSTALLED. No messages or activity records created by installation. Backup:",backup,flush=True)
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
