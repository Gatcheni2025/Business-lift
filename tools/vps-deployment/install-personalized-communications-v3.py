#!/usr/bin/env python3
"""Deploy the personalized email and WhatsApp copy only; preserve existing consent and tracking."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile

RELEASE="b0fb3d3627aec03d5d7dfa35788b1236572b0280"
HELPER_COMMIT="046ef29d7a2a3f8ff10a796ade4a822bbb312b13"
HELPER_PIN="bf692d4e8728a593434809334da634883a11f14a"
ASSETS={
 "business-introduction-email.js":(
  ("45601f7ae02aed40cb212951293c1301e26bff43","business-introduction-email.js","d805c50caaf543b90b8ea23c2a823076f166d6c6"),
  ("6d693951655bb1a4465e129d15b4535b1d0a340a","business-introduction-email.js","8cf386fdb135a1f5bd44aa00fa70b744b1d6b99f"),
 ),
 "first-introduction-email.js":(
  ("1999913e6bd7e71281afab856a7e16163dd4a4e0","first-introduction-email.js","aa5a1d816e9f932fb14875a43dfcb6453748bf2f"),
 ),
}
TARGETS={
 "business-introduction-email.js":("business-introduction-personalized-v3.js","55544de1773fd30bc157525a26bf7e2035438dc0"),
 "first-introduction-email.js":("first-introduction-consent-v3.js","60487103bc7a4e64b63218b42f130d6c8c207d2e"),
}
WA_VARIANTS=(
 ("45601f7ae02aed40cb212951293c1301e26bff43","whatsapp-manual-ui.js","c386058d9a497eb199ca7107c2aa36b20bacb680"),
 ("6d693951655bb1a4465e129d15b4535b1d0a340a","whatsapp-manual-ui.js","9799ed8b9759e280cd38f5beed4a7e501da56fb0"),
)
WA_TARGET=("9d6e3a8460ee77e4fed0d8d1a17257d034bea472","whatsapp-personalized-v3-ui.js","a0ecb1b78cfb5b935617c3aa9c4589b4286bc677")
WA_ANCHOR=b"const refreshTeyzaWhatsAppSent="
CONTROLS=(
 ("1999913e6bd7e71281afab856a7e16163dd4a4e0","business-mail-zoho-self-test-ui.js","33fef856cdaae3cfeecf51816fcf58acf4f35c61","b947f645ce181e0490716bdb404387c29ae1cbcd"),
 ("268d12abc339af58c382ffa83d7e25d762e7e2f9","business-mail-zoho-ui.js","eb5bdc60ee98ccb019fc4db5aad5467433773fda","a7192fdd737cfdb97b8ea7e5d26ce437adf192e2"),
)
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def candidate(raw,prior,target):
 count=sum(raw.count(p) for p in prior)
 if raw.count(target)==1 and count==0:return raw
 need(raw.count(target)==0 and count==1,"Unknown or mixed browser email template")
 old=next(p for p in prior if raw.count(p)==1)
 return raw.replace(old,target,1)
def whatsapp_candidate(raw,prior,target):
 need(target.count(WA_ANCHOR)==1,"Unknown WhatsApp tracking source")
 for v in prior:
  need(v.count(WA_ANCHOR)==1 and v.split(WA_ANCHOR,1)[1]==target.split(WA_ANCHOR,1)[1],"WhatsApp consent or tracking controls changed")
 return candidate(raw,prior,target)
def load_helper(folder):
 raw=subprocess.check_output(["curl","--disable","--proto","=https","-fsS","--max-time","45","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+HELPER_COMMIT+"/tools/vps-deployment/install-brevo-requested-mail.py"],timeout=50)
 need(blob(raw)==HELPER_PIN,"Pinned deployment helper differs")
 path=Path(folder)/"helper.py";path.write_bytes(raw)
 spec=importlib.util.spec_from_file_location("brevo",path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def deploy(m,apply):
 need(m.show("WorkingDirectory")==str(m.ROOT),"Unexpected Admin installation")
 pid=m.wait();node=Path("/proc",pid,"exe").resolve(strict=True);m.trusted(node)
 need(m.run([node,"--version"]).startswith(b"v22."),"Unexpected Node runtime")
 m.active(m.MAIL_UNIT)
 root=m.ROOT
 protected={root/k:m.trusted(root/k) for k in ("index.html","gateway.cjs","auth.cjs","directory.cjs","voucher-save-send-route.cjs")}
 html=protected[root/"index.html"];route=protected[root/"voucher-save-send-route.cjs"]
 need(b"require('./voucher-save-send-route.cjs').run" in protected[root/"gateway.cjs"],"Unexpected Admin route")
 eligible=[(rev,name,pin) for rev,name,pin,rpin in CONTROLS if blob(route)==rpin]
 need(len(eligible)==1,"Unexpected installed Zoho correspondence route")
 controls=m.hooked(m.fetch(*eligible[0]))
 need(m.probe("/admin/",200)==html,"Unexpected Admin page")
 prior={name:[m.fetch(*v) for v in variants] for name,variants in ASSETS.items()}
 target={name:m.fetch(RELEASE,*v) for name,v in TARGETS.items()}
 wa_prior=[m.fetch(*v) for v in WA_VARIANTS];wa_target=m.fetch(*WA_TARGET)
 plan={}
 for name,raw in target.items():
  p=root/name;before=m.trusted(p)
  need(before==raw or before in prior[name],"Unknown deployed email template: "+name)
  plan[p]=(before,raw,p.stat(),None)
 active=0
 for name,url in (("app-advertising-studio-v5.js","/admin/staff-v72-advertising-studio-v5.js"),("app-advertising-studio-v5-idle10.js","/admin/staff-v72-advertising-studio-v5-idle10.js")):
  p=root/name
  if not os.path.lexists(p):
   need(name!="app-advertising-studio-v5.js","Missing expected Admin bundle");continue
  before=m.trusted(p);served=None
  if b'src="'+url.encode()+b'"' in html:
   active+=1;need(m.probe(url,200)==before,"Unexpected served bundle");served=url
  need(before.count(controls)==1,"Current Zoho composer controls differ")
  revised=before
  for template,raw in target.items():revised=candidate(revised,prior[template],raw)
  revised=whatsapp_candidate(revised,wa_prior,wa_target)
  need(revised.count(controls)==1,"Composer control change detected")
  plan[p]=(before,revised,p.stat(),served)
 need(active==1,"Unknown active Admin bundle")
 with tempfile.TemporaryDirectory(prefix="teyza-email-copy-check-",dir="/root") as folder:
  for i,(_,after,_,_) in enumerate(plan.values()):
   p=Path(folder)/(str(i)+".cjs");p.write_bytes(after);m.run([node,"--check",p])
 need(all(m.trusted(p)==raw for p,raw in protected.items()),"Concurrent protected source change")
 print("PASS: personalized email and WhatsApp wording; neutral consent draft, existing send eligibility and tracking preserved.",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no persistent changes or emails.",flush=True);return
 if all(before==after for before,after,_,_ in plan.values()):
  print("EMAIL AND WHATSAPP TEMPLATES ALREADY UPDATED.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-email-copy-backup-",dir="/root"))
 for i,(p,(before,_,_,_)) in enumerate(plan.items()):(backup/str(i)).write_bytes(before)
 (backup/"paths.json").write_text(json.dumps([str(p) for p in plan]))
 print("PRIVATE RECOVERY BACKUP:",backup,flush=True)
 changed=[];stopped=False
 try:
  m.run(["systemctl","stop",m.UNIT],90);stopped=True
  for p,(before,after,meta,_) in plan.items():
   if before==after:continue
   need(m.trusted(p)==before,"Concurrent template change");m.atomic(p,after,meta);changed.append(p)
  m.run(["systemctl","start",m.UNIT],90);stopped=False;m.wait()
  for p,(_,after,_,url) in plan.items():
   need(m.trusted(p)==after,"Installed email source differs")
   if url:need(m.probe(url,200)==after,"Updated browser bundle not served")
  need(m.probe("/admin/",200)==html,"Unexpected Admin page")
  m.probe("/admin/communications/queue",401,post=True)
  need(all(m.trusted(p)==raw for p,raw in protected.items()),"Protected source changed")
  m.active(m.MAIL_UNIT)
 except BaseException:
  if not stopped:m.run(["systemctl","stop",m.UNIT],90)
  for p in reversed(changed):
   before,after,meta,_=plan[p];need(m.trusted(p)==after,"Concurrent file change; inspect backup");m.atomic(p,before,meta)
  m.run(["systemctl","start",m.UNIT],90);m.wait()
  print("PREVIOUS COMMUNICATION TEMPLATES RESTORED. Backup:",backup,flush=True);raise
 print("PERSONALIZED EMAIL AND WHATSAPP TEMPLATES INSTALLED. No messages sent, no permission changes, no changes to mail workers or database. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  with tempfile.TemporaryDirectory(prefix="teyza-email-copy-helper-",dir="/root") as folder:deploy(load_helper(folder),args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,TypeError,KeyError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
