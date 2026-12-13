#!/usr/bin/env python3
"""Schema 3 upgrade for the deployed schema 2 + Admin names patch.
Keeps the existing invitation pages, encryption key, profile names and Admin.
No payment activation or automatic reward fulfilment.
"""
import argparse,fcntl,hashlib,json,os,stat,subprocess,tempfile,time
from pathlib import Path
ROOT=Path("/opt/teyza-referrals")
UNIT="teyza-referrals.service"
DB="teyza_staff"
REPO="https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"
PINS=[["bf824d2f2d753117d5158a55bdc2618dc0695f5b","services/teyza-vps-registration/owner-auth-compat.cjs","2c11f5dfbdd344c5f0c1f62d235275c05d43dc2d"],["bf824d2f2d753117d5158a55bdc2618dc0695f5b","services/teyza-vps-registration/referrals/referral-gateway.cjs","938e74a97223dc542dfd208d53db9ef0fc1b5cfc"],["bf824d2f2d753117d5158a55bdc2618dc0695f5b","services/teyza-vps-registration/referrals/referral-runtime.cjs","370898d366b3baa39cb78c83494dbe7df48ba1c6"],["bf824d2f2d753117d5158a55bdc2618dc0695f5b","services/teyza-vps-registration/referrals/review-referral-claims.cjs","cd57fb8dc5f6fad488412114a3d329e9ae6596db"],["81c13cfa87685e82fa6a035bef0c2e3912f3a50d","services/teyza-vps-registration/referrals/referral-gateway.cjs","bcce5024bd8800d378d73e25cf1bc72483713826"],["81c13cfa87685e82fa6a035bef0c2e3912f3a50d","services/teyza-vps-registration/referrals/referral-runtime.cjs","b2bd6e839b940132b5c7c1ba23ef9eed396175da"],["81c13cfa87685e82fa6a035bef0c2e3912f3a50d","services/teyza-vps-registration/referrals/review-referral-claims.cjs","bb78d1c96be5282c967b0279dfbf6b99b96ef6e6"],["81c13cfa87685e82fa6a035bef0c2e3912f3a50d","services/teyza-vps-registration/referrals/003_continuing_rewards.sql","87312a862e461343a3a22467652c33895b40b1f2"],["81c13cfa87685e82fa6a035bef0c2e3912f3a50d","services/teyza-vps-registration/referrals/test-continuing-rewards.sql","3c7df11c0227495040355c89043f3dbffa9e986b"]]
AUTH_OLD="  return Object.freeze({firebaseUid:claims.sub,provider:providers[providerId],providerId,".encode()
AUTH_NEW="  const displayName=[u.displayName,u.providerUserInfo.find(p=>p?.providerId===providerId&&p.federatedId===identities[0])?.displayName]\n   .find(n=>typeof n==='string'&&n.trim().length>0&&n.trim().length<=160&&!/[\\u0000-\\u001f\\u007f-\\u009f\\u202a-\\u202e\\u2066-\\u2069]/u.test(n)&&!n.includes('@'));\n  return Object.freeze({firebaseUid:claims.sub,provider:providers[providerId],providerId,\n   displayName:displayName?.trim()||null,".encode()
GATE_OLD="  return {status:200,body:{ok:true,...r.result}};".encode()
GATE_NEW="  // Profile metadata comes only from the already verified social account.\n  // Keep successful referral actions successful if optional profile refresh fails.\n  if(identity.displayName!==undefined){\n   try{await db.query('SELECT teyza_referrals.refresh_account_name($1,$2,$3::timestamptz,$4)',[...identity,identity.displayName]);}\n   catch{process.stderr.write('Referral profile refresh unavailable.\\n');}\n  }\n  return {status:200,body:{ok:true,...r.result}};".encode()
MARKER=b"   raw=await req.readBytes(len);"
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=90):
 p=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=timeout)
 need(p.returncode==0,"Command failed: "+str(args[0])+" "+str(args[1] if len(args)>1 else ""))
 return p.stdout
def text(args):return run(args).decode().strip()
def sql(q):return run(["runuser","-u","postgres","--","psql","-X","-qAt","-v","ON_ERROR_STOP=1","-d",DB],q.encode(),120).decode().strip()
def read(path):
 m=path.lstat();need(stat.S_ISREG(m.st_mode) and m.st_uid==0 and not m.st_mode&0o022,"Untrusted file: "+path.name);return path.read_bytes()
def blob(raw):return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def fetch(pin):
 commit,path,digest=pin
 raw=run(["curl","--disable","--proto","=https","-fsS","--max-time","40",REPO+commit+"/"+path])
 need(blob(raw)==digest,"Pinned source differs: "+path);return raw
def swap(raw,a,b):
 need(raw.count(a)==1,"Exact names patch anchor differs");return raw.replace(a,b,1)
def name_gate(raw):return swap(swap(raw,GATE_OLD,GATE_NEW),MARKER,b"   identity.displayName=v.displayName;\n"+MARKER)
def health(expected):
 d=json.loads(run(["curl","--disable","--proto","=https","-fsS","--max-time","15","https://teyza.co.za/api/referrals/v1/health"]))
 need(d.get("ok") is True and d.get("schema")==expected and d.get("share10") is True and d.get("referralsEnabled") is True and d.get("automaticPayouts") is False,"Unexpected referral health")
 if expected==3:need(d.get("continuingRewards") is True,"Continuing rewards unavailable")
def wait_health(expected):
 for i in range(15):
  try:health(expected);return
  except (RuntimeError,OSError,ValueError,subprocess.SubprocessError):
   if i==14:raise
   time.sleep(2)
