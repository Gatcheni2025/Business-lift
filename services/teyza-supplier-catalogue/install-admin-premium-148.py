#!/usr/bin/env python3
"""Presentation-only Admin upgrade, exact existing source gates and rollback."""
import argparse,hashlib,os,re,runpy,shutil,stat,subprocess,tempfile,time,sys
from pathlib import Path
from html.parser import HTMLParser
BASE='239f871c0853672311cde1de5f3a099553507bbd'
HELPER='c1634d1396de69def21b0655ca4f90b844ea4678'
FILES={'admin-ui.js':'0989c63c7d286e26641a0cb125f1b9615990b167','admin-premium-148.css':'db5a593dae885254bbaecb1f6f6284dccc78358e','admin-ui-148.test.cjs':'477984c43f077d51a9092f9fbc42e4ea722372c7'}
def need(v,m):
 if not v:raise RuntimeError(m)
def run(a,timeout=60):
 p=subprocess.run(a,capture_output=True,timeout=timeout)
 need(p.returncode==0,a[0]+' failed: '+str(p.returncode));return p.stdout
def out(a):return run(a).decode().strip()
def download(ref,name,path,pin):
 run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','200000','-o',str(path),'https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/services/teyza-supplier-catalogue/'+name])
 need(out(['git','hash-object',str(path)])==pin,'Pinned file mismatch: '+name)
class Styles(HTMLParser):
 def __init__(self):super().__init__();self.urls=[]
 def handle_starttag(self,tag,attrs):
  a=dict(attrs)
  if tag=='link' and 'stylesheet' in a.get('rel','').split():self.urls.append(a.get('href',''))
def main():
 os.umask(0o077)
 p=argparse.ArgumentParser();p.add_argument('mode',choices=['preflight','install']);p.add_argument('--ref',required=True);a=p.parse_args()
 need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and immutable ref required')
 with tempfile.TemporaryDirectory(prefix='teyza-admin-premium-148-') as t:
  stage=Path(t)
  download(HELPER,'install-admin-145.py',stage/'helper.py','0d5b0f40216a248a0293a54bd647b3b85fa28317')
  download(BASE,'admin-ui.js',stage/'old.js','5a5d712ab5294211d13b4a8318bfcce5d6488750')
  for n,pin in FILES.items():download(a.ref,n,stage/n,pin)
  h=runpy.run_path(str(stage/'helper.py'));gateway,asset,script=h['assets']();protected=h['protected'];atom=h['atom']
  root=gateway.parent;index=root/'index.html';protected(index)
  html=index.read_bytes();g=gateway.read_bytes();old=asset.read_bytes();suffix=(stage/'old.js').read_bytes()
  need(old.endswith(suffix+b'\n') and old.count(suffix)==1,'Installed supplier UI must match Build 147 exactly')
  styles=Styles();styles.feed(html.decode())
  href='/admin/staff-business-review-110.css'
  need(styles.urls.count(href)==1,'Expected active Admin stylesheet missing')
  matches=re.findall(r"['\"]"+re.escape(href)+r"['\"]\s*:\s*\[\s*['\"]([a-zA-Z0-9_.-]+\.css)['\"]",g.decode())
  need(len(matches)==1,'Admin stylesheet mapping differs; no files changed')
  css=root/matches[0];protected(css);oldcss=css.read_bytes()
  need(b'TEYZA_ADMIN_PREMIUM_148' not in oldcss,'Premium stylesheet already present')
  newjs=old[:-(len(suffix)+1)]+(stage/'admin-ui.js').read_bytes()+b'\n'
  newcss=oldcss+b'\n'+(stage/'admin-premium-148.css').read_bytes()+b'\n'
  check=stage/'full.js';check.write_bytes(newjs)
  node=out(['which','node']);run([node,'--check',str(check)])
  print(run([node,'--test',str(stage/'admin-ui-148.test.cjs')]).decode(),flush=True)
  units=['teyza-staff.service','teyza-supplier-manager.service','teyza-supplier-admin-145.socket','teyza-supplier-admin-145.service','teyza-cj-refresh-145.timer','teyza-service-projection-147.timer']
  def verify():
   for u in units:need(out(['systemctl','is-active',u])=='active','Existing service unavailable: '+u)
   need(h['baseline'](script)==before,'Existing device/session gate differs')
   for action in ['summary','list','bulk-review','services','service-add','service-review','preview']:
    need(h['status']('/admin/supplier-catalogue/'+action,True) in ('401','403'),'Unauthenticated route not denied')
   need(gateway.read_bytes()==g and index.read_bytes()==html,'Unexpected Admin gateway/index change')
  before=h['baseline'](script);verify()
  print('Admin script:',asset.name,'Stylesheet:',css.name,flush=True)
  print('Current JS SHA256:',hashlib.sha256(old).hexdigest(),flush=True)
  print('Current CSS SHA256:',hashlib.sha256(oldcss).hexdigest(),flush=True)
  print('PREFLIGHT_PASSED; UI_ONLY; NO_PRODUCTION_CHANGE',flush=True)
  if a.mode=='preflight':return
  backup=Path(tempfile.mkdtemp(prefix='/root/teyza-admin-premium-148-backup-'))
  for f in [asset,css]:shutil.copy2(f,backup/f.name)
  print('Private rollback backup:',backup,flush=True)
  need(asset.read_bytes()==old and css.read_bytes()==oldcss and gateway.read_bytes()==g and index.read_bytes()==html,'Concurrent source change')
  am=stat.S_IMODE(asset.stat().st_mode);cm=stat.S_IMODE(css.stat().st_mode)
  try:
   atom(css,newcss,cm);atom(asset,newjs,am);run(['systemctl','restart',h['STAFF_UNIT']])
   for _ in range(25):
    try:
     verify();need(asset.read_bytes()==newjs and css.read_bytes()==newcss,'New assets differ');break
    except Exception:time.sleep(1)
   else:raise RuntimeError('Post-install gates or service health differ')
   print('ADMIN_PREMIUM_148_INSTALLED; AUTHORIZED_BROWSER_TEST_PENDING; NO_PUBLICATION_OR_PAYMENT_CHANGE',flush=True)
  except Exception:
   try:
    atom(asset,old,am);atom(css,oldcss,cm);run(['systemctl','restart',h['STAFF_UNIT']]);print('ROLLBACK_ATTEMPTED; VERIFY ADMIN HEALTH',file=sys.stderr)
   except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
   raise
if __name__=='__main__':
 try:main()
 except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
