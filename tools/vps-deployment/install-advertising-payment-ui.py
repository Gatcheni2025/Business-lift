#!/usr/bin/env python3
"""Website-only R29 advertising checkout visibility and sample ad. No charge, admission or database changes."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

BASE="ae4c66bc790c240d02dac4b4fe5820f547913dcc"
RELEASE="ce7faaaf45cef3d81b4a3aae15ca461d665a4af1"
WEB="web/app-first/public/"
GROWTH=Path("/opt/teyza-business-growth-site")
ORIGIN="https://teyza.co.za"
ADMISSION=Path("/opt/teyza-commerce-live/admission.json")
NODE=Path("/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node")
VERSIONS={
 "v2":{
  "growth-js":("js/business-growth.mjs","af581c51886a3db22e48cf767b03e1bbe4d85012","js/business-growth-advertising-payment.mjs","20ef9c921bf95260dd58f2b1496d95773c777085"),
  "growth-page":("business-growth.html","c542f5fae181defc9969851dde36210ec1d4250f","business-growth-advertising-payment.html","b3fa2a0f855b9578f55abc04211c040dc7879837")},
 "v3":{
  "growth-js":("js/business-growth-v3.mjs","cce212b9e63e3233f5ab2ddc09735a01a71b9960","js/business-growth-v3-advertising-payment.mjs","b32960c1b26731d869b8800eaa35abc58b66e668"),
  "growth-page":("business-growth-v3.html","1d22cb71d39828479b49460e29cd9bf734a6a7ed","business-growth-v3-advertising-payment.html","67177f03e516c623ff09a91462847fa3a58f56e4")}
}
ROUTES={"growth-page":"/business-growth.html","growth-js":"/js/business-growth.mjs"}
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def trusted(path):
 need(path.is_file() and not path.is_symlink() and path.resolve()==path,"Unexpected production file: "+path.name)
 for p in (path,*path.parents):
  s=p.stat();need(s.st_uid==0 and not s.st_mode&0o022,"Untrusted production file permissions")
 return path.read_bytes()
def run(args,timeout=60):
 return subprocess.check_output([str(a) for a in args],timeout=timeout)
def fetch(commit,path,pin):
 raw=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+WEB+path],50)
 need(blob(raw)==pin,"Pinned source differs: "+path)
 return raw
def select_version(before):
 matches=[name for name,items in VERSIONS.items() if all(blob(before[k])==v[1] for k,v in items.items()) or all(blob(before[k])==v[3] for k,v in items.items())]
 need(len(matches)==1,"Unrecognized or mixed website assets; no changes made")
 return matches[0]
def probe(route):
 need(route in (*ROUTES.values(),"/api/commerce/v1/payment/health"),"Unexpected public probe")
 for attempt in range(4):
  raw=run(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-sS","--max-time","25","--max-filesize","1000000","-H","Cache-Control: no-cache","-w","\n%{http_code}",ORIGIN+route],30)
  body,code=raw.rsplit(b"\n",1)
  if code!=b"429":
   need(code.isdigit(),"Invalid public response")
   print("PUBLIC GET",route,"HTTP",code.decode(),flush=True)
   return int(code),body
  if attempt<3:time.sleep(2**attempt)
 raise RuntimeError("Public probe rate limited")
def public_asset(key):
 code,body=probe(ROUTES[key]);need(code==200,"Public growth asset unavailable")
 return body
def report_health():
 # No provider credentials, account identities, references or payment POSTs.
 try:
  code,body=probe("/api/commerce/v1/payment/health")
  if code!=200:
   print("WARNING: payment health unavailable; checkout remains blocked until verified.",flush=True);return
  h=json.loads(body)
  need(h.get("schema")==1 and h.get("provider")=="paystack" and h.get("sellingMonthlyCents")==9900 and h.get("advertisingSevenDaysCents")==2900,"Unexpected payment health price or provider")
  print("PAYSTACK HEALTH:",json.dumps({k:h.get(k) for k in ("ok","checkoutReady","advertisingCheckoutReady","sellingCheckoutReady","advertisingSevenDaysCents","sellingMonthlyCents")},sort_keys=True),flush=True)
  if h.get("checkoutReady") is not True or h.get("advertisingCheckoutReady") is not True:
   print("WARNING: advertising admission or service is not ready. UI update does not open restricted purchases.",flush=True)
  a=json.loads(trusted(ADMISSION))
  need(a.get("schema")==1 and isinstance(a.get("sell"),list) and isinstance(a.get("advertise"),list),"Unexpected admission format")
  print("EXISTING ADMISSION COUNTS:",json.dumps({"advertisingEligible":len(a["advertise"]),"sellingEligible":len(a["sell"])},sort_keys=True),flush=True)
 except (subprocess.SubprocessError,OSError,ValueError):
  print("WARNING: unable to confirm current live payment availability. No admission policy changed.",flush=True)
def atomic(path,raw,meta):
 fd,tmp=tempfile.mkstemp(prefix=".teyza-advertising-",dir=path.parent)
 try:
  with os.fdopen(fd,"wb") as f:
   os.fchown(f.fileno(),meta.st_uid,meta.st_gid);os.fchmod(f.fileno(),meta.st_mode&0o777)
   f.write(raw);f.flush();os.fsync(f.fileno())
  os.replace(tmp,path)
 finally:
  if os.path.lexists(tmp):os.unlink(tmp)
def deploy(apply):
 before={k:trusted(GROWTH/k) for k in ROUTES}
 version=select_version(before)
 print("WEBSITE RELEASE:",version,flush=True)
 new={k:fetch(RELEASE,v[2],v[3]) for k,v in VERSIONS[version].items()}
 for k,v in VERSIONS[version].items():
  original=fetch(BASE,v[0],v[1])
  need(before[k] in (original,new[k]),"Unexpected website baseline")
  need(public_asset(k)==before[k],"Public asset differs from installed website")
 # Node is the pinned production runtime path; do not execute as an untrusted user.
 trusted(NODE);need(run([NODE,"--version"]).startswith(b"v22."),"Unexpected Node version")
 with tempfile.TemporaryDirectory(prefix="teyza-advertising-check-",dir="/root") as tmp:
  js=Path(tmp)/"growth.mjs";js.write_bytes(new["growth-js"]);run([NODE,"--check",js])
 report_health()
 print("PASS: exact existing website, sample ad and visible payment step; selling amount, owner checks and Paystack route retained.",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no persistent changes or payments.",flush=True);return
 if all(before[k]==new[k] for k in before):
  print("ADVERTISING WEBSITE UPDATE ALREADY INSTALLED.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-advertising-payment-backup-",dir="/root"))
 for k,raw in before.items():(backup/k).write_bytes(raw)
 print("PRIVATE RECOVERY BACKUP:",backup,flush=True)
 changed=[];meta={k:(GROWTH/k).stat() for k in before}
 try:
  for k in ("growth-js","growth-page"):
   p=GROWTH/k;need(trusted(p)==before[k],"Concurrent website update")
   if before[k]!=new[k]:atomic(p,new[k],meta[k]);changed.append(k)
  for k in before:need(trusted(GROWTH/k)==new[k] and public_asset(k)==new[k],"Updated public asset not served")
 except BaseException:
  for k in reversed(changed):
   p=GROWTH/k;need(trusted(p)==new[k],"Concurrent website update; inspect backup")
   atomic(p,before[k],meta[k])
  print("PREVIOUS WEBSITE RESTORED. Backup:",backup,flush=True);raise
 print("R29 ADVERTISING CHECKOUT UI AND SAMPLE AD INSTALLED. No payment initiated; no admission, provider, historical subscription, database or service changes. Backup:",backup,flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);deploy(args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
