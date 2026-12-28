"""Install isolated market service and two narrowly scoped Admin hooks. Run with sudo."""
import os,re,shutil,tempfile,json,subprocess as sp,secrets,time,sys,stat
from pathlib import Path
root=Path('/opt/teyza-markets178')
here=Path(__file__).resolve().parent
ui=Path('/opt/teyza-staff-v72-email-411566186bb8da63/app-real-review.js')
api=Path('/opt/teyza-registration-live-services/services/teyza-vps-registration/real-evidence-admin.cjs')
key=Path('/etc/teyza-markets178.key')
unit=Path('/etc/systemd/system/teyza-markets178.service')
zone=Path('/etc/nginx/conf.d/00-teyza-markets178.conf')
service=unit.stem
review='teyza-public-review.service'
staff='teyza-staff.service'
node='/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node'
url='https://teyza.co.za/api/markets178/'
def run(*a):return sp.check_output(a,timeout=60).decode().strip()
def check(v,msg):
 if not v: raise RuntimeError(msg)
def safe(p):
 check(p.resolve()==p and p.is_file() and p.stat().st_uid==0 and not p.stat().st_mode&0o022,'Unexpected system file: '+str(p))
def once(s,pattern,new):
 check(s.count(pattern)==1,'Review hook differs: '+pattern)
 return s.replace(pattern,new)
def integrate(js,backend):
 js=once(js,'function resetRealReview(){',"function resetRealReview(){\n document.getElementById('markets178')?.remove();")
 js=once(js,'organizeRealReviewWorkspace();','organizeRealReviewWorkspace();mountMarkets178();')+'\n'+(here/'panel.js').read_text()
 hook="if(!Buffer.isBuffer(tokenHash)||tokenHash.length!==32)throw fail(403);"
 return js,once(backend,hook,hook+'\n'+(here/'bridge.js').read_text())
def nginx_site():
 sites=[]
 for d in ['sites-enabled','conf.d']:
  for p in Path('/etc/nginx',d).glob('*'):
   if not p.is_file() or (d=='conf.d' and p.suffix!='.conf'):continue
   p=p.resolve()
   s=p.read_text()
   for block in re.finditer(r'(?ms)^\s*server\s*\{.*?(?=^\s*server\s*\{|\Z)',s):
    t=block.group()
    if not re.search(r'(?m)^\s*listen\s+[^;\n]*443\b',t):continue
    match=re.search(r'(?m)^\s*server_name\s+([^;]+);',t)
    if match and 'teyza.co.za' in match[1].split():sites.append((p,s,block.start()+match.end()))
 check(len(sites)==1,'Expected a single Teyza HTTPS site. No edits attempted.')
 return sites[0]
def put(p,data,mode=0o644,gid=0):
 with tempfile.NamedTemporaryFile(dir=p.parent,delete=False) as f:
  f.write(data);os.fchown(f.fileno(),0,gid);os.fchmod(f.fileno(),mode)
 os.replace(f.name,p)
def rollback(b):
 safe(b/'manifest.json')
 for row in json.loads((b/'manifest.json').read_text()):
  path=Path(row[0])
  if len(row)==1:path.unlink(missing_ok=True)
  else:put(path,(b/row[1]).read_bytes(),row[2],row[3])
 run('systemctl','daemon-reload')
 run('nginx','-t');run('systemctl','reload','nginx')
 run('systemctl','restart',review,staff)
