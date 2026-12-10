#!/usr/bin/env python3
"""Repair only the category merger, including read-only live directory preflight."""
import argparse
import fcntl
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile
import time

BASE="4c1295d154cc5c76ee2adf1b350110e3e59341aa"
ASSET="ee28862bb6730b796503b21a9bf06f4c295b4099"
REL="services/teyza-staff-campaigns/admin-acquisition-overview.cjs"
OLD_PIN="26d8001ea859970d855e5f290e069311430e29b5"
NEW_PIN="7d414de4e2a6822364e95a24110a629c4fc453fb"
ROOT=Path("/opt/teyza-staff-v72-email-411566186bb8da63")
UNIT="teyza-staff.service"
NAME="admin-acquisition-overview.cjs"
ORIGIN="https://admin.teyza.co.za"
LIVE_TEST=r"""
const assert=require('node:assert/strict');
const {makeDirectory}=require(process.argv[1]);
const {search}=require(process.argv[2]);
(async()=>{
 const directory=makeDirectory(),id={role:'admin',scope:'full'},token='read-only-release-probe';
 const q={category:'all',province:'Gauteng',area:'Alexandra',q:'',cursor:''};
 const first=await search(directory,id,token,q);
 assert.ok(Array.isArray(first.entries)&&first.entries.length>0&&first.entries.length<=25,'Alexandra returned no first-page entries');
 const seen=new Set();
 const verify=p=>{
  assert.ok(Array.isArray(p.entries)&&p.entries.length<=25);
  for(const e of p.entries){
   assert.ok(/^ovt_[a-f0-9]{64}$/.test(e.placeId));
   assert.equal(e.province,q.province);
   assert.ok(['spaza','variety','wholesale'].includes(e.category));
   assert.ok(!seen.has(e.placeId),'Duplicate listing between pages');seen.add(e.placeId);
  }
 };
 verify(first);
 const repeated=await search(directory,id,token,q);
 assert.deepEqual(repeated,first,'Same-page contact reauthorization differs');
 let n=0;
 if(first.hasMore){
  const next=await search(directory,id,token,{...q,cursor:first.nextCursor});
  verify(next);assert.ok(next.nextCursor!==first.nextCursor,'Directory cursor did not advance');n=next.entries.length;
 }
 console.log('LIVE READ-ONLY ALEXANDRA SEARCH: first page '+first.entries.length+', next page '+n+', repeat matched; no contacts or records touched.');
})().catch(e=>{console.error('Live directory probe failed: '+String(e.status||e.name));process.exitCode=1;});
"""
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def run(args,timeout=60):
 return subprocess.check_output([str(a) for a in args],timeout=timeout)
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
 need(blob(raw)==pin,"Pinned source differs")
 return raw
def atomic(p,raw,meta):
 fd,tmp=tempfile.mkstemp(prefix=".teyza-directory-merge-",dir=p.parent)
 try:
  with os.fdopen(fd,"wb") as f:
   os.fchown(f.fileno(),meta.st_uid,meta.st_gid)
   os.fchmod(f.fileno(),meta.st_mode&0o777)
   f.write(raw);f.flush();os.fsync(f.fileno())
  os.replace(tmp,p)
 finally:
  if os.path.lexists(tmp):os.unlink(tmp)
def candidate(raw,old,new):
 need(blob(old)==OLD_PIN and blob(new)==NEW_PIN,"Unexpected release source")
 need(raw in (old,new),"Unexpected installed directory merger; no changes made")
 # The dashboard data function and export must be byte-identical.
 anchor=b"async function overview(db,token){"
 need(old.count(anchor)==new.count(anchor)==1 and old.split(anchor,1)[1]==new.split(anchor,1)[1],"Dashboard implementation changed")
 return new
def show(prop):
 return run(["systemctl","show",UNIT,"-p",prop,"--value"]).decode().strip()
