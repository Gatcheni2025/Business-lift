#!/usr/bin/env python3
"""Build 181 VPS installer. No charge, invitation, publication or Google service."""
import os,sys,json,stat,hashlib,subprocess,tempfile,re,time,shutil,fcntl,base64,gzip
from pathlib import Path as P
os.umask(0o077)
os.environ['PATH']='/usr/sbin:/usr/bin:/sbin:/bin'
A=P('/opt/teyza-agent-native-125')
W=P('/opt/teyza-agent-site-125')
C=P('/opt/teyza-registration-payment')
G=P('/etc/nginx/teyza-agent-native-125-location.conf')
H=P('/etc/nginx/sites-enabled/teyza-main-domain.conf').resolve()
units=['teyza-agent-native-125.service','teyza-membership-card.service']
pilot='teyza-trial-card-181.service'
unitpath=P('/etc/systemd/system')/pilot
node='/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node'
backup=P('/root/teyza-181-rollback')
ready='https://teyza.co.za/api/registration/v1/agent-native/readiness'
payload=json.loads(gzip.decompress(base64.b64decode('EMBEDDED_FILES')))
def need(v,msg):
 if not v:raise RuntimeError(msg)
def run(args,data=None):
 r=subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=80)
 if r.returncode:
  safe=' '.join(args[:2])
  if args[0]=='runuser':
   match=re.search(rb'ERROR:  ([^\n]{1,130})',r.stderr)
   if match and not b'@' in match[1]:safe+=' '+match[1].decode('utf8','replace')
  raise RuntimeError(safe+' failed')
 return r.stdout.decode().strip()
def sql(q):
 return run(['runuser','-u','postgres','--','psql','-X','-qAt','-w','-d','teyza_staff','-v','ON_ERROR_STOP=1'],q.encode())
def sha(v):return hashlib.sha256(v).hexdigest()
def file(p):
 need(p.is_file() and not p.is_symlink() and p.stat().st_uid==0 and not p.stat().st_mode&0o022,'Unexpected path or write permissions on '+str(p))
 return p.read_bytes()
def replace(p,data,meta):
 fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.t181-')
 try:
  with os.fdopen(fd,'wb') as f:
   f.write(data);f.flush();os.fsync(f.fileno())
   os.fchown(f.fileno(),meta[0],meta[1]);os.fchmod(f.fileno(),meta[2])
  os.replace(tmp,p)
 finally:
  if os.path.exists(tmp):os.unlink(tmp)
def health(installed=False):
 for u in units:run(['systemctl','is-active','--quiet',u])
 r=json.loads(run(['curl','--disable','--proto','=https','-fsS','--max-time','15',ready]))
 need(r.get('ownerCommerceEnabled') is False and r.get('ownerLoginEnabled') is True and r.get('enabled') is True,'VPS owner login or commerce hold not confirmed')
 if installed:
  run(['systemctl','is-active','--quiet',pilot])
  page=run(['curl','--disable','--proto','=https','-fsS','--max-time','15','https://teyza.co.za/membership/trial-test'])
  need('Private pilot' in page and 'R59' not in page,'R0 page unavailable')
  site=run(['curl','--disable','--proto','=https','-fsS','--max-time','15','https://teyza.co.za/agent-registration.html'])
  need('by phone' in site,'Updated form unavailable')
  for route in ('owner_trial_begin','owner_trial_submit','owner_trial_cancel'):
   status=run(['curl','--disable','--proto','=https','-sS','--max-time','12','-o','/dev/null','-w','%{http_code}','-H','Content-Type: application/json','-d','{}',ready.rsplit('/',1)[0]+'/'+route])
   need(status in ['401','403'],'Authentication check failed for '+route+' HTTP '+status)
 print('Owner login available. Agent commerce OFF.')
def refresh():
 run(['nginx','-t']);run(['systemctl','daemon-reload'])
 if unitpath.exists():
  run(['systemctl','enable','--now',pilot])
 run(['systemctl','restart',units[0]])
 run(['systemctl','reload','nginx'])
 time.sleep(3)
