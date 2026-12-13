#!/usr/bin/env python3
"""Add authenticated shopper display names to installed referral overview (schema 2)."""
import argparse, fcntl, hashlib, json, os, stat, subprocess, tempfile, time
from pathlib import Path
ADMIN=Path("/opt/teyza-staff-v72-email-411566186bb8da63")
REF=Path("/opt/teyza-referrals")
STAFF="teyza-staff.service"
REFUNIT="teyza-referrals.service"
URL="https://admin.teyza.co.za"
ROUTE="/admin/staff-v72-advertising-studio-v5.js"
SIG="teyza.admin_referral_overview_v1(bytea)"
SETTER="teyza_referrals.refresh_account_name(text,text,timestamptz,text)"
OLD_SQL="CREATE FUNCTION teyza.admin_referral_overview_v1(p_token bytea)\nRETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER\nSET search_path=pg_catalog,teyza,pg_temp AS $$\nDECLARE u record; j jsonb; v jsonb;\nBEGIN\n SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);\n IF NOT FOUND OR u.actor_role IS DISTINCT FROM 'admin' THEN\n  RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501';\n END IF;\n SELECT jsonb_build_object(\n 'accounts',(SELECT count(*) FROM teyza_referrals.accounts),\n 'shares',(SELECT count(*) FROM teyza_referrals.challenge_shares),\n 'joined',(SELECT count(*) FROM teyza_referrals.challenge_joins),\n 'qualified',(SELECT count(*) FROM (SELECT uid FROM teyza_referrals.challenge_shares GROUP BY uid HAVING count(*)>=10) s),\n 'pending',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='pending_review'),\n 'approved',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='approved'),\n 'fulfilled',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='fulfilled'),\n 'rejected',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='rejected'),\n 'queue',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM\n   (SELECT id::text AS claim_id,merchant,purchase_date,state,reward_choice\n    FROM teyza_referrals.challenge_claims WHERE state IN ('pending_review','approved')\n    ORDER BY created_at,id LIMIT 200) q),\n 'progress',(SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) FROM\n   (SELECT md5(a.uid) AS account_ref,\n    (SELECT count(*) FROM teyza_referrals.challenge_shares s WHERE s.uid=a.uid) AS shares,\n    (SELECT count(*) FROM teyza_referrals.challenge_joins s WHERE s.inviter_uid=a.uid) AS joined,\n    coalesce(c.state,'no claim') AS state\n    FROM teyza_referrals.accounts a LEFT JOIN teyza_referrals.challenge_claims c ON c.owner_uid=a.uid\n    ORDER BY a.uid LIMIT 200) p)\n ) INTO j;\n IF to_regclass('teyza_referrals.continuing_claims') IS NOT NULL\n AND to_regclass('teyza_referrals.continuing_credits') IS NOT NULL THEN\n  EXECUTE 'SELECT jsonb_build_object(''credits'',(SELECT count(*) FROM teyza_referrals.continuing_credits),''requests'',(SELECT count(*) FROM teyza_referrals.continuing_claims WHERE state IN (''pending_review'',''approved'')))' INTO v;\n  j:=j||jsonb_build_object('continuing',v);\n ELSE j:=j||jsonb_build_object('continuing',NULL); END IF;\n RETURN j;\nEND $$;\nREVOKE ALL ON FUNCTION teyza.admin_referral_overview_v1(bytea) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION teyza.admin_referral_overview_v1(bytea) TO teyza_staff_app;"
NEW_SQL="CREATE OR REPLACE FUNCTION teyza.admin_referral_overview_v1(p_token bytea)\nRETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER\nSET search_path=pg_catalog,teyza,pg_temp AS $$\nDECLARE u record; j jsonb; v jsonb;\nBEGIN\n SELECT * INTO u FROM teyza.voucher_campaign_actor(p_token);\n IF NOT FOUND OR u.actor_role IS DISTINCT FROM 'admin' THEN\n  RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501';\n END IF;\n SELECT jsonb_build_object(\n 'accounts',(SELECT count(*) FROM teyza_referrals.accounts),\n 'shares',(SELECT count(*) FROM teyza_referrals.challenge_shares),\n 'joined',(SELECT count(*) FROM teyza_referrals.challenge_joins),\n 'qualified',(SELECT count(*) FROM (SELECT uid FROM teyza_referrals.challenge_shares GROUP BY uid HAVING count(*)>=10) s),\n 'pending',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='pending_review'),\n 'approved',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='approved'),\n 'fulfilled',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='fulfilled'),\n 'rejected',(SELECT count(*) FROM teyza_referrals.challenge_claims WHERE state='rejected'),\n 'queue',(SELECT coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) FROM\n   (SELECT c.id::text AS claim_id,n.display_name,md5(c.owner_uid) AS account_ref,c.merchant,c.purchase_date,c.state,c.reward_choice\n    FROM teyza_referrals.challenge_claims c LEFT JOIN teyza_referrals.account_names n ON n.uid=c.owner_uid WHERE c.state IN ('pending_review','approved')\n    ORDER BY c.created_at,c.id LIMIT 200) q),\n 'progress',(SELECT coalesce(jsonb_agg(to_jsonb(p)),'[]'::jsonb) FROM\n   (SELECT md5(a.uid) AS account_ref,n.display_name,\n    (SELECT count(*) FROM teyza_referrals.challenge_shares s WHERE s.uid=a.uid) AS shares,\n    (SELECT count(*) FROM teyza_referrals.challenge_joins s WHERE s.inviter_uid=a.uid) AS joined,\n    coalesce(c.state,'no claim') AS state\n    FROM teyza_referrals.accounts a LEFT JOIN teyza_referrals.account_names n ON n.uid=a.uid LEFT JOIN teyza_referrals.challenge_claims c ON c.owner_uid=a.uid\n    ORDER BY a.uid LIMIT 200) p)\n ) INTO j;\n IF to_regclass('teyza_referrals.continuing_claims') IS NOT NULL\n AND to_regclass('teyza_referrals.continuing_credits') IS NOT NULL THEN\n  EXECUTE 'SELECT jsonb_build_object(''credits'',(SELECT count(*) FROM teyza_referrals.continuing_credits),''requests'',(SELECT count(*) FROM teyza_referrals.continuing_claims WHERE state IN (''pending_review'',''approved'')))' INTO v;\n  j:=j||jsonb_build_object('continuing',v);\n ELSE j:=j||jsonb_build_object('continuing',NULL); END IF;\n RETURN j;\nEND $$;\nREVOKE ALL ON FUNCTION teyza.admin_referral_overview_v1(bytea) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION teyza.admin_referral_overview_v1(bytea) TO teyza_staff_app;"
MIGRATION="\nCREATE TABLE teyza_referrals.account_names(\n uid text PRIMARY KEY REFERENCES teyza_referrals.accounts(uid) ON DELETE CASCADE,\n display_name text NOT NULL CHECK(char_length(display_name) BETWEEN 1 AND 160 AND display_name !~ '[[:cntrl:]]'),\n refreshed_at timestamptz NOT NULL DEFAULT clock_timestamp()\n);\nREVOKE ALL ON teyza_referrals.account_names FROM PUBLIC,teyza_referral_api,teyza_referral_reviewer,teyza_staff_app;\nCREATE FUNCTION teyza_referrals.refresh_account_name(p_uid text,p_identity text,p_created timestamptz,p_name text)\nRETURNS void LANGUAGE plpgsql SECURITY DEFINER\nSET search_path=pg_catalog,teyza_referrals,pg_temp AS $$\nBEGIN\n IF NOT EXISTS(SELECT 1 FROM teyza_referrals.accounts WHERE uid=p_uid AND identity_hash=p_identity AND auth_created=p_created) THEN RETURN; END IF;\n IF p_name IS NULL THEN\n  DELETE FROM teyza_referrals.account_names WHERE uid=p_uid;\n ELSIF char_length(btrim(p_name)) BETWEEN 1 AND 160 AND p_name !~ '[[:cntrl:]]' THEN\n  INSERT INTO teyza_referrals.account_names(uid,display_name) VALUES(p_uid,btrim(p_name))\n  ON CONFLICT(uid) DO UPDATE SET display_name=excluded.display_name,refreshed_at=clock_timestamp()\n  WHERE account_names.display_name IS DISTINCT FROM excluded.display_name;\n END IF;\nEND $$;\nREVOKE ALL ON FUNCTION teyza_referrals.refresh_account_name(text,text,timestamptz,text) FROM PUBLIC,teyza_staff_app,teyza_referral_reviewer;\nGRANT EXECUTE ON FUNCTION teyza_referrals.refresh_account_name(text,text,timestamptz,text) TO teyza_referral_api;\n"
OLD_UI="function teyzaResetReferralOverview(){\n document.getElementById('teyza-referral-overview')?.remove();\n}\nasync function teyzaLoadReferralOverview(){\n if(!token||identity?.role!=='admin'||identity.scope!=='full')return;\n const grid=$('dash-sent')?.closest('.communication-metrics');if(!grid)return;\n teyzaResetReferralOverview();\n const g=generation,p=document.createElement('section');p.id='teyza-referral-overview';p.className='card teyza-acquisition-overview';\n const add=(tag,value,host=p)=>{const e=document.createElement(tag);e.textContent=value;host.append(e);return e;};\n add('h3','Referrals / Sharing & Rewards');\n add('p','Self-confirmed sends are not verified deliveries. Attributed registrations are separate. No automatic reward payouts.');\n const status=add('p','Loading referral records...');status.setAttribute('role','status');\n grid.after(p);\n const live=()=>g===generation&&!!token&&identity?.role==='admin'&&identity.scope==='full'&&document.getElementById(p.id)===p;\n try{\n  const r=await api('crm/list',{referralOverview:true});if(!live())return;\n  const labels={accounts:'Referral accounts',shares:'Confirmed shares',joined:'Verified attributed accounts',qualified:'Ten-share accounts',pending:'Pending purchase claims',approved:'Approved claims',fulfilled:'Fulfilled claims',rejected:'Rejected claims'};\n  if(!Object.keys(labels).every(k=>Number.isSafeInteger(r?.[k])&&r[k]>=0)||!Array.isArray(r.progress)||!Array.isArray(r.queue))throw Error();\n  const cards=document.createElement('div');cards.className='teyza-acquisition-metrics';p.append(cards);\n  for(const [k,label] of Object.entries(labels)){const c=document.createElement('div');c.className='teyza-acquisition-metric';cards.append(c);add('span',label,c);add('strong',r[k].toLocaleString('en-ZA'),c);}\n  add('p',r.continuing?'Continuing reward credits: '+r.continuing.credits+'; open requests: '+r.continuing.requests:'Continuing R1 reward schema not installed.');\n  function table(title,heads,rows){add('h4',title);if(!rows.length){add('p','No records.');return;}const box=document.createElement('div');box.style.overflowX='auto';p.append(box);const t=document.createElement('table');box.append(t);const head=t.createTHead().insertRow();for(const x of heads)add('th',x,head);const body=t.createTBody();for(const row of rows){const tr=body.insertRow();for(const x of row)add('td',String(x??'-'),tr);}}\n  table('Account progress (first 200)',['Account reference','Shares','Joined','Claim state'],r.progress.map(x=>[x.account_ref,x.shares,x.joined,x.state]));\n  table('Purchase review queue (first 200)',['Claim ID','Business','Purchase date','Status','Reward choice'],r.queue.map(x=>[x.claim_id,x.merchant,x.purchase_date,x.state,x.reward_choice]));\n  status.textContent='Live records. Evidence, approval and fulfilment remain with the authorized private reviewer.';\n }catch(e){if(live())status.textContent='Referrals unavailable. Refresh Dashboard to retry.';}\n}".encode()
NEW_UI="function teyzaResetReferralOverview(){\n document.getElementById('teyza-referral-overview')?.remove();\n}\nasync function teyzaLoadReferralOverview(){\n if(!token||identity?.role!=='admin'||identity.scope!=='full')return;\n const grid=$('dash-sent')?.closest('.communication-metrics');if(!grid)return;\n teyzaResetReferralOverview();\n const g=generation,p=document.createElement('section');p.id='teyza-referral-overview';p.className='card teyza-acquisition-overview';\n const add=(tag,value,host=p)=>{const e=document.createElement(tag);e.textContent=value;host.append(e);return e;};\n add('h3','Referrals / Sharing & Rewards');\n add('p','Self-confirmed sends are not verified deliveries. Attributed registrations are separate. No automatic reward payouts.');\n const status=add('p','Loading referral records...');status.setAttribute('role','status');\n grid.after(p);\n const live=()=>g===generation&&!!token&&identity?.role==='admin'&&identity.scope==='full'&&document.getElementById(p.id)===p;\n try{\n  const r=await api('crm/list',{referralOverview:true});if(!live())return;\n  const labels={accounts:'Referral accounts',shares:'Confirmed shares',joined:'Verified attributed accounts',qualified:'Ten-share accounts',pending:'Pending purchase claims',approved:'Approved claims',fulfilled:'Fulfilled claims',rejected:'Rejected claims'};\n  if(!Object.keys(labels).every(k=>Number.isSafeInteger(r?.[k])&&r[k]>=0)||!Array.isArray(r.progress)||!Array.isArray(r.queue))throw Error();\n  const cards=document.createElement('div');cards.className='teyza-acquisition-metrics';p.append(cards);\n  for(const [k,label] of Object.entries(labels)){const c=document.createElement('div');c.className='teyza-acquisition-metric';cards.append(c);add('span',label,c);add('strong',r[k].toLocaleString('en-ZA'),c);}\n  add('p',r.continuing?'Continuing reward credits: '+r.continuing.credits+'; open requests: '+r.continuing.requests:'Continuing R1 reward schema not installed.');\n  function table(title,heads,rows){add('h4',title);if(!rows.length){add('p','No records.');return;}const box=document.createElement('div');box.style.overflowX='auto';p.append(box);const t=document.createElement('table');box.append(t);const head=t.createTHead().insertRow();for(const x of heads)add('th',x,head);const body=t.createTBody();for(const row of rows){const tr=body.insertRow();for(const x of row)add('td',String(x??'-'),tr);}}\n  table('Account progress (first 200)',['Shopper name','Account reference','Shares','Joined','Progress','Claim state'],r.progress.map(x=>[x.display_name||'Name not available yet',x.account_ref,x.shares,x.joined,Math.min(x.shares,10)+'/10',x.state]));\n  table('Purchase review queue (first 200)',['Shopper name','Claim ID','Business','Purchase date','Status','Reward choice'],r.queue.map(x=>[x.display_name||'Name not available yet',x.claim_id,x.merchant,x.purchase_date,x.state,x.reward_choice]));\n  status.textContent='Live records. Evidence, approval and fulfilment remain with the authorized private reviewer.';\n }catch(e){if(live())status.textContent='Referrals unavailable. Refresh Dashboard to retry.';}\n}".encode()
AUTH_OLD="  return Object.freeze({firebaseUid:claims.sub,provider:providers[providerId],providerId,".encode()
AUTH_NEW="  const displayName=[u.displayName,u.providerUserInfo.find(p=>p?.providerId===providerId&&p.federatedId===identities[0])?.displayName]\n   .find(n=>typeof n==='string'&&n.trim().length>0&&n.trim().length<=160&&!/[\\u0000-\\u001f\\u007f-\\u009f\\u202a-\\u202e\\u2066-\\u2069]/u.test(n)&&!n.includes('@'));\n  return Object.freeze({firebaseUid:claims.sub,provider:providers[providerId],providerId,\n   displayName:displayName?.trim()||null,".encode()
GATE_OLD="  return {status:200,body:{ok:true,...r.result}};".encode()
GATE_NEW="  // Profile metadata comes only from the already verified social account.\n  // Keep successful referral actions successful if optional profile refresh fails.\n  if(identity.displayName!==undefined){\n   try{await db.query('SELECT teyza_referrals.refresh_account_name($1,$2,$3::timestamptz,$4)',[...identity,identity.displayName]);}\n   catch{process.stderr.write('Referral profile refresh unavailable.\\n');}\n  }\n  return {status:200,body:{ok:true,...r.result}};".encode()
def need(ok,msg):
 if not ok:raise RuntimeError(msg)
