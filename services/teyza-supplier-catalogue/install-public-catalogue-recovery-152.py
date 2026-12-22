#!/usr/bin/env python3
"""Add a read-only, fail-closed storefront route; do not alter live commerce."""
import argparse, json, os, pathlib, re, shutil, stat, subprocess, sys, tempfile, time
from pathlib import Path
CODE=Path('/opt/teyza-public-catalogue-151')
DATA=Path('/var/lib/teyza-public-catalogue-151')
POLICY=Path('/etc/teyza-public-catalogue-151.json')
ADMIN=Path('/opt/teyza-supplier-admin-145')
DB=Path('/var/lib/teyza-supplier-manager/catalogue.sqlite')
UNIT='teyza-public-catalogue-151'
NGINX=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
TYPES={
 'catalogue.cjs':'0bf83bb90b9949b8b5add23fb0703d9467cda6c5',
 'manager.cjs':'9e974b792db68779955d9dd11b9b4a56f187070a',
 'qualification.cjs':'9d03c76e1c1106bc961d7a2a136a225265682ad3',
 'commercial.cjs':'f9c12ebcc3c1d4b57e3855a912c659a76288f975'}
FILES={'public-catalogue-151.cjs':'87b95e2fc7ad7465828c0cb2a01c5d029af002b3','public-catalogue-151.test.cjs':'3a285c225e9f92f669e8e35dd56eadcedfc62911'}
EXISTING=['teyza-staff.service','teyza-supplier-manager.service','teyza-supplier-admin-145.socket','teyza-supplier-admin-145.service','teyza-cj-refresh-145.timer','teyza-service-projection-147.timer','teyza-finance-projection-150.timer']
ANCHOR=b'location = /business-growth.html '
ROUTES=b'''location = /api/supplier-catalogue-v1.json {
        alias /var/lib/teyza-public-catalogue-151/catalogue.json;
        default_type application/json;
        add_header Cache-Control "no-store" always;
        add_header X-Content-Type-Options nosniff always;
        limit_except GET { deny all; }
    }
    location ^~ /supplier-catalogue-images/ {
        alias /var/lib/teyza-public-catalogue-151/images/;
        autoindex off;
        disable_symlinks on;
        add_header X-Content-Type-Options nosniff always;
        limit_except GET { deny all; }
    }
    '''
def need(condition,message):
 if not condition:raise RuntimeError(message)
def run(args,timeout=60):
 p=subprocess.run(args,capture_output=True,timeout=timeout)
 need(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
 return p.stdout
def active():
 for u in EXISTING:need(run(['systemctl','is-active',u]).strip()==b'active','Existing service inactive: '+u)
def atomic(p,b,mode):
 fd,n=tempfile.mkstemp(dir=p.parent,prefix='.teyza-151-')
 try:
  with os.fdopen(fd,'wb') as f:f.write(b);f.flush();os.fsync(f.fileno());os.fchmod(f.fileno(),mode)
  os.replace(n,p)
 finally:
  if os.path.exists(n):os.unlink(n)
def trusted(p):
 s=p.lstat();need(stat.S_ISREG(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'Untrusted file: '+str(p))
def http(url):
 # Do not follow redirects or hide HTTP statuses behind curl exit 22.
 p=subprocess.run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','--proto','=https',
  '--silent','--show-error','--max-time','5','--max-filesize','4000000','--write-out','\n%{http_code}',url],
  capture_output=True,timeout=8)
 if p.returncode!=0:raise RuntimeError('Local HTTPS probe transport error (curl '+str(p.returncode)+')')
 body,sep,status=p.stdout.rpartition(b'\n')
 need(sep and re.fullmatch(b'[0-9]{3}',status),'Invalid HTTPS probe response')
 return int(status),body
def wait_http(url,expected=None,attempts=12,delay=1,probe=http,sleep=time.sleep):
 last='no response'
 for i in range(attempts):
  try:
   status,body=probe(url)
   last='HTTP '+str(status)
   if status==200:
    if expected is None:return body
    try:
     if json.loads(body)==expected:return body
     last+='; catalogue body did not match initial projection'
    except (ValueError,UnicodeError):last+='; body was not valid catalogue JSON'
  except (RuntimeError,subprocess.TimeoutExpired) as e:last=str(e)
  if i+1<attempts:sleep(delay)
 raise RuntimeError('HTTPS readiness failed for '+url.rsplit('/',1)[-1]+': '+last)
