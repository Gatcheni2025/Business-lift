#!/usr/bin/env python3
"""Add private canonical service-provider review, without replacing registration or checkout."""
import argparse,json,os,re,runpy,shutil,stat,subprocess,tempfile,time,sys
from pathlib import Path
BASE='e8f2e52d7fa47e7922a63067ab70f5776d2172b4'
ORIGIN='c1634d1396de69def21b0655ca4f90b844ea4678'
FILES={
 'service-providers.cjs':'b2f5060edd1c3189fa50b37826b2e5213b3e274b',
 'export-providers-147.py':'5cb13cddab134ea55e1859093f91960f05a3550f',
 'admin-operations.cjs':'c025c837b79c026852c343f2b5da461c7ba5b2f6',
 'admin-ui.js':'5a5d712ab5294211d13b4a8318bfcce5d6488750',
 'service-providers.test.cjs':'dbf081ab5127d27af14d07ade2df584bab511d3b',
 'qualification.cjs':'9d03c76e1c1106bc961d7a2a136a225265682ad3',
 'qualification.test.cjs':'37da8ee5dfa516b88703934c653116ee969a73ee',
 'admin-operations.test.cjs':'eeb63f506821275f3f88f412d23d1b9ec9a137e0',
 'admin-client.cjs':'cd64afbcf2bc092b2b7a12f3fd76d52038103916',
 'catalogue.cjs':'0bf83bb90b9949b8b5add23fb0703d9467cda6c5',
 'catalogue.test.cjs':'4aeb7986790a37b5cd4ce056966bdd3db070c61b',
 'manager.cjs':'9e974b792db68779955d9dd11b9b4a56f187070a',
 'manager-server.cjs':'d1f337ced00562ce3595b58e1b86d11536f6fdd4',
 'manager.test.cjs':'386ebf5dcb2f00c11abf72ef06e9eff5227172d7'}
def need(v,m):
 if not v:raise RuntimeError(m)
def run(a,timeout=60):
 p=subprocess.run(a,capture_output=True,timeout=timeout)
 need(p.returncode==0,a[0]+' failed: '+str(p.returncode));return p.stdout
def out(a):return run(a).decode().strip()
def download(ref,name,p,pin):
 run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','200000','-o',str(p),'https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/services/teyza-supplier-catalogue/'+name])
 need(out(['git','hash-object',str(p)])==pin,'Source pin mismatch: '+name)