def atomic(path,data,m):
 fd,name=tempfile.mkstemp(dir=path.parent)
 try:
  with os.fdopen(fd,"wb") as f:
   f.write(data);f.flush();os.fchown(f.fileno(),m.st_uid,m.st_gid);os.fchmod(f.fileno(),stat.S_IMODE(m.st_mode));os.fsync(f.fileno())
  os.replace(name,path)
 finally:
  if os.path.exists(name):os.unlink(name)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);a=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Root required")
 with open("/run/lock/teyza-referrals-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  need(ROOT.resolve()==ROOT and text(["systemctl","show",UNIT,"-p","WorkingDirectory","--value"])==str(ROOT),"Unexpected referral root")
  health(2)
  key=Path("/etc/teyza-referrals/referral-key")
  need(len(read(key))==32,"Existing key differs")
  need(sql("SELECT (to_regclass('teyza_referrals.account_names') IS NOT NULL AND to_regprocedure('teyza_referrals.refresh_account_name(text,text,timestamptz,text)') IS NOT NULL AND to_regclass('teyza_referrals.continuing_claims') IS NULL AND to_regclass('teyza_referrals.continuing_credits') IS NULL)::int;")=="1","Unexpected schema; inspect rather than reinstall")
  oldauth,oldgate,oldruntime,oldreview,newgate,newruntime,newreview,migration,tests=[fetch(x) for x in PINS]
  need(read(ROOT/"owner-auth-compat.cjs")==swap(oldauth,AUTH_OLD,AUTH_NEW),"Installed name-aware verifier differs")
  paths=[ROOT/"referrals"/x for x in ("referral-gateway.cjs","referral-runtime.cjs","review-referral-claims.cjs")]
  before=[name_gate(oldgate),oldruntime,oldreview];after=[name_gate(newgate),newruntime,newreview]
  plan=[]
  for path,old,new in zip(paths,before,after):
   need(read(path)==old,"Installed source differs: "+path.name);plan.append((path,old,new,path.stat()))
  pid=text(["systemctl","show",UNIT,"-p","MainPID","--value"])
  need(pid.isdigit() and int(pid)>1,"Referral PID missing")
  for raw in after:run(["/proc/"+pid+"/exe","--check","-"],raw)
  # Run the candidate DDL and original synthetic end-to-end tests in ONE transaction.
  # No fixture records or new schema persist; existing fixture identities are prohibited.
  need(sql("SELECT count(*) FROM teyza_referrals.accounts WHERE uid LIKE 'continuing-%' OR identity_hash IN (repeat('a',64),repeat('b',64),repeat('c',64),repeat('d',64));")=="0","Synthetic test identity collision")
  m=migration.decode().strip();t=tests.decode().strip()
  need(m.startswith("BEGIN;") and m.endswith("COMMIT;") and t.startswith("\\set ON_ERROR_STOP on\nBEGIN;") and t.endswith("ROLLBACK;"),"Unexpected SQL transaction envelope")
  body=m[len("BEGIN;"):-len("COMMIT;")]
  fixture=t[len("\\set ON_ERROR_STOP on\nBEGIN;"):-len("ROLLBACK;")]
  sql("BEGIN;\n"+body+"\n"+fixture+"\nROLLBACK;")
  need(sql("SELECT (to_regclass('teyza_referrals.continuing_claims') IS NULL)::int;")=="1","Preflight schema unexpectedly persisted")
  print("PASS: schema 3 referral tests, existing names patch, key, reviewer permissions and JS syntax.",flush=True)
  if a.operation=="preflight":print("PREFLIGHT COMPLETE. No production changes.");return
  backup=Path(tempfile.mkdtemp(prefix="teyza-referral-v3-with-names-",dir="/root"))
  for path,old,new,meta in plan:(backup/path.name).write_bytes(old)
  (backup/"migration.sql").write_bytes(migration)
  print("Private rollback backup:",backup,flush=True)
  stopped=False;committed=False;changed=[];started=False
  try:
   run(["systemctl","stop",UNIT]);stopped=True
   # Dump the private namespace before any schema change.
   with (backup/"referrals.dump").open("wb") as f:
    p=subprocess.run(["runuser","-u","postgres","--","pg_dump","-Fc","-n","teyza_referrals","-d",DB],stdout=f,stderr=subprocess.PIPE,timeout=300)
    need(p.returncode==0 and f.tell()>0,"Referral backup failed")
   sql(m);committed=True
   for path,old,new,meta in plan:
    need(read(path)==old,"Concurrent file change");atomic(path,new,meta);changed.append((path,old,new,meta))
   run(["systemctl","start",UNIT]);started=True;wait_health(3)
   need(sql("SELECT (to_regclass('teyza_referrals.account_names') IS NOT NULL AND to_regclass('teyza_referrals.continuing_credits') IS NOT NULL)::int;")=="1","Name or continuing ledger missing")
  except BaseException:
   if stopped:
    if started:subprocess.run(["systemctl","stop",UNIT],capture_output=True)
    if not committed:
     for path,old,new,meta in reversed(changed):
      need(read(path)==new,"Concurrent edit");atomic(path,old,meta)
     run(["systemctl","start",UNIT])
    else:
     print("Schema migration committed; referral service stopped for inspection. No database restore or automatic retry. Backup:",backup,flush=True)
   raise
  print("REFERRALS_SCHEMA_3_WITH_NAMES_LIVE. Existing names, key and invitation routes retained. Automatic payouts disabled.",flush=True)
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True);raise SystemExit(1)