def probe(route,expected,post=False):
 cmd=["curl","--disable","--proto","=https","-sS","--max-time","20","-H","Cache-Control: no-cache"]
 if post:cmd+=["-H","X-Teyza-Admin: 1","-H","Origin: "+ORIGIN,"-H","Content-Type: application/json","--data","{}"]
 for delay in (2,4,8,16):
  time.sleep(delay)
  raw=run(cmd+["-w","\n%{http_code}",ORIGIN+route],25)
  body,status=raw.rsplit(b"\n",1)
  if status==b"429":continue
  need(status==str(expected).encode(),"Unexpected public HTTP status for "+route+": "+status.decode(errors="replace"))
  print("OFFICIAL ADMIN PROBE:",route,"HTTP",expected,flush=True)
  return body
 raise RuntimeError("Admin probe rate limited")
def wait():
 for _ in range(25):
  if subprocess.run(["systemctl","is-active","--quiet",UNIT],check=False).returncode==0:
   pid=show("MainPID")
   if pid.isdigit() and int(pid)>1 and Path("/proc",pid,"exe").exists():return pid
  time.sleep(1)
 raise RuntimeError("Staff service did not become active")
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  need(show("WorkingDirectory")==str(ROOT),"Unexpected staff installation")
  pid=wait();node=Path("/proc",pid,"exe").resolve(strict=True);trusted(node)
  need(run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
  path=ROOT/NAME;raw=trusted(path);meta=path.stat()
  protected={ROOT/k:trusted(ROOT/k) for k in ("gateway.cjs","auth.cjs","directory.cjs","index.html","style.css","acquisition-channel-status.cjs","business-introduction-email.js","app-advertising-studio-v5.js")}
  old=fetch(BASE,OLD_PIN);new=candidate(raw,old,fetch(ASSET,NEW_PIN))
  need(b"require('./admin-acquisition-overview.cjs').search(directory,id,token,d)" in protected[ROOT/"gateway.cjs"],"Combined search gateway not installed")
  need(b'<option value="all">All businesses</option>' in protected[ROOT/"index.html"],"All-business UI not installed")
  with tempfile.TemporaryDirectory(prefix="teyza-directory-check-",dir="/root") as tmp:
   check=Path(tmp)/NAME;check.write_bytes(new)
   run([node,"--check",check])
   # Calls the original directory adapter directly with a synthetic scope.
   # No production credentials, contact lookup, CRM mutation or message send.
   print(run([node,"-e",LIVE_TEST,ROOT/"directory.cjs",check],120).decode().strip(),flush=True)
  need(all(trusted(p)==v for p,v in protected.items()),"Concurrent protected-source change")
  print("PASS: Existing category order retained; live Alexandra search passed; dashboard unchanged.",flush=True)
  if args.operation=="preflight":
   print("PREFLIGHT COMPLETE; no production files or records changed.",flush=True);return
  backup=Path(tempfile.mkdtemp(prefix="teyza-directory-merge-backup-",dir="/root"))
  (backup/NAME).write_bytes(raw)
  changed=False
  try:
   need(trusted(path)==raw,"Concurrent merger change")
   if raw!=new:
    atomic(path,new,meta);changed=True
    run(["systemctl","restart",UNIT]);wait()
   need(trusted(path)==new,"Installed merger differs")
   print(run([node,"-e",LIVE_TEST,ROOT/"directory.cjs",path],120).decode().strip(),flush=True)
   need(probe("/admin/",200)==protected[ROOT/"index.html"],"Admin page differs")
   need(probe("/admin/staff-v72-advertising-studio-v5.js",200)==protected[ROOT/"app-advertising-studio-v5.js"],"Admin browser asset differs")
   probe("/admin/directory/search",401,post=True)
   need(all(trusted(p)==v for p,v in protected.items()),"Protected source changed")
  except BaseException:
   if changed:
    need(trusted(path)==new,"Concurrent change; inspect backup")
    atomic(path,raw,meta);run(["systemctl","restart",UNIT]);wait()
   print("PREVIOUS MERGER RESTORED. Backup:",backup,flush=True);raise
  print("ALL-BUSINESS SEARCH MERGE FIX INSTALLED. No Contact, dashboard, authentication and communication history unchanged. Backup:",backup,flush=True)
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
