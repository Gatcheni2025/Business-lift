#!/usr/bin/env python3
"""Repair the installed admission oneshot only. Retain its sandbox and timer."""
import hashlib,json,os,stat,subprocess,tempfile,time
from pathlib import Path
SERVICE="teyza-advertising-admission.service"
TIMER="teyza-advertising-admission.timer"
ROOT=Path("/opt/teyza-growth-admin")
MANAGER=ROOT/"enable-approved-advertising-checkout.py"
PIN="410c15fbd9ac8a55d004f3ef3cf548c48b93f8a1"
WRAPPER=ROOT/"refresh-commercial-admission-systemd.py"
UNIT=Path("/etc/systemd/system")/SERVICE
OLD_CMD="/usr/bin/python3 -I "+str(MANAGER)+" refresh"
NEW_CMD="/usr/bin/python3 -I "+str(WRAPPER)+" refresh"
OLD=("[Unit]\nDescription=Refresh cleared Teyza advertising admission\nAfter=postgresql.service\n"
 "[Service]\nType=oneshot\nUser=root\nGroup=root\nUMask=0077\n"
 "ExecStart="+OLD_CMD+"\nTimeoutStartSec=45\nNoNewPrivileges=true\nPrivateTmp=true\nProtectSystem=strict\n"
 "ProtectHome=true\nReadWritePaths=/opt/teyza-commerce-live /run/lock\nRestrictAddressFamilies=AF_UNIX\n").encode()
NEW=OLD.replace(OLD_CMD.encode(),NEW_CMD.encode(),1)
WRAPPER_BYTES="#!/usr/bin/env python3\n\"\"\"Scheduled commercial eligibility refresh using a dedicated systemd-launched PostgreSQL process.\nNo provider operations, no business policy changes. Keep the original locks.\n\"\"\"\nimport fcntl,hashlib,importlib.util,os,stat,subprocess,sys,time\nfrom pathlib import Path\nMANAGER=Path(\"/opt/teyza-growth-admin/enable-approved-advertising-checkout.py\")\nPIN=\"410c15fbd9ac8a55d004f3ef3cf548c48b93f8a1\"\nOLD=[\"runuser\",\"-u\",\"postgres\",\"--\",\"psql\",\"-X\",\"-v\",\"ON_ERROR_STOP=1\",\"-d\",\"teyza_staff\"]\nNEW=[\"/usr/bin/systemd-run\",\"--quiet\",\"--wait\",\"--pipe\",\"--collect\",\"--property=User=postgres\",\"--property=Group=postgres\",\"--property=NoNewPrivileges=true\",\"--property=PrivateTmp=true\",\"--property=ProtectSystem=strict\",\"--property=ProtectHome=true\",\"--property=RestrictAddressFamilies=AF_UNIX\",\"--property=UMask=0077\",\"--property=RuntimeMaxSec=30s\",\"/usr/bin/psql\",\"-X\",\"-w\",\"-h\",\"/var/run/postgresql\",\"-v\",\"ON_ERROR_STOP=1\",\"-d\",\"teyza_staff\"]\ndef need(ok,msg):\n if not ok:raise RuntimeError(msg)\ndef main():\n os.umask(0o077);need(os.geteuid()==0 and sys.argv[1:]==[\"refresh\"],\"Authorized refresh only\")\n for p in (MANAGER,*MANAGER.parents):\n  st=p.lstat();need(not stat.S_ISLNK(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,\"Untrusted manager path\")\n raw=MANAGER.read_bytes();need(hashlib.sha1(b\"blob \"+str(len(raw)).encode()+b\"\\0\"+raw).hexdigest()==PIN,\"Manager source differs\")\n spec=importlib.util.spec_from_file_location(\"approved_admission\",MANAGER)\n mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)\n address,commercial,g=mod.load()\n need(g.m.PSQL==OLD,\"Existing database command differs\")\n g.m.PSQL=NEW\n with open(\"/run/lock/teyza-commerce-install.lock\",\"a\") as lock:\n  for attempt in range(7):\n   try:\n    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);break\n   except BlockingIOError:\n    if attempt==6:raise RuntimeError(\"Commercial operation holds lock; scheduled retry required\")\n    time.sleep(1)\n  need(g.m.psql(\"SELECT current_user\")==\"postgres\",\"Database role verification failed\")\n  mod.refresh(address,commercial,g)\n  print(\"AUTOMATIC COMMERCIAL REFRESH COMPLETE\",flush=True)\nif __name__==\"__main__\":\n try:main()\n except Exception as e:\n  print(\"STOPPED:\",str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True);raise SystemExit(1)\n".encode()
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def run(args,timeout=60):
 p=subprocess.run([str(x) for x in args],capture_output=True,timeout=timeout)
 need(p.returncode==0,"Command failed: "+str(args[0])+" "+str(args[1] if len(args)>1 else "")+" (exit "+str(p.returncode)+")")
 return p.stdout.decode(errors="replace").strip()
