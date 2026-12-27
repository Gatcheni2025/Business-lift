#!/usr/bin/env python3
"""Staged agent-growth deployment: independent service, no credential or payment changes."""
import argparse, hashlib, json, os, pathlib, re, stat, subprocess, tempfile, time
P=pathlib.Path
ROOT='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
BACK='services/teyza-vps-registration/growth/'
WEB='web/app-first/public/'
R=P('/opt/teyza-agent-growth'); SITE=P('/opt/teyza-agent-site-125')
LIVE=SITE/'js/agent-native-pilot-registration-evidence-v3.mjs'
NG=P('/etc/nginx/teyza-agent-native-125-location.conf')
UNIT=P('/etc/systemd/system/teyza-agent-growth.service')
SERVICE='teyza-agent-growth.service'; BASE='teyza-agent-native-125.service'
NODE=P('/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node')
DB=['runuser','-u','postgres','--','psql','-X','-w','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1']
PINS={
 'growth-engine.mjs':('services/teyza-vps-registration/growth/growth-engine.mjs','ce8a74d10ec28b4a82406c0fc70583c439ac43729dd656142e963e2039bfea73'),
 'growth-server.mjs':('services/teyza-vps-registration/growth/growth-server.mjs','3108b61afbbdd76f3a26bc10a2cbf4406ec3034b1fc7f7d497d2b461ecf7e9e5'),
 'growth.sql':('services/teyza-vps-registration/growth/growth.sql','5bb9b64a6b8f00503d3b81fc2b3e47743b92b5b5e464ba5d66a60f04a238b820'),
 'growth.test.mjs':('services/teyza-vps-registration/growth/growth.test.mjs','6ed7996dc08dc63da277b83f0259f053f3dd0dc42b255cd4d7cc24d8bb558485'),
 'agent-growth.css':(WEB+'assets/agent-growth.css','fddd3fdca010d195613d4e8960cc2838e2daf98a0e7fff8cefcb23f763d35c94'),
 'agent-growth.mjs':(WEB+'js/agent-growth.mjs','8dcf88d268e5ee7eddb0dd5b35390b6c75ab856911a0fee2698870b843d3bae7'),
 'registration.mjs':(WEB+'js/agent-native-release-registration-v1.mjs','f4180ba866f3f45f8c5a5201e8c033cf25f0a01e2e0d55bc572e3f5277df13e3')}
def need(v,msg):
 if not v:raise RuntimeError(msg)
def run(args,data=None):
 q=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=120)
 need(q.returncode==0,str(args[0])+' failed ('+str(q.returncode)+')');return q.stdout