def restore(manifest):
 if unitpath.is_file():
  need(sha(file(unitpath))==next(i['new'] for i in manifest if i['path']==str(unitpath)),'Pilot unit changed')
  run(['systemctl','disable','--now',pilot])
 for item in manifest:
  p=P(item['path'])
  if p.exists():need(sha(file(p)) in [item['new'],item['before']],'Later file changed, refusing overwrite '+str(p))
  if item['before'] is None:p.unlink(missing_ok=True)
  else:
   raw=file(backup/item['copy']);need(sha(raw)==item['before'],'Backup changed');replace(p,raw,item['meta'])
 refresh();health()
 print('Previous files restored. Isolated pilot records retained. No billing timer installed.')
 backup.rename(backup.with_name(backup.name+'-'+str(int(time.time()))))
def install(check):
 need(not backup.exists(),'Install already staged. Run Status or Rollback.')
 health()
 run(['nginx','-t'])
 for p in [A,W,W/'js',C,G.parent,H.parent]:
  need(p.is_dir() and not p.is_symlink() and p.stat().st_uid==0 and not p.stat().st_mode&0o022,'Unsafe directory '+str(p))
 need(sql('SELECT teyza_agent_assist.native_public_release_ready() IS FALSE;')=='t','Commerce hold required')
 mapping={'agent':A,'card':C,'web':W}
 new={}
 def add(p,v,ref=None):
  need(not p.is_symlink(),'Unexpected symlink '+str(p))
  if p.exists():file(p)
  source=p if p.exists() else ref
  if source:
   st=source.stat();meta=(st.st_uid,st.st_gid,stat.S_IMODE(st.st_mode))
  else:meta=(0,0,0o644)
  new[p]=(v,meta)
 for entry in payload['files']:
  root=mapping[entry['group']]
  p=root/entry['name']
  if entry['prior'] is None:need(not p.exists(),'New file path occupied '+p.name)
  else:need(file(p).strip()==entry['prior'].encode().strip(),'Installed revision differs: '+p.name+' '+sha(file(p))[:12])
  add(p,entry['text'].encode(),A/'native-agent-main.cjs' if root==A else None)
 site=W/'agent-registration.html'
 old=file(site).decode()
 target=next((x for x in ['agent-native-pilot-registration-evidence-v3.mjs','agent-native-release-registration-v1.mjs','agent-native-registration.mjs'] if '/js/'+x in old),None)
 need(target and 'id="gps"' in old,'Agent website version unknown')
 js=W/'js'/target
 need(file(js).strip() in [x.encode().strip() for x in payload['jsBefore']],'Installed form script differs')
 add(js,payload['js'].encode())
 old=re.sub(r'(<section class="intro"[^>]*>.*?</h1>)\s*<p>.*?</p>',r'\1<p>Register at the premises or by phone. Only the owner confirms the business location and handles payment.</p>',old,count=1,flags=re.S)
 if 'by phone' not in old:old=old.replace('<h3>Business location</h3>','<h3>Business location</h3><p>Register on site or by phone. The owner confirms the location.</p>')
 need('by phone' in old,'Remote form anchor missing')
 old=old.replace('maxlength="350"','maxlength="240"').replace('name="name" maxlength="160"','name="name" maxlength="120"')
 old=old.replace('name="area" maxlength="120"','name="area" maxlength="100"').replace('name="city" maxlength="120"','name="city" maxlength="100"')
 add(site,old.encode())
 def block(src,route):
  m=re.search(r'(?m)^([ \t]*)location = '+re.escape(route)+r' \{[^\n]*\n.*?^\1\}',src,re.S)
  need(m is not None and src.count('location = '+route+' {')==1,'Cannot identify '+route)
  return m[0]
 conf=file(G).decode()
 prefix='/api/registration/v1/agent-native/'
 tmpl=block(conf,prefix+'owner_review_submit')
 need(all(part in tmpl for part in ['access_log off','X-Teyza-Agent-Ingress','18426','limit_req']),'Missing route protections')
 need('owner_trial_' not in conf,'Trial routes already exist')
 add(G,(conf+'\n'+'\n'.join(tmpl.replace('owner_review_submit','owner_trial_'+suffix) for suffix in ['begin','submit','cancel'])+'\n').encode())
 conf=file(H).decode()
 need('/membership/trial-test' not in conf,'Unexpected existing payment configuration')
 for suffix in ['','/start','/event']:
  tmpl=block(conf,'/membership/card'+suffix)
  need('teyza-membership-card/verify.sock' in tmpl and 'access_log off' in tmpl and 'limit_req' in tmpl,'Card route protections differ')
  conf=conf.replace(tmpl,tmpl+'\n'+tmpl.replace('/membership/card','/membership/trial-test').replace('teyza-membership-card/verify.sock','teyza-trial-card-181/verify.sock'))
 add(H,conf.encode())
 # Read the existing systemd deployment metadata only. Keep the installed
 # card service, code, Nginx routes and legacy billing timer untouched.
 need(not unitpath.exists() and not unitpath.with_name(pilot+'.d').exists(),'Pilot service already exists')
 template=file(P('/etc/systemd/system')/units[1]).decode()
 need(all(x in template.splitlines() for x in ['User=teyza_registration_payment','Group=www-data','RuntimeDirectory=teyza-membership-card','ProtectSystem=strict','NoNewPrivileges=true','PrivateTmp=true']),'Payment service isolation differs')
 cred={}
 for key in ['membership-key','paystack-secret']:
  values=re.findall(r'^LoadCredential='+key+':(/opt/teyza-registration-payment/private/[a-zA-Z0-9._-]+)$',template,re.M)
  need(len(values)==1,'Cannot confirm existing '+key+' credential path')
  cred[key]=values[0]
  need(P(values[0]).is_file() and not P(values[0]).is_symlink() and not P(values[0]).stat().st_mode&0o077,'Private payment credential permissions differ')
 mods=re.findall(r'^Environment=NODE_PATH=([a-zA-Z0-9./_:-]+)$',template,re.M)
 need(len(mods)==1 and all(x.startswith('/opt/teyza-') and x.endswith('/node_modules') and '..' not in x for x in mods[0].split(':')),'Payment dependency paths differ')
 service=f"""[Unit]
Description=Teyza isolated R0 pilot 181
After=postgresql.service network-online.target
[Service]
Type=simple
User=teyza_registration_payment
Group=www-data
SupplementaryGroups=teyza_registration_payment
Environment=NODE_PATH={mods[0]}
Environment=TEYZA_181_ZERO_ONLY=yes
WorkingDirectory={C}
RuntimeDirectory=teyza-trial-card-181
RuntimeDirectoryMode=0750
LoadCredential=membership-key:{cred['membership-key']}
LoadCredential=paystack-secret:{cred['paystack-secret']}
ExecStart=/usr/bin/node {C}/trial-server-181.cjs
Restart=on-failure
RestartSec=5s
UMask=0077
LimitCORE=0
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
CapabilityBoundingSet=
RestrictSUIDSGID=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
MemoryMax=192M
MemorySwapMax=0
TasksMax=48
[Install]
WantedBy=multi-user.target
"""
 add(unitpath,service.encode())
 for u in units[:1]:
  p=P('/etc/systemd/system')/(u+'.d')/'91-teyza-181.conf'
  need(not p.exists() and not p.parent.is_symlink(),'Unit override exists')
  add(p,b'[Service]\nEnvironment=TEYZA_181_ZERO_ONLY=yes\n')
 with tempfile.TemporaryDirectory() as tmp:
  for p,(v,meta) in new.items():
   if p.suffix in ['.cjs','.mjs']:
    q=P(tmp)/p.name;q.write_bytes(v);run([node,'--check',str(q)])
 migration=payload['sql']
 prior=sql("SELECT to_regnamespace('trial181') IS NOT NULL")
 if prior=='t':
  need(sql("SELECT obj_description(to_regnamespace('trial181'),'pg_namespace')")=='held-181-'+sha(migration.encode()),'Another trial schema is present')
 else:
  migration=migration.replace('COMMIT;', "COMMENT ON SCHEMA trial181 IS 'held-181-"+sha(migration.encode())+"';\nCOMMIT;")
  sql(migration.replace('COMMIT;','ROLLBACK;'))
 print('Preflight passed. Current SMS process preserved. No messages or charges.')
 if check:return
 backup.mkdir(mode=0o700)
 manifest=[]
 for i,(p,(v,meta)) in enumerate(new.items()):
  orig=file(p) if p.exists() else None
  if orig is not None:(backup/str(i)).write_bytes(orig)
  manifest.append(dict(path=str(p),before=sha(orig) if orig is not None else None,new=sha(v),meta=meta,copy=str(i)))
 (backup/'manifest.json').write_text(json.dumps(manifest))
 try:
  if prior!='t':sql(migration)
  for p,(v,meta) in new.items():
   if not p.parent.exists():p.parent.mkdir(mode=0o755);os.chmod(p.parent,0o755)
   replace(p,v,meta)
  refresh();health(True)
 except BaseException:
  print('Installation failed. Restoring the previous files.')
  restore(manifest);raise
 print('Build 181 installed for scoped pilot testing. Existing accounts retain their flow. No collection or publication.')