def run(args,data=None):
 p=subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=60)
 need(p.returncode==0,"Command failed: "+str(args[0])+" "+str(args[1] if len(args)>1 else ""))
 return p.stdout
def text(args):return run(args).decode().strip()
def sql(q):return run(["runuser","-u","postgres","--","psql","-X","-qAt","-v","ON_ERROR_STOP=1","-d","teyza_staff"],q.encode()).decode().strip()
def read(path):
 m=path.lstat();need(stat.S_ISREG(m.st_mode) and m.st_uid==0 and not m.st_mode&0o022,"Untrusted file: "+path.name);return path.read_bytes()
def blob(data):return hashlib.sha1(b"blob "+str(len(data)).encode()+b"\0"+data).hexdigest()
def swap(data,a,b):
 need(data.count(a)==1,"Source anchor differs");return data.replace(a,b,1)
def fetch(url):return run(["curl","--disable","--proto","=https","-fsS","--max-time","20",url])
def health():
 d=json.loads(fetch("https://teyza.co.za/api/referrals/v1/health"))
 need(d.get("schema")==2 and d.get("referralsEnabled") is True and d.get("automaticPayouts") is False,"Unexpected live referral health")
def protected():
 code=text(["curl","--disable","--proto","=https","-sS","--max-time","15","-o","/dev/null","-w","%{http_code}","-H","Content-Type: application/json","--data",'{"referralOverview":true}',URL+"/admin/crm/list"])
 need(code in ("401","403"),"Anonymous access not denied")