def regular(p):
 s=p.lstat();need(stat.S_ISREG(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022 and p.resolve()==p,'Unexpected protected file: '+str(p));return p.read_bytes(),stat.S_IMODE(s.st_mode),s.st_gid
def write(p,b,mode=0o644,gid=0):
 fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.growth-')
 try:
  with os.fdopen(fd,'wb') as f:f.write(b);f.flush();os.fsync(f.fileno());os.fchown(f.fileno(),0,gid);os.fchmod(f.fileno(),mode)
  os.replace(tmp,p)
 finally:
  if os.path.exists(tmp):os.unlink(tmp)
def get(url,post=False,origin='https://teyza.co.za'):
 a=['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-sS','--max-time','15']
 if post:a+=['-X','POST','-H','Origin: '+origin,'-H','Content-Type: application/json','--data','{"action":"list"}','-w','\n%{http_code}']
 else:a+=['-f']
 return run(a+['https://teyza.co.za'+url])
def blob(b):return hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()
def verify(src):
 need(run(['systemctl','is-active',SERVICE]).strip()==b'active','Growth service not active')
 need(get('/api/registration/v1/agent-growth',True).endswith(b'\n401'),'Unauthenticated endpoint not denied')
 need(get('/api/registration/v1/agent-growth',True,'https://example.invalid').endswith(b'\n403'),'Cross-origin request not denied')
 for url,name in [('/js/agent-growth.mjs','agent-growth.mjs'),('/assets/agent-growth.css','agent-growth.css'),('/js/agent-native-pilot-registration-evidence-v3.mjs','registration.mjs')]:
  need(get(url)==src[name],'Published asset differs: '+url)
 need(json.loads(get('/api/registration/v1/agent-native/readiness')).get('agentLoginEnabled') is True,'Existing registration readiness changed')
 print('GROWTH_SERVICE_VERIFIED; AUTH_DENIAL_AND_EXISTING_AGENT_READINESS_PASS; NO_REAL_RECORDS_OR_MESSAGES_CREATED',flush=True)
def main():
 os.umask(0o077)
 p=argparse.ArgumentParser();p.add_argument('mode',choices=['preflight','install','verify']);p.add_argument('--ref',required=True);a=p.parse_args()
 need(os.geteuid()==0 and re.fullmatch('[0-9a-f]{40}',a.ref),'Root and pinned commit required')
 src={}
 for name,(rel,sha) in PINS.items():
  b=run(['curl','--disable','--proto','=https','-fsS','--max-time','60',ROOT+a.ref+'/'+rel]);need(hashlib.sha256(b).hexdigest()==sha,'Source pin differs: '+name);src[name]=b
 if a.mode=='verify':verify(src);return
 need(run(['systemctl','is-active',BASE]).strip()==b'active','Existing native agent service not active')
 need(run(['systemctl','show',BASE,'-p','User','--value']).strip()==b'teyza_agent_native','Unexpected native agent user')
 need(json.loads(get('/api/registration/v1/agent-native/readiness')).get('agentLoginEnabled') is True,'Existing agent login unavailable')
 need(NODE.is_file() and SITE.is_dir(),'Expected runtime/site unavailable')
 old={LIVE:regular(LIVE),NG:regular(NG)}
 need(blob(old[LIVE][0])=='13c047da2fe0a16d6c3795fbbeb625c0770955e1','Live registration JS differs; stop for reconciliation')
 need(get('/js/agent-native-pilot-registration-evidence-v3.mjs')==old[LIVE][0],'Live registration alias differs')
 for x in (R,UNIT,SITE/'js/agent-growth.mjs',SITE/'assets/agent-growth.css'):need(not os.path.lexists(x),'Existing or partial growth installation: '+str(x))
 pid=run(['systemctl','show',BASE,'-p','MainPID','--value']).decode().strip()
 need(re.fullmatch('[1-9][0-9]*',pid),'Active PID missing')
 root=next((v.split(b'=',1)[1].decode() for v in (P('/proc')/pid/'environ').read_bytes().split(b'\0') if v.startswith(b'TEYZA_PG_MODULE_ROOT=')),None)
 need(root and re.fullmatch('/opt/teyza-staff-[A-Za-z0-9._/-]+',root) and (P(root)/'gateway.cjs').is_file(),'Existing pg module root not confirmed')
 need(run(DB,b"SELECT to_regprocedure('teyza_agent_assist.growth_request(text,text,jsonb)') IS NULL AND to_regclass('teyza_agent_assist.growth_assessments') IS NULL;").strip()==b't','Growth migration already present; review before retry')
 conf=old[NG][0].decode()
 need('limit_req zone=teyza_agent_native_125' in conf and 'location = /agent-registration.html {' in conf and 'agent-growth' not in conf,'Existing ingress anchor differs')
 conf+='''
# Teyza Business Growth — separate authenticated service
location = /api/registration/v1/agent-growth {
 if ($host != teyza.co.za) { return 403; }
 limit_except POST { deny all; }
 client_max_body_size 8k;
 limit_req zone=teyza_agent_native_125;
 access_log off;
 proxy_pass http://127.0.0.1:18429;
 proxy_set_header Host $host;
 proxy_set_header Authorization $http_authorization;
 proxy_set_header Origin $http_origin;
 proxy_connect_timeout 3s;
 proxy_read_timeout 15s;
 add_header Cache-Control "no-store" always;
}
location = /js/agent-growth.mjs {
 if ($host != teyza.co.za) { return 403; }
 limit_except GET { deny all; }
 types {} default_type "text/javascript"; alias /opt/teyza-agent-site-125/js/agent-growth.mjs;
 add_header Cache-Control "no-store" always;
 add_header X-Content-Type-Options nosniff always;
}
location = /assets/agent-growth.css {
 if ($host != teyza.co.za) { return 403; }
 limit_except GET { deny all; }
 types {} default_type "text/css"; alias /opt/teyza-agent-site-125/assets/agent-growth.css;
 add_header Cache-Control "no-store" always;
 add_header X-Content-Type-Options nosniff always;
}
'''
 unit=f'''[Unit]
Description=Teyza agent business growth assessment
After=postgresql.service network.target
[Service]
Type=simple
User=teyza_agent_native
Group=teyza_agent_native
WorkingDirectory={R}
Environment=TEYZA_PG_MODULE_ROOT={root}
ExecStart={NODE} {R}/growth-server.mjs
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0077
[Install]
WantedBy=multi-user.target
'''.encode()
 with tempfile.TemporaryDirectory() as d:
  stage=P(d)
  for k,b in src.items():(stage/k).write_bytes(b)
  for k in ('growth-server.mjs','growth-engine.mjs','agent-growth.mjs','registration.mjs'):run([NODE,'--check',stage/k])
  run([NODE,'--test',stage/'growth.test.mjs'])
 need(src['growth.sql'].count(b'\nCOMMIT;\n')==1,'Migration boundary differs')
 run(DB,src['growth.sql'].replace(b'\nCOMMIT;\n',b'\nROLLBACK;\n'))
 print('PASS: pinned source, existing registration, JS/rule/HTTP tests, rollback-only PostgreSQL schema and access checks',flush=True)
 if a.mode=='preflight':print('PREFLIGHT_ONLY_NO_PRODUCTION_CHANGE');return
 # Additive SQL retained if delivery fails, so an operator can review rather than automatically remove real data.
 backup=P(tempfile.mkdtemp(prefix='teyza-growth-',dir='/root'));print('Rollback backup:',backup,flush=True)
 for i,(file,(b,mode,gid)) in enumerate(old.items()):write(backup/str(i),b,0o600); 
 (backup/'manifest.json').write_text(json.dumps([{'file':str(k),'mode':v[1],'gid':v[2],'backup':str(i)} for i,(k,v) in enumerate(old.items())]))
 need(all(regular(k)==v for k,v in old.items()),'Live source changed during preflight')
 run(DB,src['growth.sql'])
 created=[]
 try:
  R.mkdir(mode=0o755);R.chmod(0o755)
  for k in ('growth-server.mjs','growth-engine.mjs'):write(R/k,src[k],0o644)
  for dest,k in ((SITE/'js/agent-growth.mjs','agent-growth.mjs'),(SITE/'assets/agent-growth.css','agent-growth.css'),(UNIT,None)):
   write(dest,src[k] if k else unit);created.append(dest)
  run(['systemctl','daemon-reload']);run(['systemctl','start',SERVICE])
  write(LIVE,src['registration.mjs'],old[LIVE][1],old[LIVE][2]);write(NG,conf.encode(),old[NG][1],old[NG][2])
  run(['nginx','-t']);run(['systemctl','reload','nginx'])
  for i in range(15):
   try:verify(src);break
   except Exception:
    if i==14:raise
    time.sleep(2)
  run(['systemctl','enable',SERVICE]);print('GROWTH_INSTALL_COMPLETE; RELEASE_GATE_CLOSED; ADD_APPROVED_PILOT_AGENTS_BEFORE_FIELD_USE')
 except BaseException:
  subprocess.run(['systemctl','disable','--now',SERVICE],capture_output=True)
  for file,(b,mode,gid) in old.items():write(file,b,mode,gid)
  for dest in created:dest.unlink(missing_ok=True)
  run(['systemctl','daemon-reload']);run(['nginx','-t']);run(['systemctl','reload','nginx'])
  print('PREVIOUS_REGISTRATION_AND_NGINX_RESTORED; ADDITIVE_SQL_RETAINED_FOR_REVIEW',flush=True);raise
if __name__=='__main__':
 try:main()
 except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True);raise SystemExit(1)
