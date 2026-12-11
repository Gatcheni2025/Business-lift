#!/usr/bin/env python3
"""Acquisition tab and visible manual email actions only; no send or schema changes."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

BASE="75d4d8bd4149b3fb738f7a425a2baa39d437446b"
RELEASE="3b98cc2299f9885732718cd73666e67da5f938cb"
HELPER_COMMIT="046ef29d7a2a3f8ff10a796ade4a822bbb312b13"
HELPER_PIN="bf692d4e8728a593434809334da634883a11f14a"
OLD={
 "acquisition-view-ui.js":"3a47a9f9da794f4f084b49773b0cec25bd02eadc",
 "business-mail-zoho-self-test-ui.js":"33fef856cdaae3cfeecf51816fcf58acf4f35c61",
 "acquisition-view-groups.css":"770fa65f1fca6bc71ce4f0603fcc9cb42c3b92f5",
 "acquisition-view-status.cjs":"707eb70b8db3df10c94b87ce825f059670fbd972",
}
NEW={
 "acquisition-email-tabs-ui.js":"58feabdedbcb582096aa7a7bec3efaede1581028",
 "business-mail-visible-actions-ui.js":"070629e3f9b551aede3026aa17245224d6811f4c",
 "acquisition-email-tabs.css":"7828d9c27c9e0a4abf379dd7a1a51d637a66012a",
}
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def replace(raw,old,new):
 if raw.count(new)==1 and old not in raw:return raw
 need(raw.count(old)==1 and new not in raw,"Unknown or mixed Admin browser asset")
 return raw.replace(old,new,1)
def verify_email_controls(old,new):
 # All behavior except labels, DOM visibility and the two stable button IDs is identical.
 for a,b in (
  (b"const manual=make('div');manual.id='teyza-manual-email-actions';",b"const manual=make('details');manual.id='teyza-manual-email-actions';"),
  (b"const manualTitle=make('h4','Email actions');",b"const manualTitle=make('summary','Manual email tracking (optional)');"),
  (b"const copy=make('button','Copy Email');copy.id='teyza-copy-email';",b"const copy=make('button','Copy email');"),
  (b"const mark=make('button','Mark Email as Sent');mark.id='teyza-mark-email-sent';",b"const mark=make('button','Mark email as sent');"),
  (b"manual.hidden=!current(active);",b"if(oneClickOffer())manual.hidden=true;"),
  (b":'Mark Email as Sent';",b":'Mark email as sent';"),
 ):
  need(new.count(a)==1,"Unexpected email actions source")
  new=new.replace(a,b,1)
 need(new==old,"Existing email action authorization or sending behavior differs")
def candidate(m,raw,old,new):
 verify_email_controls(old["business-mail-zoho-self-test-ui.js"],new["business-mail-visible-actions-ui.js"])
 raw=replace(raw,old["acquisition-view-ui.js"],new["acquisition-email-tabs-ui.js"])
 return replace(raw,m.hooked(old["business-mail-zoho-self-test-ui.js"]),m.hooked(new["business-mail-visible-actions-ui.js"]))
def style(raw,old,new):
 need(raw.count(old)==1,"Existing acquisition grouping style missing")
 if raw.count(new)==1:return raw
 need(b".teyza-email-tabs" not in raw,"Unknown email tabs style")
 return raw+new
def load_helper(folder):
 raw=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+HELPER_COMMIT+"/tools/vps-deployment/install-brevo-requested-mail.py"],timeout=50)
 need(blob(raw)==HELPER_PIN,"Pinned deployment helper differs")
 p=Path(folder)/"helper.py";p.write_bytes(raw)
 spec=importlib.util.spec_from_file_location("brevo",p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def deploy(m,apply):
 need(m.show("WorkingDirectory")==str(m.ROOT),"Unexpected Admin installation")
 pid=m.wait();node=Path("/proc",pid,"exe").resolve(strict=True);m.trusted(node)
 need(m.run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
 m.active(m.MAIL_UNIT)
 root=m.ROOT
 old={k:m.fetch(BASE,k,pin) for k,pin in OLD.items()}
 new={k:m.fetch(RELEASE,k,pin) for k,pin in NEW.items()}
 protected={root/k:m.trusted(root/k) for k in ("index.html","gateway.cjs","auth.cjs","directory.cjs","voucher-save-send-route.cjs","acquisition-channel-status.cjs","business-introduction-email.js","first-introduction-email.js","requested-introduction-email.js")}
 need(protected[root/"acquisition-channel-status.cjs"]==old["acquisition-view-status.cjs"],"Install the existing acquisition view tracking first")
 need(m.psql("SELECT (to_regclass('teyza.acquisition_contact_views') IS NOT NULL AND to_regprocedure('teyza.acquisition_view_status_v1(bytea,jsonb)') IS NOT NULL AND to_regprocedure('teyza.mailbox_correspondence_record(bytea,text,text,jsonb,text,boolean)') IS NOT NULL)::int;")=="1","Existing view or mail ledger unavailable")
 html=protected[root/"index.html"]
 need(m.probe("/admin/",200)==html,"Unexpected served Admin page")
 plan={}
 path=root/"style.css";raw=m.trusted(path)
 need(b'href="/admin/staff-v72.css"' in html and m.probe("/admin/staff-v72.css",200)==raw,"Unexpected stylesheet")
 plan[path]=(raw,style(raw,old["acquisition-view-groups.css"],new["acquisition-email-tabs.css"]),path.stat(),"/admin/staff-v72.css")
 active=0
 for name,url in (("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")):
  p=root/name
  if not os.path.lexists(p):
   need(name!="app-advertising-studio-v5.js","Missing expected Admin bundle");continue
  before=m.trusted(p);served=None
  if b'src="'+url.encode()+b'"' in html:
   active+=1;need(m.probe(url,200)==before,"Unexpected served bundle");served=url
  revised=candidate(m,before,old,new);plan[p]=(before,revised,p.stat(),served)
 need(active==1,"Unknown active Admin bundle")
 with tempfile.TemporaryDirectory(prefix="teyza-email-tabs-check-",dir="/root") as folder:
  for i,(p,(_,after,_,_)) in enumerate(plan.items()):
   if p.suffix==".css":continue
   temp=Path(folder)/(str(i)+".cjs");temp.write_bytes(after);m.run([node,"--check",temp])
 need(all(m.trusted(p)==raw for p,raw in protected.items()),"Protected source changed")
 print("PASS: independent untouched-email tab, visible copy/sent controls, existing authorization, templates and database unchanged.",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no persistent changes or messages.",flush=True);return
 if all(a==b for a,b,_,_ in plan.values()):
  print("UNTOUCHED EMAIL TAB AND VISIBLE ACTIONS ALREADY INSTALLED.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-email-tabs-backup-",dir="/root"))
 for i,(p,(before,_,_,_)) in enumerate(plan.items()):(backup/str(i)).write_bytes(before)
 (backup/"paths.json").write_text(json.dumps([str(p) for p in plan]))
 print("PRIVATE RECOVERY BACKUP:",backup,flush=True)
 changed=[];stopped=False
 try:
  m.run(["systemctl","stop",m.UNIT],90);stopped=True
  for p,(before,after,meta,_) in plan.items():
   if before==after:continue
   need(m.trusted(p)==before,"Concurrent asset change");m.atomic(p,after,meta);changed.append(p)
  m.run(["systemctl","start",m.UNIT],90);stopped=False;m.wait()
  for p,(_,after,_,url) in plan.items():
   need(m.trusted(p)==after,"Installed source differs")
   if url:need(m.probe(url,200)==after,"Updated asset not served")
  need(m.probe("/admin/",200)==html,"Unexpected Admin page")
  m.probe("/admin/directory/search",401,post=True)
  m.probe("/admin/communications/queue",401,post=True)
  need(all(m.trusted(p)==raw for p,raw in protected.items()),"Protected source changed")
  m.active(m.MAIL_UNIT)
 except BaseException:
  if not stopped:m.run(["systemctl","stop",m.UNIT],90)
  for p in reversed(changed):
   before,after,meta,_=plan[p];need(m.trusted(p)==after,"Concurrent file change; inspect backup");m.atomic(p,before,meta)
  m.run(["systemctl","start",m.UNIT],90);m.wait()
  print("PREVIOUS ADMIN FILES RESTORED. Backup:",backup,flush=True);raise
 print("UNTOUCHED EMAIL TAB AND VISIBLE COPY/SENT ACTIONS INSTALLED. No message, permission, worker, template or database change. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  with tempfile.TemporaryDirectory(prefix="teyza-email-tabs-helper-",dir="/root") as folder:deploy(load_helper(folder),args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,TypeError,KeyError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
