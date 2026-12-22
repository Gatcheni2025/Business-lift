#!/usr/bin/env python3
"""Private business correction queue. No canonical or payment writes."""
import argparse,os,re,runpy,shutil,stat,subprocess,tempfile,time,sys,json
from pathlib import Path
BASE='bcd3c15ac5e13f90574fb8903f1e8ebf72ad8f05'
HELPER='c1634d1396de69def21b0655ca4f90b844ea4678'
FILES={'business-corrections.cjs': '8f3bcefdd26cf4e80a74515d6053807864b4733b', 'business-corrections.test.cjs': '55cfad3266462f75cd94e0aa50463b3ad8fa461d', 'export-corrections-154.py': '794e1089046d4c38ee1501a8c85416807924a119', 'admin-operations.cjs': 'ae20ea4d824b7f94dcca087aa14ca6866a1840c1', 'admin-client.cjs': '20412399d565c9ef7b3e0092200471840def0bfd', 'admin-ui.js': 'dfbc947522020a10fcb3d6d509b808621b32f87c'}
DEPS={'commercial.cjs': 'f9c12ebcc3c1d4b57e3855a912c659a76288f975', 'commercial.test.cjs': 'bc3bbcb10231fd89492598db12ed175b071709a2', 'catalogue.cjs': '0bf83bb90b9949b8b5add23fb0703d9467cda6c5', 'catalogue.test.cjs': '4aeb7986790a37b5cd4ce056966bdd3db070c61b', 'manager.cjs': '9e974b792db68779955d9dd11b9b4a56f187070a', 'manager-server.cjs': 'd1f337ced00562ce3595b58e1b86d11536f6fdd4', 'manager.test.cjs': '386ebf5dcb2f00c11abf72ef06e9eff5227172d7', 'qualification.cjs': '9d03c76e1c1106bc961d7a2a136a225265682ad3', 'qualification.test.cjs': '37da8ee5dfa516b88703934c653116ee969a73ee', 'service-providers.cjs': 'b2f5060edd1c3189fa50b37826b2e5213b3e274b', 'service-providers.test.cjs': 'dbf081ab5127d27af14d07ade2df584bab511d3b', 'admin-operations.test.cjs': 'eeb63f506821275f3f88f412d23d1b9ec9a137e0', 'admin-ui-148.test.cjs': '477984c43f077d51a9092f9fbc42e4ea722372c7', 'launch-readiness.cjs': '5507d7667c2e46e045a0185ac30c15109c4f89af', 'launch-readiness.test.cjs': '5f3092aee7666dd4916fae9b9412cb26367ae089'}
def need(v,m):
 if not v:raise RuntimeError(m)
def run(a,timeout=60):
 p=subprocess.run(a,capture_output=True,timeout=timeout)
 need(p.returncode==0,a[0]+' failed: '+str(p.returncode));return p.stdout
def out(a):return run(a).decode().strip()
def download(ref,name,p,pin):
 run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','200000','-o',str(p),'https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/services/teyza-supplier-catalogue/'+name])
 need(out(['git','hash-object',str(p)])==pin,'Pinned source mismatch: '+name)
