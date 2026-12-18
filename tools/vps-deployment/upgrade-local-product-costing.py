#!/usr/bin/env python3
"""Upgrade the existing Teyza Local service and active advertising script.
Use an exact commit and verify this installer before running as root.
No customer payments, account edits, changes to permissions or service secrets.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import time

ROOT=Path('/opt/teyza-local')
SERVICE='teyza-local.service'
DB=['runuser','-u','postgres','--','psql','-X','-Atq','-w','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-']
URL='https://teyza.co.za/js/business-growth.mjs?v=3'
OLD_ACTION='315327557aef9133131216fcc6fb1857ddd927f2b9efd15463f969f72ff25f83'
WEB={
 'business-growth.mjs':'e4b7bead5e4c3a91ffcfb64932a9c1d99139592edfbc417285078ff429abf1bf',
 'business-growth-v3.mjs':'3f2385d2d11c6a9a948adbb1c8bbc457b45fcf226217515dcd5634ab2ac61c00',
}
PINS={'services/teyza-vps-registration/benefits/actions-product-costing.cjs': 'a1d33d221ec05128abda21f93db19903ea004865f30f86075c0e3289e7379f02', 'services/teyza-vps-registration/benefits/product-costing.sql': 'e9c460baa273dc9f4ee7925b4a54e53b216359718c527472b19d35265124beb0', 'web/app-first/public/js/business-growth.mjs': 'e976b70c2b452d91883506c6e2b3e5ed7b0a96e725e493c66145d1408a1a2575', 'web/app-first/public/js/business-growth-v3.mjs': '179644641a0443ced81f947031c0ae7d081c45bd5cd029fe6b51691d96eb363e'}
def require(v,m):
 if not v:raise RuntimeError(m)
def run(*args,data=None):
 r=subprocess.run(args,input=data,capture_output=True,timeout=90)
 require(r.returncode==0,'Command failed: '+str(args[0]))
 return r.stdout
def digest(b):return hashlib.sha256(b).hexdigest()
def trusted(p):
 p=p.resolve(strict=True)
 for x in (p,*p.parents):
  st=x.stat()
  require(st.st_uid==0 and not st.st_mode&0o022,'Unexpected writable service path: '+str(x))
 return p
def fetch(ref,path):
 d=run('curl','--disable','--proto','=https','-fsS','--max-time','60','--max-filesize','300000','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/'+path)
 require(digest(d)==PINS[path],'Checksum mismatch: '+path)
 return d
def website():
 return run('curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-fsS','--max-time','15','--max-filesize','300000',URL)
def atomic(p,b):
 s=p.stat()
 fd,tmp=tempfile.mkstemp(dir=p.parent)
 try:
  with os.fdopen(fd,'wb') as f:
   os.fchown(f.fileno(),s.st_uid,s.st_gid);os.fchmod(f.fileno(),stat.S_IMODE(s.st_mode));f.write(b);f.flush();os.fsync(f.fileno())
  os.replace(tmp,p)
 finally:
  if os.path.exists(tmp):os.unlink(tmp)
def probe():
 for _ in range(12):
  try:
   h=run('curl','--disable','--noproxy','*','-fsS','--max-time','5','http://127.0.0.1:18813/local/health')
   require(b'"ok":true' in h and b'"chargesEnabled":false' in h,'Unexpected service health')
   code=run('curl','--disable','--noproxy','*','-sS','--max-time','5','-o','/dev/null','-w','%{http_code}','-H','Content-Type: application/json','-d','{}','http://127.0.0.1:18813/local/v1')
   require(code==b'401','Unsigned request must be rejected');return
  except RuntimeError:time.sleep(1)
 raise RuntimeError('Local service validation failed')
def find_web(original,override):
 if override:
  candidates=[Path(override)]
 else:
  # Derive candidates only from the active nginx document roots and aliases.
  config=run('nginx','-T').decode(errors='replace')
  roots={Path(x) for x in re.findall(r'(?m)^\s*(?:root|alias)\s+(/[^;\s{}]+)\s*;',config)}
  candidates=[]
  for root in roots:
   for name in WEB:
    candidates.extend([root/name,root/'js'/name])
   if root.suffix=='.mjs':candidates.append(root)
 found={}
 for p in candidates:
  if p.is_file() and p.stat().st_size<300000 and p.read_bytes()==original:found[str(p.resolve())]=p
 require(len(found)==1,'Could not uniquely identify the currently served advertising script. Supply --web-script with its nginx-mapped path.')
 return trusted(next(iter(found.values())))
def main():
 parser=argparse.ArgumentParser()
 parser.add_argument('ref')
 parser.add_argument('--install',action='store_true')
 parser.add_argument('--web-script')
 a=parser.parse_args()
 require(os.geteuid()==0,'Run with sudo on the Teyza VPS')
 require(re.fullmatch(r'[0-9a-f]{40}',a.ref),'Use an exact commit')
 actions=trusted(ROOT/'actions.cjs')
 require(digest(actions.read_bytes())==OLD_ACTION,'Existing Local actions differ from the supported v1 release')
 require(run('systemctl','is-active',SERVICE).strip()==b'active','Local service is inactive')
 original=website()
 old=next((n for n,h in WEB.items() if digest(original)==h),None)
 require(old is not None,'The active advertising script differs from the reviewed versions')
 web=find_web(original,a.web_script)
 prefix='services/teyza-vps-registration/benefits/'
 new=fetch(a.ref,prefix+'actions-product-costing.cjs')
 sql=fetch(a.ref,prefix+'product-costing.sql')
 js=fetch(a.ref,'web/app-first/public/js/'+old)
 require(sql.strip().endswith(b'COMMIT;'),'Missing transaction boundary')
 run('node','--check','-',data=new)
 # mjs syntax check using a temporary file, not executing it.
 with tempfile.TemporaryDirectory() as work:
  script=Path(work)/'ad.mjs';script.write_bytes(js);run('node','--check',str(script))
 # PostgreSQL migration is additive. Dry run checks the actual role before rolling back.
 dry=sql.strip()[:-7]+b"SET LOCAL ROLE teyza_local_api; SELECT count(*) FROM tz_local.sourcing_products; ROLLBACK;"
 run(*DB,data=dry)
 probe()
 print('Preflight passed: original Local and advertising versions matched; private cost migration rolled back.')
 if not a.install:return
 backup=Path(tempfile.mkdtemp(prefix='teyza-product-costing-',dir='/root'))
 (backup/'actions.cjs').write_bytes(actions.read_bytes())
 (backup/'business-growth.mjs').write_bytes(original)
 print('Private backup:',backup)
 # The database table is retained on failure to keep newly entered data safe.
 require(digest(actions.read_bytes())==OLD_ACTION and website()==original and web.read_bytes()==original,'Active files changed since preflight')
 run(*DB,data=sql)
 try:
  atomic(actions,new);run('systemctl','restart',SERVICE);probe()
  atomic(web,js)
  require(website()==js,'New advertising script is not the live response')
 except BaseException:
  atomic(web,original);atomic(actions,(backup/'actions.cjs').read_bytes());run('systemctl','restart',SERVICE);probe()
  print('Restored service files. The private costing table was retained for recovery.')
  raise
 print('Installed private product costing and catalogue advert selection. No account or payment changed.')
if __name__=='__main__':
 try:main()
 except (RuntimeError, OSError, subprocess.SubprocessError) as e:raise SystemExit('STOPPED: '+str(e))