def main():
 os.umask(0o077)
 cli=argparse.ArgumentParser();cli.add_argument('mode',choices=['preflight','install']);cli.add_argument('--ref',required=True);a=cli.parse_args()
 need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and immutable ref required')
 with tempfile.TemporaryDirectory(prefix='teyza-provider-147-') as temp:
  stage=Path(temp)
  old=stage/'old-ui.js';helper=stage/'installer145.py'
  download(BASE,'admin-ui.js',old,'55fc0d958fa943ab464f19bb7908e8f9c98df985')
  download(ORIGIN,'install-admin-145.py',helper,'0d5b0f40216a248a0293a54bd647b3b85fa28317')
  h=runpy.run_path(str(helper));gateway,asset,script=h['assets']();baseline=h['baseline'];status=h['status'];protected=h['protected'];atom=h['atom']
  code=h['CODE'];operation=code/'admin-operations.cjs';newmod=code/'service-providers.cjs';exporter=code/'export-providers-147.py'
  directory=Path('/var/lib/teyza-service-providers-147');unit='teyza-service-projection-147'
  service=Path('/etc/systemd/system/'+unit+'.service');timer=Path('/etc/systemd/system/'+unit+'.timer')
  for f in [operation,code/'manager.cjs',code/'catalogue.cjs',code/'qualification.cjs',code/'admin-socket.cjs',code/'qualification-policy.json']:protected(f)
  need(out(['git','hash-object',str(operation)])=='31352ce2c0ef026eb7c8fc336173e88992d9ee3b','Installed operations not 146')
  for n,pin in [('manager.cjs',FILES['manager.cjs']),('catalogue.cjs',FILES['catalogue.cjs']),('qualification.cjs',FILES['qualification.cjs']),('admin-socket.cjs','aa5c3aceae00dd05e8e5074d81627548786b5ecc')]:
   need(out(['git','hash-object',str(code/n)])==pin,'Installed dependency differs: '+n)
  need(not any(os.path.lexists(p) for p in [newmod,exporter,directory,service,timer]),'Service projection already present; inspect first')
  original=asset.read_bytes();old_ui=old.read_bytes();old_ops=operation.read_bytes();old_gateway=gateway.read_bytes()
  need(original.endswith(old_ui+b'\n') and original.count(old_ui)==1,'Current Admin UI suffix differs')
  for name,pin in FILES.items():download(a.ref,name,stage/name,pin)
  new_ui=original[:-(len(old_ui)+1)]+(stage/'admin-ui.js').read_bytes()+b'\n'
  check=stage/'patched.js';check.write_bytes(new_ui);node=out(['which','node']);python=out(['which','python3'])
  run([node,'--check',str(check)])
  tests=run([node,'--test',*[str(stage/n) for n in ['catalogue.test.cjs','manager.test.cjs','admin-operations.test.cjs','qualification.test.cjs','service-providers.test.cjs']]])
  print('PASS: 32 supplier and provider tests, Admin source anchors',flush=True)
  before=baseline(script)
  def private(action):
   r=json.loads(run(['runuser','-u',h['ROLE'],'--','curl','--disable','-fsS','--max-time','10','--unix-socket',h['SOCKET'],'-H','Content-Type: application/json','--data',json.dumps({'actor':'0'*64,'action':action,'input':{}}),'http://localhost/operations']))
   need(r.get('publicationAllowed') is False,'Private boundary differs');return r
  private('summary')
  for x in ['teyza-supplier-manager.service','teyza-cj-refresh-145.timer',h['UNIT']+'.socket']:need(out(['systemctl','is-active',x])=='active','Existing service unavailable')
  print(out([python,str(stage/'export-providers-147.py'),'inspect']),flush=True)
  print('PREFLIGHT_PASSED; CANONICAL_READ_ONLY; PUBLICATION_DISABLED',flush=True)
  if a.mode=='preflight':return
  backup=Path(tempfile.mkdtemp(prefix='/root/teyza-provider-147-backup-'));shutil.copy2(asset,backup/'admin-ui.js');shutil.copy2(operation,backup/operation.name)
  print('Private rollback backup:',backup,flush=True)
  need(asset.read_bytes()==original and operation.read_bytes()==old_ops and gateway.read_bytes()==old_gateway,'Concurrent source change')
  mode=stat.S_IMODE(asset.stat().st_mode);opmode=stat.S_IMODE(operation.stat().st_mode)
  try:
   import grp
   gid=grp.getgrnam(h['MANAGER']).gr_gid;directory.mkdir(mode=0o750);os.chown(directory,0,gid);directory.chmod(0o750)
   atom(newmod,(stage/'service-providers.cjs').read_bytes(),0o644);atom(exporter,(stage/'export-providers-147.py').read_bytes(),0o644)
   atom(service,('[Unit]\nDescription=Teyza approved service listing read-only projection\n[Service]\nType=oneshot\nUser=root\nUMask=0077\nExecStart='+python+' '+str(exporter)+' export\nTimeoutStartSec=45\nNoNewPrivileges=true\nProtectSystem=strict\nProtectHome=true\nPrivateTmp=true\nReadWritePaths='+str(directory)+'\n').encode(),0o644)
   atom(timer,('[Unit]\nDescription=Teyza approved service listing refresh\n[Timer]\nOnBootSec=2min\nOnUnitActiveSec=10min\nAccuracySec=30s\nUnit='+unit+'.service\n[Install]\nWantedBy=timers.target\n').encode(),0o644)
   run(['systemctl','daemon-reload']);run(['systemctl','start',unit+'.service'])
   need(out(['systemctl','show',unit+'.service','-p','Result','--value'])=='success','Canonical projection failed')
   atom(operation,(stage/'admin-operations.cjs').read_bytes(),opmode);run(['systemctl','restart',h['UNIT']+'.service'])
   r=private('services');need(r.get('bookable') is False and r.get('canonical',{}).get('state')=='available','Private canonical provider read not available')
   need(asset.read_bytes()==original and gateway.read_bytes()==old_gateway,'Concurrent Admin change')
   atom(asset,new_ui,mode);run(['systemctl','restart',h['STAFF_UNIT']])
   for _ in range(25):
    try:
     need(baseline(script)==before and gateway.read_bytes()==old_gateway,'Existing Admin gates or gateway changed')
     for action in ['summary','list','bulk-review','services','service-add','service-review','preview']:need(status('/admin/supplier-catalogue/'+action,True) in ('401','403'),'Unauthenticated route not denied')
     need(private('services').get('canonical',{}).get('state')=='available','Provider snapshot unavailable')
     break
    except Exception:time.sleep(1)
   else:raise RuntimeError('Admin or provider validation incomplete')
   run(['systemctl','enable','--now',unit+'.timer'])
   need(out(['systemctl','is-active',unit+'.timer'])=='active','Projection timer unavailable')
   for x in ['teyza-supplier-manager.service','teyza-cj-refresh-145.timer',h['UNIT']+'.socket']:need(out(['systemctl','is-active',x])=='active','Existing service unavailable')
   r=private('services');print(json.dumps({'eligibleServiceBusinesses':r['canonical']['total'],'privateCandidates':len(r['entries']),'publicationAllowed':False,'bookable':False}))
   print('SERVICE_PROVIDER_147_INSTALLED; AUTHORIZED_BROWSER_TEST_PENDING; PUBLICATION_DISABLED')
  except Exception:
   try:
    atom(asset,original,mode);atom(operation,old_ops,opmode)
    subprocess.run(['systemctl','disable','--now',unit+'.timer'],capture_output=True)
    subprocess.run(['systemctl','stop',unit+'.service'],capture_output=True)
    for p in [newmod,exporter,service,timer]:p.unlink(missing_ok=True)
    run(['systemctl','daemon-reload']);run(['systemctl','restart',h['UNIT']+'.service']);run(['systemctl','restart',h['STAFF_UNIT']]);private('summary')
    print('ROLLBACK_ATTEMPTED; PRIVATE SNAPSHOT OR EMPTY DRAFT TABLE MAY REMAIN; VERIFY ADMIN HEALTH',file=sys.stderr)
   except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
   raise
if __name__=='__main__':
 try:main()
 except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
