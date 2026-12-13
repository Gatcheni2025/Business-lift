#!/usr/bin/env python3
"""Scoped Admin referral visibility. No claim approvals, payout or schema upgrades."""
import argparse, fcntl, hashlib, os, re, stat, subprocess, tempfile, time
from pathlib import Path
UNIT="teyza-staff.service"
ROOT=Path("/opt/teyza-staff-v72-email-411566186bb8da63")
URL="https://admin.teyza.co.za"
SIG="teyza.admin_referral_overview_v1(bytea)"
PINS={"gateway.cjs":"d668d63717f67e72c60cb1353d3c76ed1b9623f6952dd73adfd8c06611255d40","index.html":"8e92c79caffafb64ef1f78a416f612c3ca07ef27da6b222a924b4f5e57c188b4","auth.cjs":"6c60080da9513015aa0efe28af929781d2d505d9c489ddb1acf9889e3633b08c"}
ANCHOR=b"if(input.acquisitionOverview===true){"
DISPATCH=b"if(input.referralOverview===true){only(input,['referralOverview']);requireAdmin(id);result=(await db.query('SELECT teyza.admin_referral_overview_v1($1) AS r',[require('node:crypto').createHash('sha256').update(token).digest()])).rows[0]?.r;if(!result)throw err(503,'Referral overview unavailable.');}else "
RESET=b"teyzaResetAcquisitionOverview();"
LOAD=b"void teyzaLoadAcquisitionOverview();"
SQL="""
CREATE FUNCTION teyza.admin_referral_overview_v1(p_token bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,teyza,pg_temp AS $$
DECLARE u record; j jsonb; v jsonb;
BEGIN
 SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);
 IF NOT FOUND OR u.actor_role IS DISTINCT FROM 'admin' THEN
  RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501';
 END IF;
 SELECT jsonb_build_object(
 'accounts',(SELECT count(*) FROM teyza_referrals.accounts),
 'shares',(SELECT count(*) FROM teyza_referrals.challenge_shares),
 'joined',(SELECT count(*) FROM teyza_referrals.challenge_joins),
 'qualified',(SELECT count(*) FROM (SELECT uid FROM teyza_referrals.challenge_shares GROUP BY uid HAVING count(*)>=10) s),
 'pending',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='pending_review'),
 'approved',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='approved'),
 'fulfilled',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='fulfilled'),
 'rejected',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='rejected'),
 'queue',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM
   (SELECT id::text AS claim_id,merchant,purchase_date,state,reward_choice
    FROM teyza_referrals.challenge_claims WHERE state IN ('pending_review','approved')
    ORDER BY created_at,id LIMIT 200) q),
 'progress',(SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) FROM
   (SELECT md5(a.uid) AS account_ref,
    (SELECT count(*) FROM teyza_referrals.challenge_shares s WHERE s.uid=a.uid) AS shares,
    (SELECT count(*) FROM teyza_referrals.challenge_joins s WHERE s.inviter_uid=a.uid) AS joined,
    coalesce(c.state,'no claim') AS state
    FROM teyza_referrals.accounts a LEFT JOIN teyza_referrals.challenge_claims c ON c.owner_uid=a.uid
    ORDER BY a.uid LIMIT 200) p)
 ) INTO j;
 IF to_regclass('teyza_referrals.continuing_claims') IS NOT NULL
 AND to_regclass('teyza_referrals.continuing_credits') IS NOT NULL THEN
  EXECUTE 'SELECT jsonb_build_object(''credits'',(SELECT count(*) FROM teyza_referrals.continuing_credits),''requests'',(SELECT count(*) FROM teyza_referrals.continuing_claims WHERE state IN (''pending_review'',''approved'')))' INTO v;
  j:=j||jsonb_build_object('continuing',v);
 ELSE j:=j||jsonb_build_object('continuing',NULL); END IF;
 RETURN j;
END $$;
REVOKE ALL ON FUNCTION teyza.admin_referral_overview_v1(bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION teyza.admin_referral_overview_v1(bytea) TO teyza_staff_app;
"""
UI=r"""
function teyzaResetReferralOverview(){
 document.getElementById('teyza-referral-overview')?.remove();
}
async function teyzaLoadReferralOverview(){
 if(!token||identity?.role!=='admin'||identity.scope!=='full')return;
 const grid=$('dash-sent')?.closest('.communication-metrics');if(!grid)return;
 teyzaResetReferralOverview();
 const g=generation,p=document.createElement('section');p.id='teyza-referral-overview';p.className='card teyza-acquisition-overview';
 const add=(tag,value,host=p)=>{const e=document.createElement(tag);e.textContent=value;host.append(e);return e;};
 add('h3','Referrals / Sharing & Rewards');
 add('p','Self-confirmed sends are not verified deliveries. Attributed registrations are separate. No automatic reward payouts.');
 const status=add('p','Loading referral records...');status.setAttribute('role','status');
 grid.after(p);
 const live=()=>g===generation&&!!token&&identity?.role==='admin'&&identity.scope==='full'&&document.getElementById(p.id)===p;
 try{
  const r=await api('crm/list',{referralOverview:true});if(!live())return;
  const labels={accounts:'Referral accounts',shares:'Confirmed shares',joined:'Verified attributed accounts',qualified:'Ten-share accounts',pending:'Pending purchase claims',approved:'Approved claims',fulfilled:'Fulfilled claims',rejected:'Rejected claims'};
  if(!Object.keys(labels).every(k=>Number.isSafeInteger(r?.[k])&&r[k]>=0)||!Array.isArray(r.progress)||!Array.isArray(r.queue))throw Error();
  const cards=document.createElement('div');cards.className='teyza-acquisition-metrics';p.append(cards);
  for(const [k,label] of Object.entries(labels)){const c=document.createElement('div');c.className='teyza-acquisition-metric';cards.append(c);add('span',label,c);add('strong',r[k].toLocaleString('en-ZA'),c);}
  add('p',r.continuing?'Continuing reward credits: '+r.continuing.credits+'; open requests: '+r.continuing.requests:'Continuing R1 reward schema not installed.');
  function table(title,heads,rows){add('h4',title);if(!rows.length){add('p','No records.');return;}const box=document.createElement('div');box.style.overflowX='auto';p.append(box);const t=document.createElement('table');box.append(t);const head=t.createTHead().insertRow();for(const x of heads)add('th',x,head);const body=t.createTBody();for(const row of rows){const tr=body.insertRow();for(const x of row)add('td',String(x??'-'),tr);}}
  table('Account progress (first 200)',['Account reference','Shares','Joined','Claim state'],r.progress.map(x=>[x.account_ref,x.shares,x.joined,x.state]));
  table('Purchase review queue (first 200)',['Claim ID','Business','Purchase date','Status','Reward choice'],r.queue.map(x=>[x.claim_id,x.merchant,x.purchase_date,x.state,x.reward_choice]));
  status.textContent='Live records. Evidence, approval and fulfilment remain with the authorized private reviewer.';
 }catch(e){if(live())status.textContent='Referrals unavailable. Refresh Dashboard to retry.';}
}
""".encode()
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def run(args,data=None):
 return subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=True,timeout=60).stdout