def enrol():
 import getpass
 health(True)
 print('Use a consenting owner who has already completed SMS, password setup and sign-in, before submitting evidence.')
 mobile=getpass.getpass('Owner mobile (hidden): ').strip().replace(' ','')
 if re.fullmatch('0[1-9][0-9]{8}',mobile):mobile='+27'+mobile[1:]
 need(re.fullmatch(r'\+27[1-9][0-9]{8}',mobile),'Invalid ZA mobile')
 email=getpass.getpass('Independently verified billing email (hidden): ').lower().strip()
 need(re.fullmatch(r'[a-z0-9._%+-]{1,64}@[a-z0-9.-]+\.[a-z]{2,30}',email) and len(email)<255,'Invalid email')
 need(input('Confirm verified email and owner consent to R0 only. Type R0: ').strip()=='R0','Not confirmed')
 q="""WITH owners AS (
 SELECT DISTINCT b.intake_id,b.uid FROM teyza_agent_assist.owner_bindings b
 JOIN teyza_registration.pilot_phone_challenges p USING(intake_id)
 WHERE p.phone='%s' AND p.state='verified' AND p.verification_purpose='primary'
 AND teyza_agent_assist.native_free_review_candidate(b.intake_id)
 AND NOT EXISTS(SELECT FROM teyza_registration.real_review_requests r WHERE r.intake_id=b.intake_id)
 AND EXISTS(SELECT FROM teyza_agent_assist.owner_otp_proofs o WHERE o.uid=b.uid AND o.purpose='initial_password' AND o.consumed_at IS NOT NULL))
 INSERT INTO trial181.pilot(intake,uid,email,email_verified_at,consented_at,expires_at)
 SELECT intake_id,uid,'%s',now(),now(),now()+interval '6 days' FROM owners WHERE (SELECT count(*) FROM owners)=1 ON CONFLICT DO NOTHING RETURNING 'ready';"""%(mobile,email)
 need(sql(q)=='ready','No unique eligible new registration, or pilot already configured')
 print('Owner scoped to pilot. Reopen registration in Build 181. No invitation sent.')
def main():
 need(os.geteuid()==0,'sudo required')
 os.chdir('/')
 lock=open('/run/teyza-181.lock','a');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 mode=sys.argv[1]
 if mode=='Rollback':restore(json.loads(file(backup/'manifest.json')))
 elif mode=='Status':
  health(backup.exists())
  if backup.exists():
   print(sql("SELECT concat(coalesce(l.payload->>'state','awaiting_login'),': ',count(*)) FROM trial181.pilot p LEFT JOIN trial181.ledger l USING(intake) GROUP BY 1+0, l.payload->>'state';"))
 elif mode=='Enroll':enrol()
 else:
  need(mode in ('Check','Install'),'Invalid mode');install(mode=='Check')
if __name__=='__main__':
 try:main()
 except Exception as e:sys.exit('Stopped: '+str(e)[:240])
