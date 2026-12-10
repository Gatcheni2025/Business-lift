#!/usr/bin/env python3
"""Restore only a valid Admin session after refresh; no credentials in browser storage."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

BASE="9f145be574886eb7a3beeb7f614d614d47000ee8"
ASSETS="bc1f6b93645440dc95811700ec2da229a23cc7d7"
IDLE_PIN="7c442a7365f1a1306090c03a6ada908dbb69bed1"
RESTORE_PIN="bbcabbd03d84d2e22e0c3c7595c3f8189a687b1a"
SERVER_PIN="2ad2aabc649cb70656bc82ea90f1d19b33338613"
BROWSER_PIN="caa00d7b41d7495bd8b9a20afcfa4125e537e780"
ROOT="tools/vps-deployment/"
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
def replace(raw,a,b):
 if raw.count(b)==1 and a not in raw.replace(b,b"",1):return raw
 need(raw.count(a)==1 and b not in raw,"Unexpected exact source anchor: "+str(a[:110]))
 return raw.replace(a,b,1)
AUTH_SIG=b"async function session(token){"
AUTH_SELECT=b"SELECT s.account_id,s.role,s.province FROM teyza.staff_sessions s ${sessionJoins}"
AUTH_RETURN=b"if(!row)throw unauthorized();\n    return identity(row);"
AUTH_COLUMNS=b"SELECT s.account_id,s.role,s.province,s.activity_seq::text AS activity_seq, floor(extract(epoch FROM (least(s.absolute_expires_at,s.last_activity_at+interval '10 minutes')-statement_timestamp()))*1000)::integer AS remaining_ms FROM teyza.staff_sessions s ${sessionJoins}"
AUTH_TIMING=b"if(!row)throw unauthorized();\n    return includeTiming?{...identity(row),sessionTiming:{remainingMs:row.remaining_ms,activitySeq:Number(row.activity_seq)}}:identity(row);"
def auth_candidate(raw,idle,old):
 raw=idle.auth_candidate(raw,old)
 raw=replace(raw,AUTH_SIG,b"async function session(token,includeTiming=false){")
 raw=replace(raw,AUTH_SELECT,AUTH_COLUMNS)
 return replace(raw,AUTH_RETURN,AUTH_TIMING)
TOKEN=b"const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization||'')?.[1];"
LOGIN=b"result={identity:publicIdentity(i),sessionToken:i.sessionToken};"
SESSION=b"result={identity:publicIdentity(await auth.session(token))};"
ACTIVITY=b"result={identity:publicIdentity(await auth.activity(token,d))};"
LOGOUT=b"result=await auth.logout(token);"
def gateway_candidate(raw,helper):
 # The cookie path sits behind exactly the same original host/origin/header guards.
 for anchor in (b"req.headers.host!==HOST",b"req.headers['x-teyza-admin']!=='1'",b"req.method==='POST'&&req.headers.origin!==ORIGIN"):
  need(raw.count(anchor)==1,"Original gateway request protection differs")
 raw=replace(raw,b"'use strict';",b"'use strict';\n"+helper)
 raw=replace(raw,TOKEN,b"const token=teyzaRequestToken(req);")
 raw=replace(raw,LOGIN,b"if(teyzaCookieMode(req)){result=await teyzaCookieSession(auth,i.sessionToken);teyzaSetSessionCookie(res,i.sessionToken);}else "+LOGIN)
 raw=replace(raw,SESSION,b"result=teyzaCookieMode(req)?await teyzaCookieSession(auth,token):{identity:publicIdentity(await auth.session(token))};")
 raw=replace(raw,ACTIVITY,b"const renewed=await auth.activity(token,d);result=teyzaCookieMode(req)?await teyzaCookieSession(auth,token):{identity:publicIdentity(renewed)};")
 return replace(raw,LOGOUT,LOGOUT+b"if(teyzaCookieMode(req))teyzaClearSessionCookie(res);")
HEADER=b"const headers={'X-Teyza-Admin':'1'};if(authToken)headers.Authorization=\x60Bearer ${authToken}\x60;"
HEADER_NEW=b"const headers={'X-Teyza-Admin':'1','X-Teyza-Session-Mode':'cookie-v1'};if(authToken)headers['X-Teyza-Session-Key']=authToken;"
LOGIN_START=b"$('login-form').addEventListener('submit',async e=>{e.preventDefault();"
LOGIN_REQUEST=b"const r=await api('login',{email:$('email').value,password:$('password').value},null);"
LOGIN_RESULT=b"token=r.sessionToken;identity=r.identity;resetAdminIdleActivity();deadline=Date.now()+identity.idleMs;activityId=0;$('password').value='';$('login').hidden=true;$('workspace').hidden=false;buildNav();syncAdminIdleControls();"
RESET=b"resetAdminIdleActivity();generation++;token=null;identity=null;deadline=0;"
POLL=b"setInterval(async()=>{if(!token)return;const g=generation;try{await api('session');}catch(e){if(g===generation)handleError(e,'workspace-status');}},15000);"
BOOT=b"\nqueueMicrotask(()=>void teyzaRestoreSession());\n"
def browser_candidate(raw,idle,old,helper):
 if helper in raw:
  need(raw.count(helper)==1 and raw.count(BOOT)==1 and raw.count(HEADER_NEW)==1 and b"token=r.sessionToken;" not in raw,"Mixed restoration browser policy")
  return raw
 raw=idle.browser_candidate(raw,old)
 raw=replace(raw,HEADER,HEADER_NEW)
 raw=replace(raw,b"cache:'no-store',redirect:'error'});",b"cache:'no-store',redirect:'error',credentials:'same-origin',...(route==='session'?{signal:AbortSignal.timeout(5000)}:{})});")
 raw=replace(raw,LOGIN_START,helper+b"\n"+LOGIN_START+b"if(teyzaRestoring)return;")
 raw=replace(raw,LOGIN_REQUEST,b"const started=Date.now();"+LOGIN_REQUEST)
 raw=replace(raw,LOGIN_RESULT,b"teyzaActivateSession(r,started);")
 raw=replace(raw,RESET,b"if(token)teyzaBlockRestore(true);teyzaSessionSeq=-1;"+RESET)
 raw=replace(raw,POLL,b"setInterval(()=>void teyzaRefreshSessionTiming(),15000);")
 activity=idle.helper(old)
 newer=activity
 a=b"api('activity',{activityId:++activityId},t).then(r=>{"
 b=b"api('activity',{activityId:++activityId,activityLagMs:Math.min(60000,Math.max(0,sent-pending.at))},t).then(r=>{"
 newer=replace(newer,a,b)
 a=b"if(r.identity?.idleMs!==600000||r.identity?.role!==identity?.role||r.identity?.scope!==identity?.scope){void signOut('Session policy changed. Sign in again.');return;}\n  deadline=sent+r.identity.idleMs;"
 newer=replace(newer,a,b"if(!teyzaApplySessionTiming(r,sent)){reset('Session changed. Sign in again.');return;}")
 newer=replace(newer,b".catch(e=>{if(g===generation&&t===token)handleError(e,'workspace-status');})",b".catch(e=>{if(g===generation&&t===token){if(e.status===409)void teyzaRefreshSessionTiming();else handleError(e,'workspace-status');}})")
 need(newer.count(b"void signOut('Session expired. Sign in again.');")==3,"Unexpected original activity expiry logic")
 newer=newer.replace(b"void signOut('Session expired. Sign in again.');",b"void teyzaRefreshSessionTiming();")
 raw=replace(raw,activity,newer)
 raw=replace(raw,old.NEW_COUNTDOWN,b"setInterval(()=>{if(token&&Date.now()>=deadline)void teyzaRefreshSessionTiming();},1000);")
 need(b"headers.Authorization=" not in raw and b"token=r.sessionToken;" not in raw,"Other browser bearer handling requires review")
 return raw+BOOT
def install(root,idle,old,acq,prior,save,loc,guidance,restore,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 gw=loc.STAFF/"gateway.cjs";gw_raw=loc.trusted(gw)
 need(acq.gateway_candidate(gw_raw,save)==gw_raw,"Existing acquisition gateway differs")
 sql=fetch(acq.ASSETS,"services/teyza-staff-campaigns/acquisition-channel-status.sql",acq.PINS["acquisition-channel-status.sql"])
 need(acq.schema_exists(m),"Existing acquisition status missing");acq.verify_schema(m,sql)
 whatsapp=fetch(guidance.ASSET,guidance.HELPER,guidance.NEW_PIN)
 email=fetch(restore.ASSET,"services/teyza-staff-campaigns/business-mail-manual-ui.js",restore.PINS["business-mail-manual-ui.js"][1])
 email=email.replace(prior.HOOK,prior.HOOK_NEW,1)
 rows=fetch(restore.BASE,"services/teyza-staff-campaigns/acquisition-channel-ui.js",restore.ROW_PIN)
 server=fetch(ASSETS,ROOT+"admin-session-cookie-gateway.cjs",SERVER_PIN)
 browser=fetch(ASSETS,ROOT+"admin-session-cookie-browser.js",BROWSER_PIN)
 auth=loc.STAFF/"auth.cjs";auth_raw=loc.trusted(auth)
 plan={auth:(auth_raw,auth_candidate(auth_raw,idle,old),auth.stat(),None),gw:(gw_raw,gateway_candidate(gw_raw,server),gw.stat(),None)}
 html=loc.trusted(loc.STAFF/"index.html")
 need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs");prior.official_probe("/admin/",html)
 active=0
 for key,(name,route) in loc.BUNDLES.items():
  path=loc.STAFF/name
  if key!="v5" and not os.path.lexists(path):continue
  raw=loc.trusted(path)
  need(all(raw.count(v)==1 for v in (acq.ROW_NEW,whatsapp,email,rows)),"Latest email status and acquisition helpers must be retained")
  need(g.checked_admin_probe(route,200)==raw,"Existing Admin bundle differs");prior.official_probe(route,raw)
  new=browser_candidate(raw,idle,old,browser)
  need(all(new.count(v)==1 for v in (acq.ROW_NEW,whatsapp,email,rows)),"Communication helper changed")
  plan[path]=(raw,new,path.stat(),route)
  active+=html.count(b'src="'+route.encode()+b'"')
 need(active==1,"Unknown active Admin browser bundle")
 before=old.inventory(m);after=idle.database_plan(before,old)
 db_change=not old.same_inventory(before,after)
 idle_change=idle.auth_candidate(auth_raw,old)!=auth_raw
 need(idle_change or not db_change,"Mixed deployed idle policy; inspect before changing")
 pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
 need(pid.isdigit() and int(pid)>1,"Staff service inactive")
 node=m.root_path(Path("/proc")/pid/"exe")
 for i,(path,(_,data,_,_)) in enumerate(plan.items()):
  js=root/(str(i)+".cjs");js.write_bytes(data);m.command([node,"--check",js])
 migration=idle.db_script(old,before,after,auth_raw,True)
 if db_change:
  need(migration.count(b"COMMIT;")==1,"Unexpected migration transaction")
  idle.run_sql(m,migration.replace(b"COMMIT;",b"ROLLBACK;"))
  need(old.same_inventory(old.inventory(m),before),"Preflight unexpectedly changed functions")
 print("PASS: Exact authentication, cookie transport, session restoration, ten-minute idle guards and existing communications",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no production changes persisted.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-admin-session-restore-backup-",dir="/root"))
 for i,(path,(raw,_,_,_)) in enumerate(plan.items()):m.write_private(backup/str(i),raw)
 m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
 m.write_private(backup/"database-functions.json",json.dumps(before).encode())
 changed=[];db_applied=False;restarted=False
 try:
  need(old.same_inventory(old.inventory(m),before),"Concurrent database change")
  if db_change:idle.run_sql(m,migration);db_applied=True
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
  need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page changed");prior.official_probe("/admin/",html)
  g.checked_admin_probe("/admin/session",401)
  g.checked_admin_probe("/admin/directory/search",401,post=True)
  g.checked_admin_probe("/admin/communications/queue",401,post=True)
  probe=subprocess.check_output(["curl","--disable","--proto","=https","-sS","--max-time","20","-o","/dev/null","-w","%{http_code}","-H","X-Teyza-Admin: 1","-H","X-Teyza-Session-Mode: cookie-v1","https://admin.teyza.co.za/admin/session"],timeout=25)
  need(probe==b"401","Unauthenticated official cookie-session probe differs")
 except BaseException:
  for path in reversed(changed):
   raw,new,meta,_=plan[path];need(loc.trusted(path)==new,"Concurrent source change; private backup: "+str(backup));g.atomic(path,raw,meta)
  if db_applied:
   actual=old.inventory(m);need(old.same_inventory(actual,after),"Concurrent database change; inspect private backup")
   idle.run_sql(m,old.database_script(actual,before));need(old.same_inventory(old.inventory(m),before),"Database rollback differs")
  if restarted:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  print("PREVIOUS ADMIN POLICY RESTORED; expired sessions remain expired. Backup:",backup,flush=True);raise
 print("ADMIN REFRESH SESSION RESTORATION INSTALLED. Secure HttpOnly session cookie. Server-controlled 10-minute inactivity. Existing absolute expiry retained.",flush=True)
 print("EMAIL STATUS, WHATSAPP AND ACQUISITION RETAINED. No messages or payments initiated. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-admin-session-restore-",dir="/root") as tmp:
  root=Path(tmp)
  idle=module(root,"idle",fetch(BASE,ROOT+"install-admin-inactivity-policy.py",IDLE_PIN))
  old=module(root,"old_idle",fetch(idle.BASE,idle.OLD_REL,idle.BASE_PIN))
  restore=module(root,"restoration",fetch(BASE,ROOT+"install-email-status-restoration.py",RESTORE_PIN))
  guidance=module(root,"guidance",fetch(idle.BASE,idle.GUIDANCE_REL,idle.GUIDANCE_PIN))
  acq=module(root,"acquisition",fetch(guidance.BASE,ROOT+"install-acquisition-channel-status.py",guidance.BASE_PIN))
  prior=module(root,"communications",fetch(acq.BASE,ROOT+"install-admin-communications-format.py",acq.BASE_PIN))
  save=module(root,"save_send",fetch(prior.BASE,ROOT+"install-voucher-save-send.py",prior.BASE_PIN))
  base=module(root,"campaigns",fetch(save.BASE_COMMIT,ROOT+"install-voucher-campaigns.py",save.BASE_PIN))
  loc=module(root,"location",fetch(base.LOCATION_COMMIT,ROOT+"install-signup-location-reuse.py",base.LOCATION_PIN))
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(root,idle,old,acq,prior,save,loc,guidance,restore,args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