def main():
 os.umask(0o077)
 p=argparse.ArgumentParser();p.add_argument('mode',choices=['preflight','install']);p.add_argument('--ref',required=True);a=p.parse_args()
 need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and pinned commit required')
 node=shutil.which('node');need(node,'Node unavailable')
 run([node,'-e',"require('node:sqlite');if(+process.versions.node.split('.')[0]<22)process.exit(1)"])
 active();run(['nginx','-t']);site=NGINX.resolve(strict=True);trusted(site)
 need(str(site).startswith('/etc/nginx/'),'Unexpected nginx path')
 original=site.read_bytes();dump=run(['nginx','-T'])
 need(original.count(ANCHOR)==1 and dump.count(ANCHOR)==1 and b'location = /api/supplier-catalogue-v1.json' not in dump and b'/supplier-catalogue-images/' not in dump,'Nginx route anchor differs or route already exists')
 # Require a successful existing public business-growth route before touching nginx.
 wait_http('https://teyza.co.za/business-growth.html',attempts=2)
 svc=Path('/etc/systemd/system/'+UNIT+'.service');timer=Path('/etc/systemd/system/'+UNIT+'.timer')
 for f in [CODE,DATA,POLICY,svc,timer]:need(not os.path.lexists(f),'Installation path already exists: '+str(f))
 need(DB.is_file() and not DB.is_symlink(),'Catalogue database missing')
 with tempfile.TemporaryDirectory(prefix='teyza-public-151-') as tmp:
  t=Path(tmp)
  for n,h in TYPES.items():
   src=ADMIN/n;trusted(src);need(run(['git','hash-object',str(src)]).decode().strip()==h,'Existing module differs: '+n);shutil.copyfile(src,t/n)
  for n,h in FILES.items():
   run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','200000','-o',str(t/n),'https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+a.ref+'/services/teyza-supplier-catalogue/'+n])
   need(run(['git','hash-object',str(t/n)]).decode().strip()==h,'Pinned file mismatch: '+n)
  print(run([node,'--test',str(t/'public-catalogue-151.test.cjs')]).decode(),flush=True)
  # Exercise the installed read-only schema and policy without printing private data.
  run([node,'-e',"const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.argv[1],{readOnly:true});db.exec('PRAGMA query_only=ON');const Q=require(process.argv[2]);const C=require(process.argv[3]);C.current(db,Q.load(process.argv[4]));db.prepare('SELECT count(*) FROM products').get();db.close()",str(DB),str(t/'qualification.cjs'),str(t/'commercial.cjs'),str(ADMIN/'qualification-policy.json')])
  print('PREFLIGHT_PASSED; EXISTING SERVICES UNCHANGED; PUBLICATION DISABLED',flush=True)
  if a.mode=='preflight':return
  backup=Path(tempfile.mkdtemp(prefix='/root/teyza-public-151-backup-'));shutil.copy2(site,backup/'nginx.conf')
  mode=stat.S_IMODE(site.stat().st_mode)
  print('Rollback backup:',backup,flush=True)
  changed=False
  try:
   CODE.mkdir(mode=0o755);CODE.chmod(0o755)
   DATA.mkdir(mode=0o755);DATA.chmod(0o755)
   (DATA/'images').mkdir(mode=0o755);(DATA/'images').chmod(0o755)
   for n in [*TYPES,'public-catalogue-151.cjs']:atomic(CODE/n,(t/n).read_bytes(),0o644)
   atomic(POLICY,b'{"schema":1,"enabled":false,"entries":[]}\n',0o600)
   atomic(svc,('[Unit]\nDescription=Teyza public catalogue read-only projection\n[Service]\nType=oneshot\nUser=root\nUMask=0077\nExecStart='+node+' '+str(CODE/'public-catalogue-151.cjs')+'\nNoNewPrivileges=true\nPrivateTmp=true\nProtectSystem=strict\nProtectHome=true\nReadWritePaths='+str(DATA)+'\nInaccessiblePaths=-/var/lib/teyza-cj-pilot-144 -/var/lib/teyza-supplier-manager/dashboard.key\nRestrictAddressFamilies=AF_UNIX\nTimeoutStartSec=30\n').encode(),0o644)
   atomic(timer,b'[Unit]\nDescription=Refresh Teyza public catalogue every five minutes\n[Timer]\nOnBootSec=1min\nOnUnitActiveSec=5min\nAccuracySec=15s\n[Install]\nWantedBy=timers.target\n',0o644)
   run(['systemctl','daemon-reload']);run(['systemctl','start',UNIT+'.service'])
   snap=json.loads((DATA/'catalogue.json').read_text())
   need(snap['entries']==[] and snap['publicationAllowed'] is False and snap['orderable'] is False,'Unexpected initial public state')
   need(site.read_bytes()==original,'Concurrent nginx change')
   atomic(site,original.replace(ANCHOR,ROUTES+ANCHOR,1),mode);changed=True
   run(['nginx','-t']);run(['systemctl','reload','nginx'])
   wait_http('https://teyza.co.za/api/supplier-catalogue-v1.json',snap)
   wait_http('https://teyza.co.za/business-growth.html',attempts=2);active()
   run(['systemctl','enable','--now',UNIT+'.timer']);active()
   print('PUBLIC_CATALOGUE_151_INSTALLED_VIA_RECOVERY_152; EMPTY_UNTIL_EXPLICIT_APPROVAL; ORDERING_DISABLED',flush=True)
  except Exception:
   try:
    subprocess.run(['systemctl','disable','--now',UNIT+'.timer'],capture_output=True)
    subprocess.run(['systemctl','stop',UNIT+'.service'],capture_output=True)
    if changed:atomic(site,original,mode);run(['nginx','-t']);run(['systemctl','reload','nginx'])
    for f in (svc,timer,POLICY):f.unlink(missing_ok=True)
    for d in (CODE,DATA):
     if d.exists():shutil.rmtree(d)
    run(['systemctl','daemon-reload']);active();wait_http('https://teyza.co.za/business-growth.html')
    print('ROLLBACK_COMPLETE',file=sys.stderr)
   except Exception:print('ROLLBACK_REVIEW_REQUIRED; backup: '+str(backup),file=sys.stderr)
   raise
if __name__=='__main__':
 try:main()
 except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