def trusted(path):
 for p in (path,*path.parents):
  st=p.lstat();need(not stat.S_ISLNK(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,"Untrusted path: "+p.name)
 need(path.is_file(),"Missing file: "+path.name);return path.read_bytes()
def atomic(path,raw,mode):
 fd,name=tempfile.mkstemp(dir=path.parent)
 try:
  with os.fdopen(fd,"wb") as f:f.write(raw);f.flush();os.fchmod(f.fileno(),mode);os.fsync(f.fileno())
  os.replace(name,path)
 finally:
  if os.path.exists(name):os.unlink(name)
def show(unit,key):return run(["systemctl","--no-pager","show",unit,"-p",key,"--value"])
def probe():
 # Test the real nested execution path, including SQL passed via stdin.
 child=["/usr/bin/systemd-run","--quiet","--wait","--pipe","--collect","--property=User=postgres","--property=Group=postgres","--property=NoNewPrivileges=true","--property=PrivateTmp=true","--property=ProtectSystem=strict","--property=ProtectHome=true","--property=RestrictAddressFamilies=AF_UNIX","--property=UMask=0077","--property=RuntimeMaxSec=30s","/usr/bin/psql","-X","-w","-h","/var/run/postgresql","-v","ON_ERROR_STOP=1","-d","teyza_staff"]
 outer=["/usr/bin/systemd-run","--quiet","--wait","--pipe","--collect"]
 for prop in ("User=root","Group=root","UMask=0077","NoNewPrivileges=true","PrivateTmp=true","ProtectSystem=strict","ProtectHome=true","ReadWritePaths=/opt/teyza-commerce-live /run/lock","RestrictAddressFamilies=AF_UNIX","RuntimeMaxSec=25s"):
  outer+=["--property="+prop]
 tests=[(["-qAt","-c","SELECT current_user"],None),(["-qAt","-f","-"],b"BEGIN READ ONLY;\nSELECT current_user;\nROLLBACK;\n")]
 for args,data in tests:
  p=subprocess.run(outer+child+args,input=data,capture_output=True,timeout=35)
  if p.returncode or p.stdout.decode().strip()!="postgres":
   print("Systemd-launched database probe failed:",p.stderr.decode(errors="replace")[-1800:],flush=True)
   raise RuntimeError("No service changes made")
 print("PASS: systemd launches PostgreSQL directly as postgres; command and stdin SQL verified under the existing sandbox.",flush=True)
def main():
 os.umask(0o077);need(os.geteuid()==0,"Root required")
 raw=trusted(MANAGER);need(hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()==PIN,"Current manager differs")
 need(trusted(UNIT)==OLD,"Service unit differs from accepted source; no changes")
 need(show(SERVICE,"DropInPaths")=="" and show(SERVICE,"NeedDaemonReload")=="no" and OLD_CMD in show(SERVICE,"ExecStart"),"Unexpected service overrides")
 need(run(["systemctl","is-active",TIMER])=="active" and run(["systemctl","is-enabled",TIMER])=="enabled","Existing timer not active and enabled")
 need(not os.path.lexists(WRAPPER),"Wrapper already exists; inspect previous installation")
 need(Path("/usr/bin/systemd-run").is_file() and Path("/usr/bin/psql").is_file(),"Required systemd or PostgreSQL executable unavailable")
 compile(WRAPPER_BYTES,str(WRAPPER),"exec")
 probe()
 backup=Path(tempfile.mkdtemp(prefix="teyza-admission-systemd-backup-",dir="/root"))
 (backup/"admission.service").write_bytes(OLD)
 print("Private backup:",backup,flush=True)
 timer_stopped=False;changed=False;created=False
 try:
  run(["systemctl","stop",TIMER]);timer_stopped=True
  # Let any current oneshot finish without interrupting a committed refresh.
  for i in range(50):
   if show(SERVICE,"ActiveState") not in ("activating","active","deactivating"):break
   if i==49:raise RuntimeError("Existing admission execution is still running")
   time.sleep(1)
  need(trusted(UNIT)==OLD and not os.path.lexists(WRAPPER),"Concurrent service change")
  atomic(WRAPPER,WRAPPER_BYTES,0o600);created=True
  atomic(UNIT,NEW,0o644);changed=True
  run(["systemd-analyze","verify",UNIT])
  run(["systemctl","daemon-reload"])
  need(NEW_CMD in show(SERVICE,"ExecStart") and show(SERVICE,"DropInPaths")=="","New command not loaded")
  run(["systemctl","start",SERVICE],timeout=65)
  need(show(SERVICE,"Result")=="success" and show(SERVICE,"ExecMainStatus")=="0","Scheduled refresh failed")
  # Lock contention is now a failure, not a falsely successful refresh.
  print("AUTOMATIC COMMERCIAL REFRESH COMPLETE",flush=True)
  run(["systemctl","start",TIMER]);timer_stopped=False
  need(run(["systemctl","is-active",TIMER])=="active","Timer not active")
 except BaseException:
  if changed:
   need(trusted(UNIT)==NEW,"Concurrent unit edit; inspect backup")
   atomic(UNIT,OLD,0o644);run(["systemctl","daemon-reload"])
  if created:WRAPPER.unlink()
  print("Original service restored; no financial operations initiated. Backup:",backup,flush=True)
  raise
 finally:
  if timer_stopped:run(["systemctl","start",TIMER])
 print("NATIONWIDE_AUTOMATIC_ADMISSION_REPAIRED",flush=True)
 print("Result=success; ExecMainStatus=0; timer active. Existing business policy and sandbox retained.",flush=True)
if __name__=="__main__":
 try:main()
 except Exception as e:
  print("STOPPED:",str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True);raise SystemExit(1)
