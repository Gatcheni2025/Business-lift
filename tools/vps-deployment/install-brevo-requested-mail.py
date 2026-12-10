#!/usr/bin/env python3
"""Controlled Brevo outgoing transport switch; retain the existing Zoho inbox reader and authorization."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import tempfile
import time

BASE="999603f9f8f110f61b24f5f99a3d09f3d52f7bab"
ASSET="1daa7f3ca69108faed6edebae126086559ee66b1"
REL="services/teyza-staff-campaigns/"
PINS={"brevo-requested-mail.cjs":"35df733ec2b2fecd2b928208b5d51973cb133972","brevo-requested-mail.sql":"e4dfca5938e748c911a98aeb8807d3e4df6f069f"}
INTRO_PIN="2c60293e82267f155e40862ea3efa83eee1719d8"
OLD_UI_PIN="b0a5923ec9e70d973632152a603f0928d2e9164d"
NEW_UI_PIN="fc44cc0fddfe1b8b2414b1c148a4cfee41f8233f"
UI="business-mail-manual-ui.js"
HOOK=b"  view(composerChannel==='email');"
HOOK_NEW=HOOK+b"\n  refreshTeyzaWhatsAppSent();"
ROOT=Path("/opt/teyza-staff-v72-email-411566186bb8da63")
MAIL_ROOT=Path("/opt/teyza-staff-v6-communications-d16ec2881a9a2cd4")
OLD_WORKER=MAIL_ROOT/"live-mail.cjs"
NEW_WORKER=MAIL_ROOT/"brevo-live-mail.cjs"
PROVIDER=MAIL_ROOT/"brevo-requested-mail.cjs"
OLD_WORKER_SHA="c915b9fa7f49f317576ff0d890ce1290f5d4eba78c07462e45906ccb90e68d3f"
KEY=Path("/root/teyza-brevo-api.key")
ZOHO=Path("/etc/teyza-mail-pilot/zoho.json")
UNIT="teyza-staff.service"
MAIL_UNIT="teyza-mail-live.service"
DROP=Path("/etc/systemd/system/teyza-mail-live.service.d/92-brevo-outbound.conf")
STATE="teyza.introduction_pilot_state(bytea,text,text)"
FINISH="teyza.mail_v6_brevo_finish(uuid,text,text,text)"
ORIGIN="https://admin.teyza.co.za"
SQL_CMD=["runuser","-u","postgres","--","psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-d","teyza_staff"]
OLD_ACCEPT=b"const d=await mail.send(job,a);status='accepted';providerId=numeric(d?.messageId)?d.messageId:null;mailId=internet(d?.mailId)?d.mailId:null;"
NEW_ACCEPT=b"const d=await mail.send(job,a);if(!internet(d?.messageId)||d.messageId!==d.mailId)throw Error('Brevo outcome uncertain');status='accepted';providerId=d.messageId;mailId=d.mailId;"
OLD_FINISH=b"await value('SELECT teyza.mail_v6_finish($1,$2,$3,$4) AS value',[job.id,status,providerId,mailId]);"
NEW_FINISH=b"if(await value('SELECT teyza.mail_v6_brevo_finish($1,$2,$3,$4) AS value',[job.id,status,providerId,mailId])!==true)throw Error('Reserved send completion not confirmed');"
OLD_PROVIDER=b"const mail=provider(c,artwork);"
NEW_PROVIDER=b"const inbox=provider(c,artwork);const mail=require('./brevo-requested-mail.cjs').provider(fs.readFileSync(path.join(process.env.CREDENTIALS_DIRECTORY,'brevo.key'),'utf8').trim(),inbox);"
OLD_STOP=b"(?:STOP|UNSUBSCRIBE)"
NEW_STOP=b"(?:STOP|UNSUBSCRIBE|NO)"
OLD_MAIN=b"const timer=setInterval(run,15000);run();process.on('SIGTERM',()=>{clearInterval(timer);pool.end().finally(()=>process.exit(0));});"
NEW_MAIN=b"let cycle=null,stopping=false;const step=()=>{if(stopping||cycle)return;cycle=Promise.resolve(run()).finally(()=>{cycle=null;});};const timer=setInterval(step,15000);step();process.on('SIGTERM',async()=>{if(stopping)return;stopping=true;clearInterval(timer);try{if(cycle)await cycle;await pool.end();}finally{process.exit(0);}});"
def replace(raw,old,new):
 need(raw.count(old)==1 and new not in raw,"Unexpected exact source anchor: "+old[:80].decode(errors="replace"))
 return raw.replace(old,new,1)
def worker_candidate(raw):
 need(hashlib.sha256(raw).hexdigest()==OLD_WORKER_SHA,"Existing live mail worker differs from reviewed V6 release")
 for old,new in ((OLD_ACCEPT,NEW_ACCEPT),(OLD_FINISH,NEW_FINISH),(OLD_PROVIDER,NEW_PROVIDER),(OLD_STOP,NEW_STOP),(OLD_MAIN,NEW_MAIN),(b"Zoho refresh and restricted database worker: PASS (no send).",b"Brevo sender, Zoho inbox and restricted database worker: PASS (no send)."),(b"Teyza mail worker ready; policy controls dispatch.",b"Teyza Brevo outbound and Zoho inbox worker ready; policy controls dispatch.")):
  raw=replace(raw,old,new)
 return raw
def hooked(raw):
 return replace(raw,HOOK,HOOK_NEW)
def body(raw):
 return raw.split(b" AS $$",1)[1].split(b"$$;",1)[0]
def state_candidate(sql):
 prefix=b"CREATE FUNCTION teyza.introduction_pilot_state("
 need(sql.count(prefix)==1,"Unknown status function source")
 old=prefix+sql.split(prefix,1)[1].split(b"END $$;",1)[0]+b"END $$;"
 new=replace(old,b"CREATE FUNCTION",b"CREATE OR REPLACE FUNCTION")
 new=replace(new,b"SELECT m.place_id,m.recipient,m.status,m.provider_id,",b"SELECT m.place_id,m.recipient,m.status,m.provider_id,m.internet_id,")
 new=replace(new,b"WHEN j.provider_id ~ '^[0-9]{1,30}$' THEN 'confirmed_sent'",b"WHEN j.provider_id ~ '^[0-9]{1,30}$' OR (j.provider_id=j.internet_id AND length(j.provider_id) BETWEEN 3 AND 502 AND j.provider_id ~ '^<[^<>[:space:][:cntrl:]]+>$' AND position('@' in j.provider_id)>0) THEN 'confirmed_sent'")
 return old,new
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
 need(blob(raw)==pin,"Pinned Brevo release source differs")
 return raw
def atomic(p,raw,meta):
 fd,tmp=tempfile.mkstemp(prefix=".teyza-brevo-",dir=p.parent)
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
def mail_show(prop):
 return run(["systemctl","show",MAIL_UNIT,"-p",prop,"--value"]).decode().strip()
def parse_load_credentials(raw):
 # busctl serializes the D-Bus a(ss) array as type, count, then pairs.
 # Unlike systemctl's presentation format, this is a typed property.
 fields=shlex.split(raw)
 need(len(fields)>=2 and fields[0]=="a(ss)" and fields[1].isdigit(),"Unexpected structured credential property")
 n=int(fields[1]);need(n<=16 and len(fields)==2+2*n,"Unexpected credential binding count")
 pairs=list(zip(fields[2::2],fields[3::2]))
 need(len({a for a,b in pairs})==len(pairs),"Duplicate credential identifiers")
 return dict(pairs)
def verify_credential_bindings(brevo=False):
 raw=run(["busctl","--system","get-property","org.freedesktop.systemd1","/org/freedesktop/systemd1/unit/teyza_2dmail_2dlive_2eservice","org.freedesktop.systemd1.Service","LoadCredential"]).decode().strip()
 expected={"zoho.json":str(ZOHO)}
 if brevo:expected["brevo.key"]=str(KEY)
 need(parse_load_credentials(raw)==expected,"Existing mail credential binding differs; inspect configured credential IDs and paths, not contents")
 # Verify the existing source is root-protected without printing its contents.
 trusted(ZOHO)
 need(ZOHO.stat().st_mode&0o777==0o600,"Existing Zoho credential permissions differ")
 print("PASS: structured systemd credential bindings verified; secrets not displayed.",flush=True)
def function_body(signature):
 s=psql("SELECT encode(convert_to(prosrc,'UTF8'),'hex') FROM pg_proc WHERE oid=to_regprocedure('"+signature+"');")
 return bytes.fromhex(s) if s else None
def schema_status(finish_sql,old_state,new_state):
 current=function_body(STATE);f=function_body(FINISH)
 need(current in (body(old_state),body(new_state)),"Existing mail status function differs")
 if f is None:
  need(current==body(old_state),"Mixed mail schema")
  return False
 need(f==body(finish_sql) and current==body(new_state),"Existing Brevo schema differs")
 verify_grants()
 return True
def verify_grants():
 need(psql("SELECT (prosecdef AND has_function_privilege('teyza_mail_live',oid,'EXECUTE') AND NOT has_function_privilege('teyza_staff_app',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))::int FROM pg_proc WHERE oid=to_regprocedure('"+FINISH+"');")=="1","Unexpected Brevo finish privileges")
def migration(finish_sql,new_state,commit):
 need(finish_sql.count(b"COMMIT;")==1,"Unexpected migration transaction")
 return finish_sql.replace(b"COMMIT;",new_state+b"\n"+(b"COMMIT;" if commit else b"ROLLBACK;"),1)
def inventory():
 s=psql("SELECT jsonb_build_object('queued',(SELECT count(*) FROM teyza.mail_v6_jobs WHERE status='queued'),'attempting',(SELECT count(*) FROM teyza.mail_v6_jobs WHERE status='attempting'),'accepted',(SELECT count(*) FROM teyza.mail_v6_jobs WHERE status='accepted'),'unconfirmed',(SELECT count(*) FROM teyza.mail_v6_jobs WHERE status='unconfirmed'),'oldPilotDisabled',(SELECT NOT enabled FROM teyza.mail_v6_policy WHERE singleton),'requestedMailEnabled',(SELECT enabled FROM teyza.business_mail_control WHERE singleton));")
 data=json.loads(s)
 print("MAIL QUEUE INVENTORY:",json.dumps(data,sort_keys=True),flush=True)
 need(data["oldPilotDisabled"] is True and data["requestedMailEnabled"] is True,"Existing sending policy differs; no policy changed")
 need(data["queued"]==data["attempting"]==0,"Reconcile pending and attempting emails before changing provider")
 return data
def transient_check(node,worker,brevo):
 args=["systemd-run","--quiet","--wait","--pipe","--collect","--property=User=teyza_mail_live","--property=Group=teyza_mail_live","--property=WorkingDirectory="+str(MAIL_ROOT),"--property=LoadCredential=zoho.json:"+str(ZOHO),"--property=ProtectHome=true","--property=NoNewPrivileges=true"]
 if brevo:args+=["--property=LoadCredential=brevo.key:"+str(KEY)]
 print(run(args+[node,worker,"--check"],90).decode().strip(),flush=True)
def check_key():
 import urllib.request
 import urllib.error
 key=trusted(KEY).decode().strip()
 need(KEY.stat().st_mode&0o777==0o600 and 16<=len(key)<=4096 and key.isascii() and not any(c.isspace() for c in key),"Brevo credential unavailable or insecure")
 class NoRedirect(urllib.request.HTTPRedirectHandler):
  def redirect_request(self,*args,**kwargs):return None
 op=urllib.request.build_opener(urllib.request.ProxyHandler({}),NoRedirect())
 for endpoint in ("account","senders"):
  req=urllib.request.Request("https://api.brevo.com/v3/"+endpoint,headers={"api-key":key,"accept":"application/json"})
  try:
   with op.open(req,timeout=20) as response:
    need(response.status==200,"Brevo read-only verification failed")
    obj=json.loads(response.read(1048577))
  except urllib.error.HTTPError as e:raise RuntimeError("Brevo read-only check HTTP "+str(e.code)) from None
  except urllib.error.URLError:raise RuntimeError("Brevo read-only connection failed") from None
  if endpoint=="senders":need(any(s.get("active") is True and s.get("email","").lower()=="support@teyza.co.za" for s in obj.get("senders",[])),"Official sender not active")
 print("BREVO API AND OFFICIAL SENDER VERIFIED (no email sent).",flush=True)
def active(unit):
 need(run(["systemctl","is-active",unit]).decode().strip()=="active",unit+" inactive")
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  need(show("WorkingDirectory")==str(ROOT),"Unexpected Admin installation")
  pid=wait();node=Path("/proc",pid,"exe").resolve(strict=True);trusted(node)
  need(run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
  active(MAIL_UNIT)
  need(mail_show("WorkingDirectory")==str(MAIL_ROOT) and mail_show("User")==mail_show("Group")=="teyza_mail_live","Unexpected mail worker installation")
  verify_credential_bindings(os.path.lexists(DROP))
  old_worker=trusted(OLD_WORKER);new_worker=worker_candidate(old_worker)
  provider=fetch(ASSET,PROVIDER.name,PINS[PROVIDER.name])
  finish_sql=fetch(ASSET,"brevo-requested-mail.sql",PINS["brevo-requested-mail.sql"])
  old_state,new_state=state_candidate(fetch(BASE,"introduction-pilot.sql",INTRO_PIN))
  existing=schema_status(finish_sql,old_state,new_state)
  config=("[Service]\nExecStart=\nExecStart="+str(node)+" "+str(NEW_WORKER)+"\nLoadCredential=brevo.key:"+str(KEY)+"\nTimeoutStopSec=60s\n").encode()
  installed=os.path.lexists(DROP)
  if installed:
   need(trusted(DROP)==config and str(NEW_WORKER) in mail_show("ExecStart") and trusted(NEW_WORKER)==new_worker and trusted(PROVIDER)==provider and existing,"Existing Brevo installation differs")
  else:
   need(str(OLD_WORKER) in mail_show("ExecStart") and not os.path.lexists(NEW_WORKER) and not os.path.lexists(PROVIDER),"Unexpected provider release files")
  protected={ROOT/k:trusted(ROOT/k) for k in ("auth.cjs","gateway.cjs","directory.cjs","index.html","style.css","acquisition-channel-status.cjs","admin-acquisition-overview.cjs","live-business-registration-feed.cjs","business-introduction-email.js","voucher-save-send-route.cjs")}
  html=protected[ROOT/"index.html"]
  need(probe("/admin/",200)==html,"Current Admin page differs")
  old_ui=hooked(fetch(BASE,UI,OLD_UI_PIN));new_ui=hooked(fetch(ASSET,UI,NEW_UI_PIN))
  plan={};active_assets=0
  for name,route in (("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")):
   path=ROOT/name
   if not os.path.lexists(path):
    need(name!="app-advertising-studio-v5.js","Current Admin bundle missing");continue
   raw=trusted(path);served=None
   if b'src="'+route.encode()+b'"' in html:
    active_assets+=1;need(probe(route,200)==raw,"Active browser asset differs");served=route
   if raw.count(new_ui)==1 and old_ui not in raw:revised=raw
   else:revised=replace(raw,old_ui,new_ui)
   plan[path]=(raw,revised,path.stat(),served)
  need(active_assets==1,"Unknown active Admin bundle")
  need(not installed or all(x[0]==x[1] for x in plan.values()),"Installed Brevo UI differs")
  with tempfile.TemporaryDirectory(prefix="teyza-brevo-check-",dir="/root") as tmp:
   for i,raw in enumerate([new_worker,provider]+[x[1] for x in plan.values()]):
    file=Path(tmp)/(str(i)+".cjs");file.write_bytes(raw);run([node,"--check",file])
  inventory();check_key()
  transient_check(node,NEW_WORKER if installed else OLD_WORKER,installed)
  if not existing:
   psql(migration(finish_sql,new_state,False))
   need(not schema_status(finish_sql,old_state,new_state),"Preflight unexpectedly persisted schema")
  need(all(trusted(p)==v for p,v in protected.items()),"Concurrent protected-source change")
  print("PASS: Brevo credentials, exact worker, preserved Zoho inbox, durable message-ID schema and unchanged sending eligibility.",flush=True)
  if args.operation=="preflight":
   print("PREFLIGHT COMPLETE; no production files or records changed.",flush=True);return
  if installed:
   print("BREVO OUTBOUND ALREADY INSTALLED; no changes made.",flush=True);return
  backup=Path(tempfile.mkdtemp(prefix="teyza-brevo-backup-",dir="/root"))
  (backup/"old-mail-status.sql").write_bytes(old_state)
  for i,(path,(before,_,_,_)) in enumerate(plan.items()):(backup/str(i)).write_bytes(before)
  (backup/"paths.json").write_text(json.dumps([str(p) for p in plan]))
  print("PRIVATE RECOVERY BACKUP:",backup,flush=True)
  changed=[];created=[];stopped=False;drop_created=False;dir_created=False;admin_restarted=False
  try:
   # No queued or attempting jobs are migrated or retried. Stop the old worker
   # before adding its replacement; never run both dispatchers simultaneously.
   inventory()
   run(["systemctl","stop",MAIL_UNIT],90);stopped=True
   need(mail_show("ActiveState")=="inactive","Old mail worker did not stop")
   inventory()
   if not existing:
    need(not schema_status(finish_sql,old_state,new_state),"Concurrent schema change")
    psql(migration(finish_sql,new_state,True))
   need(schema_status(finish_sql,old_state,new_state),"Brevo completion schema missing")
   for path,raw in ((PROVIDER,provider),(NEW_WORKER,new_worker)):
    need(not os.path.lexists(path),"Concurrent worker file")
    atomic(path,raw,OLD_WORKER.stat());created.append(path)
   transient_check(node,NEW_WORKER,True)
   for path,(before,after,meta,_) in plan.items():
    if before==after:continue
    need(trusted(path)==before,"Concurrent browser source change")
    atomic(path,after,meta);changed.append(path)
   if changed:
    run(["systemctl","restart",UNIT],90);admin_restarted=True;wait()
   for path,(_,after,_,route) in plan.items():
    need(trusted(path)==after,"Installed browser asset differs")
    if route:need(probe(route,200)==after,"Official browser asset differs")
   probe("/admin/communications/queue",401,post=True)
   need(all(trusted(p)==v for p,v in protected.items()),"Protected Admin source changed")
   inventory()
   if not DROP.parent.exists():DROP.parent.mkdir(mode=0o755);dir_created=True
   need(DROP.parent.is_dir() and not DROP.parent.is_symlink() and DROP.parent.stat().st_uid==0 and not DROP.parent.stat().st_mode&0o022,"Unexpected service override directory")
   need(not os.path.lexists(DROP),"Concurrent service override")
   with DROP.open("xb") as f:f.write(config)
   drop_created=True;os.chmod(DROP,0o644)
   run(["systemctl","daemon-reload"])
   verify_credential_bindings(True)
   need(str(NEW_WORKER) in mail_show("ExecStart"),"New mail command not loaded")
   run(["systemctl","start",MAIL_UNIT],90);time.sleep(3);active(MAIL_UNIT)
   need(str(NEW_WORKER) in mail_show("ExecStart"),"Brevo worker not selected")
   stopped=False
  except BaseException:
   # If the new worker started, stop it before restoring Zoho. Durable
   # attempting/accepted rows are never reset or retried by rollback.
   if drop_created:run(["systemctl","stop",MAIL_UNIT],90);stopped=True
   if drop_created:DROP.unlink();run(["systemctl","daemon-reload"])
   if dir_created and not any(DROP.parent.iterdir()):DROP.parent.rmdir()
   for path in reversed(created):path.unlink()
   for path in reversed(changed):
    before,after,meta,_=plan[path];need(trusted(path)==after,"Concurrent change; inspect backup")
    atomic(path,before,meta)
   if admin_restarted:run(["systemctl","restart",UNIT],90);wait()
   if stopped:run(["systemctl","start",MAIL_UNIT],90);active(MAIL_UNIT)
   print("PREVIOUS MAIL TRANSPORT RESTORED. Additive message-ID compatibility retained if committed; no mail job reset. Backup:",backup,flush=True);raise
  print("BREVO OUTGOING MAIL WORKER INSTALLED. Zoho inbox retained. Existing sending permission and duplicate controls unchanged. Installer queued no emails. Backup:",backup,flush=True)
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