def atomic(path,data,m):
 fd,name=tempfile.mkstemp(dir=path.parent)
 try:
  with os.fdopen(fd,"wb") as f:
   f.write(data);f.flush();os.fchown(f.fileno(),m.st_uid,m.st_gid);os.fchmod(f.fileno(),stat.S_IMODE(m.st_mode));os.fsync(f.fileno())
  os.replace(name,path)
 finally:
  if os.path.exists(name):os.unlink(name)
def bodyhash(q):return hashlib.md5(q.split("AS $$",1)[1].split("$$;",1)[0].encode()).hexdigest()
def function_hash():return sql("SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('"+SIG+"');")
def wait(check):
 for i in range(15):
  try:check();return
  except (RuntimeError,OSError,ValueError,subprocess.SubprocessError):
   if i==14:raise
   time.sleep(2)
def main():
 p=argparse.ArgumentParser();p.add_argument("operation",choices=["preflight","install"]);a=p.parse_args()
 os.umask(0o077);need(os.geteuid()==0,"Root required")
 with open("/run/lock/teyza-commerce-install.lock","a") as lock,open("/run/lock/teyza-referrals-install.lock","a") as lock2:
  for l in (lock,lock2):fcntl.flock(l,fcntl.LOCK_EX|fcntl.LOCK_NB)
  for unit,root in ((STAFF,ADMIN),(REFUNIT,REF)):
   need(text(["systemctl","show",unit,"-p","WorkingDirectory","--value"])==str(root) and root.resolve()==root,"Unexpected service root")
   need(text(["systemctl","is-active",unit])=="active","Service inactive")
  health();protected()
  auth=REF/"owner-auth-compat.cjs";gate=REF/"referrals/referral-gateway.cjs";ui=ADMIN/"app-advertising-studio-v5.js"
  av,gv,uv=map(read,(auth,gate,ui))
  need(blob(av)=="2c11f5dfbdd344c5f0c1f62d235275c05d43dc2d","Installed referral verifier differs")
  need(blob(gv)=="938e74a97223dc542dfd208d53db9ef0fc1b5cfc","Installed schema 2 referral gateway differs")
  html=read(ADMIN/"index.html")
  need(b'src="'+ROUTE.encode()+b'"' in html and fetch(URL+"/admin/")==html and fetch(URL+ROUTE)==uv,"Active Admin assets differ")
  need(function_hash()==bodyhash(OLD_SQL),"Installed referral overview function differs")
  need(sql("SELECT (to_regclass('teyza_referrals.account_names') IS NULL AND to_regprocedure('"+SETTER+"') IS NULL)::int;")=="1","Existing name migration; inspect first")
  newav=swap(av,AUTH_OLD,AUTH_NEW)
  newgv=swap(gv,GATE_OLD,GATE_NEW)
  marker=b"   raw=await req.readBytes(len);"
  newgv=swap(newgv,marker,b"   identity.displayName=v.displayName;\n"+marker)
  newuv=swap(uv,OLD_UI,NEW_UI)
  plan=[(auth,av,newav),(gate,gv,newgv),(ui,uv,newuv)]
  plan=[(path,before,after,path.stat()) for path,before,after in plan]
  for path,before,after,m in plan:
   unit=STAFF if path==ui else REFUNIT
   pid=text(["systemctl","show",unit,"-p","MainPID","--value"]);need(pid.isdigit() and int(pid)>1,"Missing Node PID")
   run(["/proc/"+pid+"/exe","--check","-"],after)
  acl="SELECT (has_function_privilege('teyza_referral_api','"+SETTER+"','EXECUTE') AND NOT has_function_privilege('teyza_staff_app','"+SETTER+"','EXECUTE') AND NOT has_function_privilege('teyza_referral_reviewer','"+SETTER+"','EXECUTE') AND NOT has_table_privilege('teyza_staff_app','teyza_referrals.account_names','SELECT') AND NOT has_table_privilege('teyza_referral_api','teyza_referrals.account_names','SELECT') AND has_function_privilege('teyza_staff_app','"+SIG+"','EXECUTE') AND NOT EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid IN (to_regprocedure('"+SIG+"'),to_regprocedure('"+SETTER+"')) AND a.grantee=0 AND a.privilege_type='EXECUTE'))::int;"
  # Exercise the actual overview query without reading names or bypassing the deployed role check.
  start=NEW_SQL.index(" SELECT jsonb_build_object(");end=NEW_SQL.index(" RETURN j;")
  smoke="DO $$ DECLARE j jsonb; v jsonb; BEGIN "+NEW_SQL[start:end]+" IF j IS NULL THEN RAISE EXCEPTION 'Aggregate missing'; END IF; END $$;"
  # Synthetic existing identity tests, rolled back: no personal data emitted.
  test="DO $$ DECLARE k text; h text; d timestamptz; BEGIN SELECT uid,identity_hash,auth_created INTO k,h,d FROM teyza_referrals.accounts LIMIT 1; IF k IS NOT NULL THEN PERFORM teyza_referrals.refresh_account_name(k,repeat('0',64),d,'Wrong identity'); IF EXISTS(SELECT 1 FROM teyza_referrals.account_names) THEN RAISE EXCEPTION 'Identity guard failed'; END IF; PERFORM teyza_referrals.refresh_account_name(k,h,d,'Synthetic test name'); IF NOT EXISTS(SELECT 1 FROM teyza_referrals.account_names WHERE uid=k AND display_name='Synthetic test name') THEN RAISE EXCEPTION 'Name not saved'; END IF; PERFORM teyza_referrals.refresh_account_name(k,h,d,NULL); IF EXISTS(SELECT 1 FROM teyza_referrals.account_names) THEN RAISE EXCEPTION 'Name removal failed'; END IF; END IF; END $$;"
  need(sql("BEGIN;\n"+MIGRATION+"\n"+NEW_SQL+"\n"+smoke+"\n"+test+"\n"+acl+"\nROLLBACK;")=="1","SQL or access test failed")
  print("PASS: source pins, authenticated display-name capture, SQL tests, role isolation and JS syntax.",flush=True)
  if a.operation=="preflight":print("PREFLIGHT COMPLETE. No production changes.");return
  backup=Path(tempfile.mkdtemp(prefix="teyza-referral-names-backup-",dir="/root"))
  for i,(path,before,after,m) in enumerate(plan):(backup/str(i)).write_bytes(before)
  (backup/"paths.json").write_text(json.dumps([str(x[0]) for x in plan]))
  (backup/"previous-overview.sql").write_text(OLD_SQL.replace("CREATE FUNCTION","CREATE OR REPLACE FUNCTION",1))
  print("Private backup:",backup,flush=True)
  changed=[];committed=False
  try:
   sql("BEGIN;\n"+MIGRATION+"\n"+NEW_SQL+"\nCOMMIT;");committed=True
   for path,before,after,m in plan:
    need(read(path)==before,"Concurrent file change");atomic(path,after,m);changed.append((path,before,after,m))
   run(["systemctl","restart",REFUNIT]);wait(health)
   run(["systemctl","restart",STAFF]);wait(lambda:need(fetch(URL+ROUTE)==newuv,"Admin asset not served"))
   protected();need(sql(acl)=="1" and function_hash()==bodyhash(NEW_SQL),"Installed privilege or function differs")
  except BaseException:
   for path,before,after,m in reversed(changed):
    need(read(path)==after,"Concurrent edit; inspect backup");atomic(path,before,m)
   if committed:
    sql("BEGIN;\n"+OLD_SQL.replace("CREATE FUNCTION","CREATE OR REPLACE FUNCTION",1)+"\nCOMMIT;")
   if changed:
    run(["systemctl","restart",REFUNIT]);run(["systemctl","restart",STAFF])
   print("Previous runtime and overview restored; additive name schema retained if committed. Backup:",backup,flush=True);raise
  print("ADMIN_REFERRAL_NAMES_INSTALLED. Names populate on successful authenticated referral activity. No payouts or payment changes.")
if __name__=="__main__":
 try:main()
 except (RuntimeError,OSError,ValueError,subprocess.SubprocessError) as e:
  print("STOPPED:",str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True);raise SystemExit(1)