def main():
 os.umask(0o077);p=argparse.ArgumentParser();p.add_argument('mode',choices=['preflight','install']);p.add_argument('--ref',required=True);a=p.parse_args()
 need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and pinned ref required')
 with tempfile.TemporaryDirectory(prefix='teyza-corrections-154-') as t:
  stage=Path(t)
  download(HELPER,'install-admin-145.py',stage/'helper.py','0d5b0f40216a248a0293a54bd647b3b85fa28317');download(BASE,'admin-ui.js',stage/'old.js','aef690470075533f4a110ee373ba5b453114d1b2')
  for n,pin in {**FILES,**DEPS}.items():download(a.ref,n,stage/n,pin)
  h=runpy.run_path(str(stage/'helper.py'));gateway,asset,script=h['assets']();protected=h['protected'];atom=h['atom']
  code=h['CODE'];ops=code/'admin-operations.cjs';client=gateway.parent/'supplier-admin-145-client.cjs';engine=code/'business-corrections.cjs';exporter=code/'export-corrections-154.py';directory=Path('/var/lib/teyza-business-corrections-154');unit='teyza-business-corrections-154';service=Path('/etc/systemd/system/'+unit+'.service');timer=Path('/etc/systemd/system/'+unit+'.timer')
  for f in [ops,client]:protected(f)
  need(not any(os.path.lexists(f) for f in [engine,exporter,directory,service,timer]),'Correction projection already present; inspect instead')
  need(out(['git','hash-object',str(ops)])=='85a8753f28ee3c094966df09686fc66a99d978f2','Existing operations must match Build 150')
  need(out(['git','hash-object',str(client)])=='2b5668d69e5605f44b2309bd640623f54a947c8b','Existing client differs')
  for n in ['catalogue.cjs','manager.cjs','qualification.cjs','service-providers.cjs','commercial.cjs','launch-readiness.cjs']:
   f=code/n;protected(f);need(out(['git','hash-object',str(f)])==DEPS[n],'Existing module differs: '+n)
  old={f:f.read_bytes() for f in [ops,client,gateway,asset]};suffix=(stage/'old.js').read_bytes()
  need(old[asset].endswith(suffix+b'\n') and old[asset].count(suffix)==1,'Build 150 Admin must be installed first')
  actions=['correction-list','correction-add','correction-review'];oldanchor=b"'/admin/supplier-catalogue/launch-readiness'].includes(req.url)"
  need(old[gateway].count(oldanchor)==1,'Gateway route anchor differs')
  replacement=("'"+"/admin/supplier-catalogue/launch-readiness"+"',"+",".join("'"+"/admin/supplier-catalogue/"+x+"'" for x in actions)+"].includes(req.url)").encode()
  new={ops:(stage/'admin-operations.cjs').read_bytes(),client:(stage/'admin-client.cjs').read_bytes(),gateway:old[gateway].replace(oldanchor,replacement,1),asset:old[asset][:-(len(suffix)+1)]+(stage/'admin-ui.js').read_bytes()+b'\n'}
  node=out(['which','node'])
  for i,b in enumerate(new.values()):
   f=stage/('check'+str(i)+'.js');f.write_bytes(b);run([node,'--check',str(f)])
  results=run([node,'--test',*[str(stage/n) for n in {**FILES,**DEPS} if n.endswith('.test.cjs')]])
  print('\n'.join(results.decode().splitlines()[-8:]),flush=True)
  units=['teyza-staff.service','teyza-supplier-manager.service','teyza-supplier-admin-145.socket','teyza-supplier-admin-145.service','teyza-cj-refresh-145.timer','teyza-service-projection-147.timer','teyza-finance-projection-150.timer','teyza-public-catalogue-151.timer']
  before=h['baseline'](script)
  def verify(active_actions):
   for u in units:need(out(['systemctl','is-active',u])=='active','Existing service unavailable: '+u)
   need(h['baseline'](script)==before,'Device/session gate differs')
   for action in ['summary','list','bulk-review','services','service-add','service-review','preview','commercial-policy','commercial-save','commercial-estimate','launch-readiness']+active_actions:need(h['status']('/admin/supplier-catalogue/'+action,True) in ('401','403'),'Unauthenticated route not denied')
  def private(action):
   return json.loads(run(['runuser','-u',h['ROLE'],'--','curl','--disable','-fsS','--max-time','10','--unix-socket',h['SOCKET'],'-H','Content-Type: application/json','--data',json.dumps({'actor':'0'*64,'action':action,'input':{}}),'http://localhost/operations']))
  verify([]);need(private('summary').get('publicationAllowed') is False,'Private boundary differs')
  python=out(['which','python3']);print(out([python,str(stage/'export-corrections-154.py'),'inspect']),flush=True)
  print('PREFLIGHT_PASSED; READ_ONLY_CANONICAL; NO LIVE PAYMENT OR POLICY CHANGES',flush=True)
  if a.mode=='preflight':return
  backup=Path(tempfile.mkdtemp(prefix='/root/teyza-corrections-154-backup-'))
  for f in old:shutil.copy2(f,backup/f.name)
  print('Private rollback backup:',backup,flush=True)
  need(all(f.read_bytes()==b for f,b in old.items()),'Concurrent source change')
  modes={f:stat.S_IMODE(f.stat().st_mode) for f in old}
  try:
   import grp
   gid=grp.getgrnam(h['MANAGER']).gr_gid;directory.mkdir(mode=0o750);os.chown(directory,0,gid);directory.chmod(0o750)
   atom(engine,(stage/'business-corrections.cjs').read_bytes(),0o644);atom(exporter,(stage/'export-corrections-154.py').read_bytes(),0o644)
   atom(service,('[Unit]\nDescription=Teyza private business correction read-only projection\n[Service]\nType=oneshot\nUser=root\nUMask=0077\nExecStart='+python+' '+str(exporter)+' export\nTimeoutStartSec=45\nNoNewPrivileges=true\nProtectSystem=strict\nProtectHome=true\nPrivateTmp=true\nReadWritePaths='+str(directory)+'\n').encode(),0o644)
   atom(timer,('[Unit]\nDescription=Teyza business correction metadata refresh\n[Timer]\nOnBootSec=2min\nOnUnitActiveSec=10min\nAccuracySec=30s\nUnit='+unit+'.service\n[Install]\nWantedBy=timers.target\n').encode(),0o644)
   run(['systemctl','daemon-reload']);run(['systemctl','start',unit+'.service'])
   need(out(['systemctl','show',unit+'.service','-p','Result','--value'])=='success','Business projection failed')
   atom(ops,new[ops],modes[ops]);run(['systemctl','restart',h['UNIT']+'.service'])
   r=private('correction-list');need(r.get('available') is True and r.get('canonicalChanged') is False and r.get('paymentChanged') is False and r.get('membershipChanged') is False,'Private correction boundary differs')
   for f in [client,gateway,asset]:need(f.read_bytes()==old[f],'Concurrent Admin change');atom(f,new[f],modes[f])
   run(['systemctl','restart',h['STAFF_UNIT']])
   for _ in range(25):
    try:verify(actions);need(private('correction-list').get('available') is True,'Business snapshot unavailable');break
    except Exception:time.sleep(1)
   else:raise RuntimeError('Post-install health check failed')
   run(['systemctl','enable','--now',unit+'.timer']);need(out(['systemctl','is-active',unit+'.timer'])=='active','Business correction timer unavailable')
   print(json.dumps({k:r[k] for k in ["available","total","canonicalChanged","membershipChanged","paymentChanged","publicationChanged"]}))
   print('CORRECTIONS_154_INSTALLED; PRIVATE_REVIEW_QUEUE; CANONICAL_APPLY_DISABLED; AUTHORIZED_BROWSER_TEST_PENDING')
  except Exception:
   try:
    for f,b in old.items():atom(f,b,modes[f])
    subprocess.run(['systemctl','disable','--now',unit+'.timer'],capture_output=True);subprocess.run(['systemctl','stop',unit+'.service'],capture_output=True)
    for f in [engine,exporter,service,timer]:f.unlink(missing_ok=True)
    run(['systemctl','daemon-reload']);run(['systemctl','restart',h['UNIT']+'.service']);run(['systemctl','restart',h['STAFF_UNIT']]);verify([]);print('ROLLBACK_ATTEMPTED; PRIVATE SNAPSHOT DIRECTORY MAY REMAIN',file=sys.stderr)
   except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
   raise
if __name__=='__main__':
 try:main()
 except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
