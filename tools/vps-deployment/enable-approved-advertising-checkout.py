#!/usr/bin/env python3
"""Open fixed-duration ads to approved active listings. No charges, no selling changes."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

BASE="0bd0d9003e15d1553273cc9bb8c0d16729840aec"
RELEASE="c57adb4bb91f8e455d3a0e6cf012f7da2596e634"
SQL_DIR="services/teyza-vps-registration/commerce/"
OLD_SQL="013_premium_ad_builder.sql"
OLD_PIN="0744cff7f947d10ed7c376763ffde661214cf6ab"
NEW_SQL="020_approved_advertising_checkout.sql"
NEW_PIN="a854875726622798f3b05037018d90a8222d7093"
MANAGER=Path("/opt/teyza-growth-admin")
OLD_MANAGER=MANAGER/"install-address-only-advertising.py"
OLD_MANAGER_PIN="0253a07467b7f0ac1b35f48bb632f752f80b1fe2"
NEW_MANAGER=MANAGER/"enable-approved-advertising-checkout.py"
PAYMENT_ENTRY=Path("/opt/teyza-commerce-live/payment-live-entry.cjs")
PAYMENT_PIN="69f538bed57c74ceb61a500423169ca64345e3ae"
CLAIM="commerce_growth_claim(text,text,text,text,text,integer,uuid,text)"
ELIGIBLE="commerce_approved_advertising(text)"
AD_SQL="""SELECT coalesce(jsonb_agg(a.registration_id ORDER BY a.registration_id),'[]'::jsonb)::text
 FROM teyza_registration.applications a
 WHERE a.status='approved' AND teyza_registration.commerce_approved_advertising(a.registration_id)"""
OLD_AD_SELECT="(SELECT jsonb_agg(DISTINCT registration_id ORDER BY registration_id) FROM eligible WHERE service='advertise')"
NEW_AD_SELECT="(SELECT jsonb_agg(a.registration_id ORDER BY a.registration_id) FROM teyza_registration.applications a WHERE a.status='approved' AND teyza_registration.commerce_approved_advertising(a.registration_id))"
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def blob(raw):
 return hashlib.sha1(b"blob "+str(len(raw)).encode()+b"\0"+raw).hexdigest()
def trusted(path,mode):
 need(path.is_file() and not path.is_symlink() and path.resolve()==path,"Untrusted file "+path.name)
 for p in (path,*path.parents):
  s=p.stat();need(s.st_uid==0 and not s.st_mode&0o022,"Untrusted file ownership or permissions")
 need(path.stat().st_mode&0o777==mode,"Unexpected file mode "+path.name)
 return path.read_bytes()
def load():
 need(blob(trusted(OLD_MANAGER,0o600))==OLD_MANAGER_PIN,"Existing approved-address manager differs")
 spec=importlib.util.spec_from_file_location("address",OLD_MANAGER)
 address=importlib.util.module_from_spec(spec);spec.loader.exec_module(address)
 commercial,g=address.load()
 return address,commercial,g
def fetch(commit,name,pin):
 raw=subprocess.check_output(["curl","--disable","--noproxy","*","--proto","=https","--tlsv1.2","-fsS","--max-time","45","--max-filesize","500000","https://raw.githubusercontent.com/Gatcheni2025/Business-lift/"+commit+"/"+SQL_DIR+name],timeout=50)
 need(blob(raw)==pin,"Pinned SQL differs: "+name)
 return raw
def body(raw,name):
 found=re.findall(rb"CREATE(?: OR REPLACE)? FUNCTION teyza_registration\."+name.encode()+rb"\(.*?AS \$fn\$(.*?)\$fn\$;",raw,re.S)
 need(len(found)==1,"Unexpected SQL function source: "+name)
 return hashlib.sha256(found[0]).hexdigest()
def installed(m,sig):
 return m.psql("SELECT coalesce((SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') FROM pg_proc WHERE oid=to_regprocedure('teyza_registration."+sig+"')),'absent')")
def security(m):
 # The claim keeps its original security definer and restricted execution.
 need(m.psql("""SELECT (p.prosecdef AND p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres')
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
 AND has_function_privilege('teyza_commerce_payment',p.oid,'EXECUTE'))::text
 FROM pg_proc p WHERE p.oid='teyza_registration."""+CLAIM+"""'::regprocedure""")=="true","Existing payment claim security differs")
def schema_state(m,old,new):
 security(m)
 claim=installed(m,CLAIM);helper=installed(m,ELIGIBLE)
 if claim==body(old,"commerce_growth_claim") and helper=="absent":return False
 need(claim==body(new,"commerce_growth_claim") and helper==body(new,"commerce_approved_advertising"),"Unexpected installed checkout function or partial migration")
 need(m.psql("SELECT (p.proowner=(SELECT oid FROM pg_roles WHERE rolname='postgres') AND NOT p.prosecdef AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner))::text FROM pg_proc p WHERE p.oid='teyza_registration."+ELIGIBLE+"'::regprocedure")=="true","Unexpected eligibility helper grants")
 return True
def policy_sql(address,sql):
 sql=address.address_policy(sql)
 need(sql.count(OLD_AD_SELECT)==1,"Existing historical admission projection differs")
 return sql.replace(OLD_AD_SELECT,NEW_AD_SELECT,1)
def merged(before,ads):
 return {"schema":1,"sell":before["sell"],"advertise":ads}
def sync_ads(g,allow_empty=False):
 m=g.m;live=g.live
 before=live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))
 if not before["sell"] and not before["advertise"] and not allow_empty:
  print("GLOBAL NEW PURCHASE PAUSE RETAINED",flush=True);return before
 after=live.policy(merged(before,json.loads(m.psql(AD_SQL))))
 need(live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))==before,"Concurrent purchase admission change")
 if after!=before:m.atomic_public(live.ADMISSION,(json.dumps(after,sort_keys=True)+"\n").encode(),0o644)
 print("APPROVED ADVERTISING ADMISSION:",len(after["advertise"]),"; SELLING ADMISSION:",len(after["sell"]),flush=True)
 return after
def refresh(address,commercial,g):
 m=g.m;live=g.live
 before=live.policy(json.loads(live.trusted(live.ADMISSION,mode=0o644)))
 if not before["sell"] and not before["advertise"]:
  print("GLOBAL NEW PURCHASE PAUSE RETAINED",flush=True);return
 # Preserve the existing automatic selling workflow and its historical checks.
 # The ad projection no longer depends on that inventory.
 live.POLICY_SQL=policy_sql(address,live.POLICY_SQL)
 if m.psql("SELECT teyza_registration.combined_history_ready()::text")=="true":
  commercial.refresh(g)
 else:print("HISTORICAL FINANCE INVENTORY STALE; SELLING ADMISSION UNCHANGED",flush=True)
 sync_ads(g,allow_empty=True)
def unit_plan(address,commercial,g):
 m=g.m;unit=Path("/etc/systemd/system")/g.SERVICE;timer=Path("/etc/systemd/system")/g.TIMER
 base=g.timer_files()
 old=("ExecStart=/usr/bin/python3 -I "+str(MANAGER/"install-growth-admin.py")+" refresh\n").encode()
 current=("ExecStart=/usr/bin/python3 -I "+str(OLD_MANAGER)+" refresh\n").encode()
 replacement=("ExecStart=/usr/bin/python3 -I "+str(NEW_MANAGER)+" refresh\n").encode()
 need(base[unit].count(old)==1,"Unexpected timer template")
 prior=base[unit].replace(old,current,1);target=base[unit].replace(old,replacement,1)
 raw=trusted(unit,0o644)
 need(raw in (prior,target) and trusted(timer,0o644)==base[timer],"Unexpected current advertising timer")
 need(m.output(["systemctl","show",g.SERVICE,"-p","DropInPaths","--value"])=="","Unexpected timer overrides")
 need(m.output(["systemctl","is-active",g.TIMER])=="active","Existing advertising timer inactive")
 return unit,raw,target
def apply_sql(m,sql):
 m.command(m.PSQL+["-w","-v","ON_ERROR_STOP=1","-f","-"],data=sql,timeout=45)
def deploy(address,commercial,g,apply):
 m=g.m;live=g.live
 pid=g.duration.verified_live();before=address.health(g)
 need(before["sell"] or before["advertise"],"Global purchase pause active; do not automatically reopen")
 need(blob(trusted(PAYMENT_ENTRY,0o644))==PAYMENT_PIN,"Unexpected live payment receiver")
 need(str(PAYMENT_ENTRY) in m.output(["systemctl","show",live.UNIT,"-p","ExecStart","--value"]),"Unexpected payment service")
 old=fetch(BASE,OLD_SQL,OLD_PIN);new=fetch(RELEASE,NEW_SQL,NEW_PIN)
 installed_state=schema_state(m,old,new)
 unit,unit_before,unit_after=unit_plan(address,commercial,g)
 policy_sql(address,live.POLICY_SQL)
 if not installed_state:
  need(new.count(b"COMMIT;")==1,"Unexpected migration")
  apply_sql(m,new.replace(b"COMMIT;",b"ROLLBACK;",1))
  need(not schema_state(m,old,new),"Preflight unexpectedly changed schema")
 print("APPROVED ACTIVE LISTINGS:",m.psql("SELECT count(*) FROM teyza_registration.applications a WHERE a.status='approved' AND teyza_registration.commerce_listing_active(a.registration_id)"),flush=True)
 print("EXISTING ADVERTISING ADMISSION:",len(before["advertise"]),"; SELLING ADMISSION:",len(before["sell"]),flush=True)
 print("PASS: exact existing checkout claim, restricted roles, existing timer and live payment receiver.",flush=True)
 if not apply:
  print("PREFLIGHT COMPLETE; no persistent changes or payments.",flush=True);return
 backup=Path(tempfile.mkdtemp(prefix="teyza-approved-advertising-backup-",dir="/root"))
 (backup/"admission-service").write_bytes(unit_before)
 (backup/"previous-admission.json").write_bytes(trusted(live.ADMISSION,0o644))
 (backup/"previous-claim.sql").write_bytes(old)
 print("PRIVATE RECOVERY BACKUP:",backup,flush=True)
 self_bytes=trusted(Path(__file__).resolve(),0o600)
 if not os.path.lexists(NEW_MANAGER):m.write_private(NEW_MANAGER,self_bytes,0o600)
 else:need(trusted(NEW_MANAGER,0o600)==self_bytes,"Existing automatic-advertising manager differs")
 changed=False
 try:
  need(g.duration.verified_live()==pid and address.health(g)==before,"Concurrent payment or admission change")
  if unit_before!=unit_after:
   need(trusted(unit,0o644)==unit_before,"Concurrent eligibility timer change")
   m.atomic_public(unit,unit_after,0o644);changed=True
   m.command(["systemd-analyze","verify",unit],timeout=60);m.command(["systemctl","daemon-reload"])
  need(str(NEW_MANAGER) in m.output(["systemctl","show",g.SERVICE,"-p","ExecStart","--value"]),"New admission timer not loaded")
  need(m.output(["systemctl","is-active",g.TIMER])=="active","Admission timer inactive")
  if not installed_state:apply_sql(m,new)
  need(schema_state(m,old,new),"Advertising eligibility schema not installed")
 except BaseException:
  if changed:
   need(trusted(unit,0o644)==unit_after,"Concurrent unit change; inspect backup")
   m.atomic_public(unit,unit_before,0o644);m.command(["systemctl","daemon-reload"])
  print("TIMER RESTORED; additive advertising migration retained if committed. Backup:",backup,flush=True);raise
 # Do not roll back admission after customers could start a purchase.
 need(address.health(g)==before,"Concurrent admission change; inspect existing state")
 after=sync_ads(g)
 need(after["sell"]==before["sell"],"Selling admission unexpectedly changed")
 need(address.health(g)==after and g.duration.verified_live()==pid,"Payment health verification failed; inspect admission")
 print("AUTOMATIC APPROVED BUSINESS ADVERTISING ENABLED; refreshed by existing one-minute timer.",flush=True)
 print("R29 PER 7 DAYS; VERIFIED OWNER, ACTIVE LISTING, ADDRESS CONFIRMATION, DRAFT, PAYMENT CONSENT AND DUPLICATE PROTECTION RETAINED.",flush=True)
 print("NO PAYMENTS INITIATED, NO SELLING CLEARANCES OR HISTORICAL SUBSCRIPTIONS MODIFIED BY INSTALLER.",flush=True)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install","refresh"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Authorized root operator required")
 address,commercial,g=load()
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  if args.operation=="refresh":refresh(address,commercial,g)
  else:deploy(address,commercial,g,args.operation=="install")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,KeyError,TypeError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if type(e) is RuntimeError else type(e).__name__,flush=True);raise SystemExit(1)