def text(args):return run(args).decode().strip()
def read(path):
 m=path.lstat();need(stat.S_ISREG(m.st_mode) and m.st_uid==0 and not m.st_mode&0o022,"Untrusted asset "+path.name)
 return path.read_bytes()
def fetch(route):return run(["curl","--disable","--proto","=https","-fsS","--max-time","20",URL+route])
def sql(q):return run(["runuser","-u","postgres","--","psql","-X","-qAt","-v","ON_ERROR_STOP=1","-d","teyza_staff"],q.encode()).decode().strip()
def swap(raw,a,b):
 need(raw.count(a)==1,"Unexpected source anchor");return raw.replace(a,b,1)
def protected():
 code=text(["curl","--disable","--proto","=https","-sS","--max-time","15","-o","/dev/null","-w","%{http_code}","-H","Content-Type: application/json","--data",'{"referralOverview":true}',URL+"/admin/crm/list"])
 need(code in ("401","403"),"Anonymous CRM request not denied")
def atomic(path,data,m):
 fd,name=tempfile.mkstemp(dir=path.parent)
 try:
  with os.fdopen(fd,"wb") as f:
   f.write(data);f.flush();os.fchown(f.fileno(),m.st_uid,m.st_gid);os.fchmod(f.fileno(),stat.S_IMODE(m.st_mode));os.fsync(f.fileno())
  os.replace(name,path)
 finally:
  if os.path.exists(name):os.unlink(name)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);args=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Root required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
  need(text(["systemctl","show",UNIT,"-p","WorkingDirectory","--value"])==str(ROOT),"Unexpected Admin root")
  need(ROOT.resolve()==ROOT and text(["systemctl","is-active",UNIT])=="active","Admin inactive or root differs")
  source={k:read(ROOT/k) for k in PINS}
  for k,v in source.items():need(hashlib.sha256(v).hexdigest()==PINS[k],"Production fingerprint differs: "+k)
  gw,html=source["gateway.cjs"],source["index.html"];need(fetch("/admin/")==html,"Served HTML differs")
  need(b"const id=await auth.session(token);" in gw and b"if(!same(await auth.session(token),id))" in gw,"Session guards missing")
  # Admin gateway exposes named URLs that do not match disk basenames.
  bundles={
   "/admin/staff-v72-advertising-studio-v5.js":"app-advertising-studio-v5.js",
   "/admin/staff-v72-advertising-studio-v5-idle10.js":"app-advertising-studio-v5-idle10.js",
  }
  scripts=re.findall(rb'<script\b[^>]*\bsrc\s*=\s*["\x27]([^"\x27]+)["\x27]',html,re.I)
  active=[(src.decode().split("?",1)[0],bundles[src.decode().split("?",1)[0]])
          for src in scripts if src.decode().split("?",1)[0] in bundles]
  need(len(active)==1,"Expected exactly one supported Admin bundle URL")
  route,name=active[0];js=ROOT/name
  need(js.is_file(),"Mapped Admin bundle is missing: "+name)
  raw=read(js)
  need(raw.count(RESET)==1 and raw.count(LOAD)==1,"Acquisition dashboard hooks differ in "+name)
  need(fetch(route)==raw,"Served bundle differs: "+route)
  print("Active Admin bundle:",route,"->",name,flush=True)
  need(b"teyza-referral-overview" not in raw and b"referralOverview" not in gw,"Existing or mixed update")
  ng=swap(gw,ANCHOR,DISPATCH+ANCHOR)
  nj=swap(swap(raw,RESET,RESET+b"teyzaResetReferralOverview();"),LOAD,LOAD+b"void teyzaLoadReferralOverview();")+b"\n"+UI+b"\n"
  pid=text(["systemctl","show",UNIT,"-p","MainPID","--value"]);need(pid.isdigit() and int(pid)>1,"Staff PID missing")
  for data in (ng,nj):run(["/proc/"+pid+"/exe","--check","-"],data)
  need(sql("SELECT (to_regprocedure('"+SIG+"') IS NULL)::int;")=="1","Existing SQL function; inspect first")
  acl="SELECT (has_function_privilege('teyza_staff_app','"+SIG+"','EXECUTE') AND NOT EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=to_regprocedure('"+SIG+"') AND a.grantee=0 AND a.privilege_type='EXECUTE'))::int;"
  # Exercise the query body as owner inside a rolled-back transaction, without bypassing deployed auth.
  start=SQL.index(" SELECT jsonb_build_object(");end=SQL.index(" RETURN j;")
  probe=SQL[start:end].replace(") INTO j;",") INTO j;")
  smoke="DO $$ DECLARE j jsonb; v jsonb; BEGIN "+probe+" IF j IS NULL THEN RAISE EXCEPTION 'Missing aggregate'; END IF; END $$;"
  need(sql("BEGIN;\n"+SQL+"\n"+smoke+"\n"+acl+"\nROLLBACK;")=="1","SQL or privilege check failed")
  protected();print("PASS: existing Admin source, referral queries, session guard and JS syntax",flush=True)
  if args.operation=="preflight":print("PREFLIGHT COMPLETE; no production changes.");return
  backup=Path(tempfile.mkdtemp(prefix="teyza-admin-referrals-backup-",dir="/root"));plan=[(ROOT/"gateway.cjs",gw,ng),(js,raw,nj)]
  plan=[(path,before,after,path.stat()) for path,before,after in plan]
  for path,before,after,m in plan:(backup/path.name).write_bytes(before)
  print("Backup:",backup,flush=True)
  changed=[];committed=False
  try:
   sql("BEGIN;\n"+SQL+"\nCOMMIT;");committed=True
   for path,before,after,m in plan:
    need(read(path)==before,"Concurrent edit");atomic(path,after,m);changed.append((path,before,after,m))
   run(["systemctl","restart",UNIT])
   for attempt in range(15):
    try:
     need(fetch("/admin/")==html and fetch(route)==nj,"Updated dashboard not served");protected();break
    except (RuntimeError,subprocess.SubprocessError):
     if attempt==14:raise
     time.sleep(2)
   need(read(ROOT/"auth.cjs")==source["auth.cjs"] and sql(acl)=="1","Auth or ACL differs")
  except BaseException:
   for path,before,after,m in reversed(changed):
    need(read(path)==after,"Concurrent edit; inspect backup");atomic(path,before,m)
   if committed:sql("DROP FUNCTION "+SIG+";")
   if changed:run(["systemctl","restart",UNIT])
   print("Rollback attempted. Backup:",backup,flush=True);raise
  print("ADMIN_REFERRALS_INSTALLED. Sign in as full Admin and open Dashboard. No payouts or review decisions made.")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True);raise SystemExit(1)
