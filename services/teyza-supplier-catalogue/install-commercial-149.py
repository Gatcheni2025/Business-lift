#!/usr/bin/env python3
"""Add private commercial configuration and estimates; preserve live payment agreements."""
import argparse,os,re,runpy,shutil,stat,subprocess,tempfile,time,sys,json
from pathlib import Path
BASE='9f8fd2f4513284751f6b3a3571bce2bdce38d8d7'
HELPER='c1634d1396de69def21b0655ca4f90b844ea4678'
FILES={'commercial.cjs':'f9c12ebcc3c1d4b57e3855a912c659a76288f975','commercial.test.cjs':'bc3bbcb10231fd89492598db12ed175b071709a2','admin-operations.cjs':'cc7bb640c724c3cd7f7a608e6d8ba478a581b580','admin-client.cjs':'8dd8fd8e4c3f8d44498340867568df0f034ff474','admin-ui.js':'596c4bb0ffcba5ea4775c55a4d3328213915f499'}
DEPS={'catalogue.cjs':'0bf83bb90b9949b8b5add23fb0703d9467cda6c5','catalogue.test.cjs':'4aeb7986790a37b5cd4ce056966bdd3db070c61b','manager.cjs':'9e974b792db68779955d9dd11b9b4a56f187070a','manager-server.cjs':'d1f337ced00562ce3595b58e1b86d11536f6fdd4','manager.test.cjs':'386ebf5dcb2f00c11abf72ef06e9eff5227172d7','qualification.cjs':'9d03c76e1c1106bc961d7a2a136a225265682ad3','qualification.test.cjs':'37da8ee5dfa516b88703934c653116ee969a73ee','service-providers.cjs':'b2f5060edd1c3189fa50b37826b2e5213b3e274b','service-providers.test.cjs':'dbf081ab5127d27af14d07ade2df584bab511d3b','admin-operations.test.cjs':'eeb63f506821275f3f88f412d23d1b9ec9a137e0','admin-ui-148.test.cjs':'477984c43f077d51a9092f9fbc42e4ea722372c7'}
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
 with tempfile.TemporaryDirectory(prefix='teyza-commercial-149-') as t:
  stage=Path(t)
  download(HELPER,'install-admin-145.py',stage/'helper.py','0d5b0f40216a248a0293a54bd647b3b85fa28317');download(BASE,'admin-ui.js',stage/'old.js','0989c63c7d286e26641a0cb125f1b9615990b167')
  for n,pin in {**FILES,**DEPS}.items():download(a.ref,n,stage/n,pin)
  h=runpy.run_path(str(stage/'helper.py'));gateway,asset,script=h['assets']();protected=h['protected'];atom=h['atom']
  code=h['CODE'];ops=code/'admin-operations.cjs';client=gateway.parent/'supplier-admin-145-client.cjs';engine=code/'commercial.cjs'
  for f in [ops,client]:protected(f)
  need(not os.path.lexists(engine),'Commercial engine already present; inspect instead')
  need(out(['git','hash-object',str(ops)])=='c025c837b79c026852c343f2b5da461c7ba5b2f6','Existing operations must match Build 147')
  need(out(['git','hash-object',str(client)])=='cd64afbcf2bc092b2b7a12f3fd76d52038103916','Existing client differs')
  for n in ['catalogue.cjs','manager.cjs','qualification.cjs','service-providers.cjs']:
   f=code/n;protected(f);need(out(['git','hash-object',str(f)])==DEPS[n],'Existing module differs: '+n)
  old={f:f.read_bytes() for f in [ops,client,gateway,asset]};suffix=(stage/'old.js').read_bytes()
  need(old[asset].endswith(suffix+b'\n') and old[asset].count(suffix)==1,'Build 148 premium Admin must be installed first')
  actions=['commercial-policy','commercial-save','commercial-estimate'];oldanchor=b"'/admin/supplier-catalogue/preview'].includes(req.url)"
  need(old[gateway].count(oldanchor)==1,'Gateway route anchor differs')
  replacement=("'"+"/admin/supplier-catalogue/preview"+"',"+",".join("'"+"/admin/supplier-catalogue/"+x+"'" for x in actions)+"].includes(req.url)").encode()
  new={ops:(stage/'admin-operations.cjs').read_bytes(),client:(stage/'admin-client.cjs').read_bytes(),gateway:old[gateway].replace(oldanchor,replacement,1),asset:old[asset][:-(len(suffix)+1)]+(stage/'admin-ui.js').read_bytes()+b'\n'}
  node=out(['which','node'])
  for i,b in enumerate(new.values()):
   f=stage/('check'+str(i)+'.js');f.write_bytes(b);run([node,'--check',str(f)])
  results=run([node,'--test',*[str(stage/n) for n in {**FILES,**DEPS} if n.endswith('.test.cjs')]])
  print('\n'.join(results.decode().splitlines()[-8:]),flush=True)
  units=['teyza-staff.service','teyza-supplier-manager.service','teyza-supplier-admin-145.socket','teyza-supplier-admin-145.service','teyza-cj-refresh-145.timer','teyza-service-projection-147.timer']
  before=h['baseline'](script)
  def verify(active_actions):
   for u in units:need(out(['systemctl','is-active',u])=='active','Existing service unavailable: '+u)
   need(h['baseline'](script)==before,'Device/session gate differs')
   for action in ['summary','list','bulk-review','services','service-add','service-review','preview']+active_actions:need(h['status']('/admin/supplier-catalogue/'+action,True) in ('401','403'),'Unauthenticated route not denied')
  def private(action):
   return json.loads(run(['runuser','-u',h['ROLE'],'--','curl','--disable','-fsS','--max-time','10','--unix-socket',h['SOCKET'],'-H','Content-Type: application/json','--data',json.dumps({'actor':'0'*64,'action':action,'input':{}}),'http://localhost/operations']))
  verify([]);need(private('summary').get('publicationAllowed') is False,'Private boundary differs')
  print('PREFLIGHT_PASSED; NO LIVE PAYMENT OR POLICY CHANGES',flush=True)
  if a.mode=='preflight':return
  backup=Path(tempfile.mkdtemp(prefix='/root/teyza-commercial-149-backup-'))
  for f in old:shutil.copy2(f,backup/f.name)
  print('Private rollback backup:',backup,flush=True)
  need(all(f.read_bytes()==b for f,b in old.items()),'Concurrent source change')
  modes={f:stat.S_IMODE(f.stat().st_mode) for f in old}
  try:
   atom(engine,(stage/'commercial.cjs').read_bytes(),0o644);atom(ops,new[ops],modes[ops]);run(['systemctl','restart',h['UNIT']+'.service'])
   r=private('commercial-policy');need(r.get('liveCollectionEnabled') is False and r.get('publicationAllowed') is False,'Private commercial boundary differs')
   for f in [client,gateway,asset]:need(f.read_bytes()==old[f],'Concurrent Admin change');atom(f,new[f],modes[f])
   run(['systemctl','restart',h['STAFF_UNIT']])
   for _ in range(25):
    try:verify(actions);need(private('commercial-policy').get('liveCollectionEnabled') is False,'Commercial private status differs');break
    except Exception:time.sleep(1)
   else:raise RuntimeError('Post-install health check failed')
   print(json.dumps({'revision':r['revision'],'policy':r['policy'],'liveCollectionEnabled':False,'publicationAllowed':False}))
   print('COMMERCIAL_149_INSTALLED; PRIVATE ESTIMATES ONLY; AUTHORIZED_BROWSER_TEST_PENDING')
  except Exception:
   try:
    for f,b in old.items():atom(f,b,modes[f])
    engine.unlink(missing_ok=True);run(['systemctl','restart',h['UNIT']+'.service']);run(['systemctl','restart',h['STAFF_UNIT']]);verify([]);print('ROLLBACK_ATTEMPTED; PRIVATE POLICY TABLE MAY REMAIN',file=sys.stderr)
   except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
   raise
if __name__=='__main__':
 try:main()
 except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
