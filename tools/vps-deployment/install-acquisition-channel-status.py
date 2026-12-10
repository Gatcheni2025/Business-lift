#!/usr/bin/env python3
"""Acquisition-only completion/status update. No messages or contact records created."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import importlib.util

BASE="fe4e7cfddaea72bf4afa31f94f169c44fb6bd5a4"
BASE_PIN="5cf5623bf69a8ff48c366150e4b0cc93c781d889"
ASSETS="805cbb0f2578a23444a421f866aa2cc70f272e70"
PINS={
 "business-mail-manual-ui.js":"06c8413194ff065b0c1898f88161f38011370ec8",
 "business-mail-voucher-copy-route.cjs":"ccef538e09f748c4913e183613d41f2a753974a3",
 "whatsapp-manual-ui.js":"fa4756a2e78e882b1af1d210dbd7acbf07a01b6f",
 "business-introduction-email.js":"4b951e58a3640c57bffcdd37e3e902cf76334b7d",
 "acquisition-channel-status.cjs":"4ab7051cf3bac804ae97b3792432e6259461b1e7",
 "acquisition-channel-status.sql":"2c62fca14bdde5dbc46e9e00793f26c33b306366",
 "acquisition-channel-ui.js":"dd24a388a93f432a89bf473148ffd58155603ec4",
}
ROW=b"""function mark(){const seen=viewedContacts.has(e.placeId);tr.classList.toggle('contact-viewed',seen);btn.textContent=seen?'Contact viewed':'View contact';}
   mark();btn.type='button';btn.onclick=()=>openContact(e,mark);const mail=document.createElement('button');mail.type='button';mail.className='row-email';mail.textContent='Send email';mail.onclick=()=>openContact(e,mark,false,'email');td.append(btn,mail);tr.append(td);$('results').append(tr);"""
ROW_NEW=b"teyzaAcquisitionRow(e,tr,td,btn);"
SEARCH=b"if(isSearch){contacts.remember(current,token,result);ops.remember(current,token,result);}"
SEARCH_NEW=b"""if(isSearch){result=await require('./acquisition-channel-status.cjs').annotateSearch(db,token,result);if(!same(await auth.session(token),id))throw err(403,'Session changed.');contacts.remember(current,token,result);ops.remember(current,token,result);}"""
OPT=b"if(action==='opt_out'){$('composer').hidden=true;"
OPT_NEW=b"if(action==='opt_out'){teyzaSyncAcquisitionStatus(p,{optOut:true});$('composer').hidden=true;"
SIGNATURE="teyza.acquisition_channel_status_v1(bytea,jsonb)"
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def fetch(commit,path,pin):
 raw=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+path],timeout=50)
 need(blob(raw)==pin,"Pinned source differs: "+path)
 return raw
def module(root,name,raw):
 path=root/(name+".py");path.write_bytes(raw)
 spec=importlib.util.spec_from_file_location(name,path)
 obj=importlib.util.module_from_spec(spec);spec.loader.exec_module(obj);return obj
def swap(raw,old,new,label):
 if raw.count(new)==1 and old not in raw:return raw
 need(raw.count(old)==1 and new not in raw,"Unexpected source: "+label)
 return raw.replace(old,new,1)
def ui_candidate(raw,prior,old,assets):
 old_composer=old["business-introduction-email.js"]+b"\n"+prior.combined(old["whatsapp-manual-ui.js"],old["business-mail-manual-ui.js"])
 new_composer=assets["acquisition-channel-ui.js"]+b"\n"+assets["business-introduction-email.js"]+b"\n"+prior.combined(assets["whatsapp-manual-ui.js"],assets["business-mail-manual-ui.js"])
 raw=swap(raw,old_composer,new_composer,"installed communication composer")
 raw=swap(raw,ROW,ROW_NEW,"directory row renderer")
 raw=swap(raw,prior.RENDER_NEW,prior.RENDER_NEW.replace(b"queueMicrotask",b"teyzaSyncAcquisitionContact(currentContact);queueMicrotask",1),"contact activity render")
 return swap(raw,OPT,OPT_NEW,"opt-out activity render")
def gateway_candidate(raw,save_send):
 raw=swap(raw,SEARCH,SEARCH_NEW,"authorized search gateway")
 old=save_send.DIRECTORY_NEW
 new=old.replace(b"result={...result,outreach:state};",b"result={...result,outreach:{...state,channelStatus:await require('./acquisition-channel-status.cjs').statusForEntry(db,token,state.entry)}};if(!same(await auth.session(token),id))throw err(403,'Session changed.');")
 need(new!=old,"Directory contact anchor unavailable")
 raw=swap(raw,old,new,"authorized contact status")
 old=save_send.QUEUE_NEW
 new=old.replace(b"'evidence','attested']",b"'evidence','attested','sender','requestReference','externalRecipient']")
 need(new!=old,"Correspondence allowlist anchor unavailable")
 return swap(raw,old,new,"correspondence allowlist")
def sql_run(m,data):
 m.command(m.PSQL+["-w","-f","-"],data=data,timeout=60)
def schema_exists(m):
 return m.psql("SELECT (to_regprocedure('"+SIGNATURE+"') IS NOT NULL)::int")=="1"
def verify_schema(m,sql):
 # Verify the exact reviewed function body and restricted grant; never replace an unknown function.
 body=sql.split(b" AS $$",1)[1].split(b"$$;",1)[0]
 expected=hashlib.md5(body).hexdigest()
 need(m.psql("SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('"+SIGNATURE+"')")==expected,"Existing acquisition status function differs")
 need(m.psql("SELECT (prosecdef AND has_function_privilege('teyza_staff_app',oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE'))::int FROM pg_proc WHERE oid=to_regprocedure('"+SIGNATURE+"')")=="1","Acquisition status privileges differ")
def install(root,prior,save_send,loc,apply):
 _,g=loc.load();m=g.m;g.wait_staff()
 need(g.STAFF==loc.STAFF and m.output(["systemctl","show",g.STAFF_UNIT,"-p","WorkingDirectory","--value"])==str(loc.STAFF),"Unexpected staff installation")
 assets={k:fetch(ASSETS,"services/teyza-staff-campaigns/"+k,v) for k,v in PINS.items()}
 old={k:fetch(BASE,"services/teyza-staff-campaigns/"+k,v) for k,v in prior.PINS.items()}
 plan={};routes={}
 gw=loc.STAFF/"gateway.cjs";raw=loc.trusted(gw)
 plan[gw]=(raw,gateway_candidate(raw,save_send),gw.stat())
 path=loc.STAFF/"voucher-save-send-route.cjs";raw=loc.trusted(path)
 need(raw in (old["business-mail-voucher-copy-route.cjs"],assets["business-mail-voucher-copy-route.cjs"]),"Unexpected deployed correspondence route")
 plan[path]=(raw,assets["business-mail-voucher-copy-route.cjs"],path.stat())
 path=loc.STAFF/"acquisition-channel-status.cjs";raw=loc.trusted(path) if os.path.lexists(path) else None
 need(raw is None or raw==assets[path.name],"Unknown existing status adapter")
 plan[path]=(raw,assets[path.name],path.stat() if raw is not None else gw.stat())
 need(loc.trusted(loc.STAFF/"business-introduction-email.js")==assets["business-introduction-email.js"],"Approved email template differs")
 for key,(name,route) in loc.BUNDLES.items():
  path=loc.STAFF/name
  if key!="v5" and not os.path.lexists(path):continue
  raw=loc.trusted(path)
  need(g.checked_admin_probe(route,200)==raw,"Existing Admin asset differs")
  prior.official_probe(route,raw)
  plan[path]=(raw,ui_candidate(raw,prior,old,assets),path.stat());routes[path]=route
 html=loc.trusted(loc.STAFF/"index.html")
 need(g.checked_admin_probe("/admin/",200)==html,"Existing Admin page differs")
 prior.official_probe("/admin/",html)
 pid=m.output(["systemctl","show",g.STAFF_UNIT,"-p","MainPID","--value"])
 need(pid.isdigit() and int(pid)>1,"Staff service inactive")
 node=m.root_path(Path("/proc")/pid/"exe")
 for i,(_,(_,data,_)) in enumerate(plan.items()):
  js=root/(str(i)+".cjs");js.write_bytes(data);m.command([node,"--check",js])
 need(m.psql("SELECT (to_regprocedure('teyza.voucher_campaign_actor(bytea)') IS NOT NULL AND to_regprocedure('teyza.mailbox_correspondence_record(bytea,text,text,jsonb,text,boolean)') IS NOT NULL AND to_regprocedure('teyza.mailbox_correspondence_state(bytea,text,text)') IS NOT NULL AND to_regprocedure('teyza.nbc_ops_v5(bytea,text,text,jsonb)') IS NOT NULL AND to_regclass('teyza.mailbox_correspondence_sent') IS NOT NULL AND to_regclass('teyza.nbc_operations_events') IS NOT NULL AND to_regclass('teyza.mail_v6_jobs') IS NOT NULL AND to_regclass('teyza.voucher_campaign_attempt') IS NOT NULL)::int")=="1","Existing activity ledgers unavailable")
 sql=assets["acquisition-channel-status.sql"]
 existed=schema_exists(m)
 if existed:verify_schema(m,sql)
 else:
  need(sql.count(b"COMMIT;")==1,"Migration transaction differs")
  sql_run(m,sql.replace(b"COMMIT;",b"ROLLBACK;"))
  need(not schema_exists(m),"Preflight unexpectedly persisted schema")
 print("PASS: Exact deployed gateway, result renderer, existing ledgers, official Admin and syntax",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no production assets or records changed.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-acquisition-status-backup-",dir="/root"))
 for i,(path,(before,_,_)) in enumerate(plan.items()):
  if before is not None:m.write_private(backup/str(i),before)
 m.write_private(backup/"paths.json",json.dumps([str(p) for p in plan]).encode())
 m.write_private(backup/"previously_absent.json",json.dumps([str(p) for p,v in plan.items() if v[0] is None]).encode())
 changed=[];created=False
 try:
  if not existed:
   need(not schema_exists(m),"Concurrent database function change")
   sql_run(m,sql);created=True
  verify_schema(m,sql)
  for path,(before,after,meta) in plan.items():
   if before==after:continue
   need((loc.trusted(path) if os.path.lexists(path) else None)==before,"Concurrent source change: "+path.name)
   g.atomic(path,after,meta);changed.append(path)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60)
  g.wait_staff()
  for path,route in routes.items():
   need(g.checked_admin_probe(route,200)==plan[path][1],"Updated acquisition UI not served")
   prior.official_probe(route,plan[path][1])
  need(g.checked_admin_probe("/admin/",200)==html,"Unexpected Admin page change")
  prior.official_probe("/admin/",html)
  for path in plan:need(loc.trusted(path)==plan[path][1],"Installed asset changed: "+path.name)
  g.checked_admin_probe("/admin/communications/queue",401,post=True)
  g.checked_admin_probe("/admin/directory/search",401,post=True)
 except BaseException:
  for path in reversed(changed):
   before,after,meta=plan[path];need(loc.trusted(path)==after,"Concurrent change during rollback: "+str(backup))
   if before is None:path.unlink()
   else:g.atomic(path,before,meta)
  if changed:m.command(["systemctl","restart",g.STAFF_UNIT],timeout=60);g.wait_staff()
  if created:
   verify_schema(m,sql);sql_run(m,("DROP FUNCTION "+SIGNATURE+";").encode())
  print("PREVIOUS ADMIN ASSETS RESTORED. Backup:",backup,flush=True);raise
 print("ACQUISITION CHANNEL STATUS AND SEARCH FILTER INSTALLED. Official Admin verified. No messages sent. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized VPS root operator required")
 with tempfile.TemporaryDirectory(prefix="teyza-acquisition-status-",dir="/root") as tmp:
  root=Path(tmp)
  prior=module(root,"communications",fetch(BASE,"tools/vps-deployment/install-admin-communications-format.py",BASE_PIN))
  save=module(root,"save_send",fetch(prior.BASE,"tools/vps-deployment/install-voucher-save-send.py",prior.BASE_PIN))
  base=module(root,"campaigns",fetch(save.BASE_COMMIT,"tools/vps-deployment/install-voucher-campaigns.py",save.BASE_PIN))
  loc=module(root,"location",fetch(base.LOCATION_COMMIT,"tools/vps-deployment/install-signup-location-reuse.py",base.LOCATION_PIN))
  with open("/run/lock/teyza-commerce-install.lock","a") as lock:
   fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);install(root,prior,save,loc,args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
