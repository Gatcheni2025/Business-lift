#!/usr/bin/env python3
"""Ten-minute genuine inactivity across the Admin portal. No business/payment changes."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

BASE="1160687830f5b23dad4827cc8a8f5648d63ed920"
BASE_PIN="4277e303293389cc42ea099eb307a06f4623692f"
GUIDANCE_PIN="e1a3371be3fc04c4a31691e347fcd216d8c0b152"
OLD_REL="tools/vps-deployment/install-admin-idle-10m.py"
GUIDANCE_REL="tools/vps-deployment/install-whatsapp-sent-guidance.py"
GUARD="s.last_activity_at>statement_timestamp()-interval '10 minutes'"
AUTH_CONST=b"const IDLE_MS=600000;"

def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def fetch(commit,path,pin):
 raw=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+path],timeout=50)
 need(blob(raw)==pin,"Pinned source differs: "+path)
 return raw
def module(root,name,raw):
 p=root/(name+".py");p.write_bytes(raw)
 spec=importlib.util.spec_from_file_location(name,p)
 obj=importlib.util.module_from_spec(spec);spec.loader.exec_module(obj);return obj
def auth_candidate(raw,old):
 # Retain the existing role/credential checks, activity sequencing, and
 # absolute security expiration. Change only the idle duration and guard.
 if raw.count(AUTH_CONST)==1 and raw.count(GUARD.encode())==1:
  need(old.AUTH_CONST not in raw and old.OLD.encode() not in raw and old.NEW.encode() not in raw,"Mixed authentication idle policy")
  return raw
 need(raw.count(old.AUTH_CONST)==1,"Unknown staff authentication constant")
 if old.AUTH_NEW_CONST in raw:
  need(raw.count(old.AUTH_NEW_CONST)==1 and raw.count(old.AUTH_NEW_IDENTITY)==1,"Unexpected scoped authentication identity")
  raw=old.one(raw,old.AUTH_NEW_CONST,AUTH_CONST)
  raw=old.one(raw,old.AUTH_NEW_IDENTITY,old.AUTH_IDENTITY)
  raw=old.one(raw,old.NEW.encode(),GUARD.encode())
 else:
  need(raw.count(old.AUTH_IDENTITY)==1,"Unexpected authentication identity")
  raw=old.one(raw,old.AUTH_CONST,AUTH_CONST)
  raw=old.one(raw,old.OLD.encode(),GUARD.encode())
 need(raw.count(AUTH_CONST)==1 and raw.count(GUARD.encode())==1,"Authentication guard mismatch")
 return raw
def helper(old):
 s=old.AUTO
 changes=[
 (b"// Full Admin activity is renewed only by a trusted user gesture, never polling.",b"// All authorized portal staff: only genuine visible user activity renews the session."),
 (b"function fullAdminIdle(){return identity?.role==='admin'&&identity.scope==='full';}",b"function fullAdminIdle(){return identity?.idleMs===600000;}"),
 (b"Date.now()-pending.at>2500",b"Date.now()-pending.at>6500"),
 (b"1000-(Date.now()-adminGestureLast)",b"5000-(Date.now()-adminGestureLast)"),
 (b"r.identity?.role!=='admin'||r.identity?.scope!=='full'",b"r.identity?.role!==identity?.role||r.identity?.scope!==identity?.scope"),
 (b"['pointerdown','keydown','wheel','touchmove','input','change']",b"['pointerdown','pointermove','keydown','wheel','touchstart','touchmove','input','change']"),
 ]
 for a,b in changes:s=old.one(s,a,b)
 return s
def browser_candidate(raw,old):
 new=helper(old)
 if raw.count(new)==1:
  need(old.AUTO not in raw and raw.count(old.NEW_COUNTDOWN)==1,"Mixed browser idle policy")
  return raw
 if old.AUTO in raw:
  need(raw.count(old.AUTO)==1 and raw.count(old.NEW_COUNTDOWN)==1,"Unexpected earlier idle helper")
  return old.one(raw,old.AUTO,new)
 # Only replace the original exact login/logout/manual/clock anchors.
 # Preserve the entire current acquisition and communications suffix.
 return old.one(old.browser_candidate(raw,False),old.AUTO,new)
def database_plan(rows,old):
 expected=old.FUNCTIONS|{("teyza","voucher_campaign_actor")}
 found={(r["schema"],r["name"]) for r in rows}
 need(len(rows)==len(expected) and found==expected,"Unexpected session function inventory: "+", ".join(sorted(s+"."+n for s,n in found)))
 out=[]
 for r in rows:
  choices=[s for s in (old.OLD,old.NEW,GUARD) if r["source"].count(s)==1 and r["definition"].count(s)==1]
  need(len(choices)==1,"Unknown session guard: "+r["schema"]+"."+r["name"])
  s=choices[0]
  out.append({**r,"source":r["source"].replace(s,GUARD,1),"definition":r["definition"].replace(s,GUARD,1)})
 return out
def db_script(old,before,after,previous_auth,expire):
 raw=old.database_script(before,after)
 if expire:
  prior="(CASE WHEN role='admin' THEN interval '10 minutes' ELSE interval '5 minutes' END)" if old.AUTH_NEW_CONST in previous_auth else "interval '5 minutes'"
  if AUTH_CONST not in previous_auth:
   stmt=("UPDATE teyza.staff_sessions SET absolute_expires_at=statement_timestamp() WHERE absolute_expires_at>statement_timestamp() AND last_activity_at<=statement_timestamp()-"+prior+";").encode()
   raw=old.one(raw,b"END $idle_guard$;",b"END $idle_guard$;\n"+stmt)
 return raw
def run_sql(m,data):
 m.command(m.PSQL+["-w","-f","-"],data=data,timeout=90)
def install(root,old,acq,prior,save,loc,guidance,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 gw=loc.trusted(loc.STAFF/"gateway.cjs")
 need(acq.gateway_candidate(gw,save)==gw,"Existing acquisition gateway differs")
 sql=fetch(acq.ASSETS,"services/teyza-staff-campaigns/acquisition-channel-status.sql",acq.PINS["acquisition-channel-status.sql"])
 need(acq.schema_exists(m),"Existing acquisition status missing");acq.verify_schema(m,sql)
 whatsapp=fetch(guidance.ASSET,guidance.HELPER,guidance.NEW_PIN)
 auth=loc.STAFF/"auth.cjs";auth_raw=loc.trusted(auth)
 plan={auth:(auth_raw,auth_candidate(auth_raw,old),auth.stat(),None)}
 html=loc.trusted(loc.STAFF/"index.html")
 need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs");prior.official_probe("/admin/",html)
 active=0
 for key,(name,route) in loc.BUNDLES.items():
  path=loc.STAFF/name
  if key!="v5" and not os.path.lexists(path):continue
  raw=loc.trusted(path)
  need(raw.count(acq.ROW_NEW)==1 and raw.count(whatsapp)==1,"Latest working acquisition and WhatsApp helper must be retained")
  need(g.checked_admin_probe(route,200)==raw,"Existing Admin bundle differs");prior.official_probe(route,raw)
  new=browser_candidate(raw,old)
  need(new.count(acq.ROW_NEW)==1 and new.count(whatsapp)==1,"Communication helper changed")
  plan[path]=(raw,new,path.stat(),route)
  active+=html.count(b'src="'+route.encode()+b'"')
 need(active==1,"Unknown active Admin browser bundle")
 before=old.inventory(m);after=database_plan(before,old)
 db_change=not old.same_inventory(before,after)
 auth_change=plan[auth][0]!=plan[auth][1]
 need(auth_change or not db_change,"Mixed deployed idle policy; inspect before changing")
 pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
 need(pid.isdigit() and int(pid)>1,"Staff service inactive")
 node=m.root_path(Path("/proc")/pid/"exe")
 for i,(path,(_,data,_,_)) in enumerate(plan.items()):
  js=root/(str(i)+".cjs");js.write_bytes(data);m.command([node,"--check",js])
 migration=db_script(old,before,after,auth_raw,True)
 if db_change:
  need(migration.count(b"COMMIT;")==1,"Unexpected migration transaction")
  run_sql(m,migration.replace(b"COMMIT;",b"ROLLBACK;"))
  need(old.same_inventory(old.inventory(m),before),"Preflight unexpectedly changed functions")
 print("PASS: "+str(len(before))+" database session guards, authentication, genuine activity, and current Admin bundles",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no production changes persisted.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-admin-inactivity-backup-",dir="/root"))
 for i,(path,(raw,_,_,_)) in enumerate(plan.items()):m.write_private(backup/str(i),raw)
 m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
 m.write_private(backup/"database-functions.json",json.dumps(before).encode())
 changed=[];db_applied=False;restarted=False
 try:
  need(old.same_inventory(old.inventory(m),before),"Concurrent database change")
  if db_change:run_sql(m,migration);db_applied=True
  need(old.same_inventory(old.inventory(m),after),"Installed database guards differ")
  for path,(raw,new,meta,_) in plan.items():
   need(loc.trusted(path)==raw,"Concurrent source change: "+path.name)
   if raw==new:continue
   g.atomic(path,new,meta);changed.append(path)
  if changed:restarted=True;m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
  g.wait_staff()
  for path,(_,new,_,route) in plan.items():
   need(loc.trusted(path)==new,"Installed asset differs: "+path.name)
   if route:
    need(g.checked_admin_probe(route,200)==new,"Updated browser asset not served");prior.official_probe(route,new)
  need(loc.trusted(loc.STAFF/"gateway.cjs")==gw and g.checked_admin_probe("/admin/",200)==html,"Existing Admin gateway/page changed");prior.official_probe("/admin/",html)
  g.checked_admin_probe("/admin/directory/search",401,post=True)
  g.checked_admin_probe("/admin/communications/queue",401,post=True)
 except BaseException:
  for path in reversed(changed):
   raw,new,meta,_=plan[path];need(loc.trusted(path)==new,"Concurrent source change; private backup: "+str(backup));g.atomic(path,raw,meta)
  if db_applied:
   actual=old.inventory(m);need(old.same_inventory(actual,after),"Concurrent database change; inspect private backup")
   run_sql(m,old.database_script(actual,before));need(old.same_inventory(old.inventory(m),before),"Database rollback differs")
  if restarted:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  print("PREVIOUS ADMIN POLICY RESTORED; expired sessions remain expired. Backup:",backup,flush=True);raise
 print("ADMIN PORTAL: 10 MINUTES OF INACTIVITY FOR ALL STAFF. Trusted user activity renews; background polling does not.",flush=True)
 print("COUNTDOWN AND MANUAL CONTINUE HIDDEN. Existing absolute security expiry retained.",flush=True)
 print("ADMIN COMMUNICATIONS AND ACQUISITION RETAINED. No payment, provider or business record changes. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-admin-inactivity-",dir="/root") as tmp:
  root=Path(tmp)
  old=module(root,"old_idle",fetch(BASE,OLD_REL,BASE_PIN))
  guidance=module(root,"guidance",fetch(BASE,GUIDANCE_REL,GUIDANCE_PIN))
  acq=module(root,"acquisition",fetch(guidance.BASE,"tools/vps-deployment/install-acquisition-channel-status.py",guidance.BASE_PIN))
  prior=module(root,"communications",fetch(acq.BASE,"tools/vps-deployment/install-admin-communications-format.py",acq.BASE_PIN))
  save=module(root,"save_send",fetch(prior.BASE,"tools/vps-deployment/install-voucher-save-send.py",prior.BASE_PIN))
  base=module(root,"campaigns",fetch(save.BASE_COMMIT,"tools/vps-deployment/install-voucher-campaigns.py",save.BASE_PIN))
  loc=module(root,"location",fetch(base.LOCATION_COMMIT,"tools/vps-deployment/install-signup-location-reuse.py",base.LOCATION_PIN))
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(root,old,acq,prior,save,loc,guidance,args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