def install():
 os.umask(0o077)
 check(os.geteuid()==0,'sudo required')
 if len(sys.argv)==3 and sys.argv[1]=='rollback':
  run('systemctl','disable','--now',service)
  rollback(Path(sys.argv[2]));return
 check(not any(x.exists() for x in (key,unit,zone)),'Existing installation detected')
 run('systemctl','is-active',review);run('systemctl','is-active',staff)
 run('nginx','-t')
 site,s,index=nginx_site()
 for p in [site,ui,api]:safe(p)
 js,backend=integrate(ui.read_text(),api.read_text())
 run('python3','-m','py_compile',here/'markets.py')
 with tempfile.TemporaryDirectory() as tmp:
  for name,src in [('ui.js',js),('review.cjs',backend)]:
   p=Path(tmp)/name;p.write_text(src);run(node,'--check',p)
 pid=run('systemctl','show','-p','MainPID','--value',review)
 gid=int(re.search(r'(?m)^Gid:\s+(\d+)',Path('/proc',pid,'status').read_text())[1])
 check(gid>0,'Cannot isolate review key')
 conf="""
    location ^~ /api/markets178/ {
        client_max_body_size 2k;
        limit_req zone=markets178 burst=25 nodelay;
        limit_req_status 429;
        proxy_pass http://127.0.0.1:18798;
        proxy_set_header X-Markets-Key "";
        proxy_read_timeout 12s;
    }
"""
 root.mkdir(exist_ok=True)
 check(root.resolve()==root and root.stat().st_uid==0 and not root.stat().st_mode&0o022,'Unsafe target')
 root.chmod(0o755)
 for name in ('markets.py','countries.json','install.py'):put(root/name,(here/name).read_bytes())
 backup=Path(tempfile.mkdtemp(dir='/root',prefix='teyza178-'))
 manifest=[]
 for p in (ui,api,site,key,unit,zone):
  if p.exists():
   name=str(len(manifest));(backup/name).write_bytes(p.read_bytes())
   manifest.append([str(p),name,stat.S_IMODE(p.stat().st_mode),p.stat().st_gid])
  else:manifest.append([str(p)])
 (backup/'manifest.json').write_text(json.dumps(manifest))
 print('Rollback: sudo python3',root/'install.py','rollback',backup,flush=True)
 try:
  put(key,secrets.token_hex(32).encode(),0o640,gid)
  put(unit,b"""[Unit]
Description=Teyza market demand
After=network-online.target
[Service]
DynamicUser=true
StateDirectory=teyza-markets178
StateDirectoryMode=0700
LoadCredential=market.key:/etc/teyza-markets178.key
ExecStart=/usr/bin/python3 -I -B /opt/teyza-markets178/markets.py
Restart=on-failure
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
NoNewPrivileges=true
MemoryMax=256M
TasksMax=56
[Install]
WantedBy=multi-user.target
""")
  run('systemctl','daemon-reload');run('systemctl','enable','--now',service)
  for i in range(35):
   time.sleep(1)
   try:
    state=json.loads(run('curl','-fsS','--max-time','3','http://127.0.0.1:18798/api/markets178/health'))
    if state['products']>0 and 'BWP' in state['currencies']:break
   except Exception:pass
  else:raise RuntimeError('Catalogue or rate source unavailable')
  put(zone,b'limit_req_zone $binary_remote_addr zone=markets178:2m rate=5r/s;\n')
  for p,text in [(site,s[:index]+conf+s[index:]),(ui,js),(api,backend)]:
   put(p,text.encode(),stat.S_IMODE(p.stat().st_mode),p.stat().st_gid)
  run('nginx','-t');run('systemctl','reload','nginx')
  run('systemctl','restart',review,staff)
  time.sleep(3)
  for name in [service,review,staff]:run('systemctl','is-active',name)
  for code in ['ZA','BW']:
   x=json.loads(run('curl','--disable','-fsS','--max-time','12','-H','Content-Type: application/json','-d',json.dumps(dict(country=code)),url+'country'))
   check(x.get('ok') and x['checkout']==(code=='ZA'),'Country policy check failed')
   print(x)
  check('mountMarkets178' in run('curl','-fsS','https://admin.teyza.co.za/admin/staff-v72-real-review.js'),'Admin asset unavailable')
  print('Market service active.',state,'Verify Admin with an authenticated full administrator.')
 except BaseException:
  sp.run(['systemctl','disable','--now',service],check=False)
  rollback(backup);raise
if __name__=='__main__':install()
