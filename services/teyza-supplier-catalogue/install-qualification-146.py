#!/usr/bin/env python3
"""Upgrade only the installed private supplier review module; no public routes."""
import argparse, json, os, re, runpy, shutil, stat, sys, tempfile, time
from pathlib import Path
BASE='c1634d1396de69def21b0655ca4f90b844ea4678'
FILES={
 'qualification.cjs':'9d03c76e1c1106bc961d7a2a136a225265682ad3',
 'qualification-policy.json':'e3f2916f6f4b6b318ba11fb5f5edf943689fb37b',
 'qualification.test.cjs':'37da8ee5dfa516b88703934c653116ee969a73ee',
 'admin-operations.cjs':'31352ce2c0ef026eb7c8fc336173e88992d9ee3b',
 'admin-ui.js':'55fc0d958fa943ab464f19bb7908e8f9c98df985',
 'admin-operations.test.cjs':'eeb63f506821275f3f88f412d23d1b9ec9a137e0',
 'admin-client.cjs':'cd64afbcf2bc092b2b7a12f3fd76d52038103916',
 'catalogue.cjs':'0bf83bb90b9949b8b5add23fb0703d9467cda6c5',
 'catalogue.test.cjs':'4aeb7986790a37b5cd4ce056966bdd3db070c61b',
 'manager.cjs':'9e974b792db68779955d9dd11b9b4a56f187070a',
 'manager-server.cjs':'d1f337ced00562ce3595b58e1b86d11536f6fdd4',
 'manager.test.cjs':'386ebf5dcb2f00c11abf72ef06e9eff5227172d7'}
import subprocess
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
 need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and immutable reference required')
 with tempfile.TemporaryDirectory(prefix='teyza-qual-146-') as tmp:
  stage=Path(tmp)
  old=stage/'old-ui.js';helper=stage/'installer145.py'
  download(BASE,'admin-ui.js',old,'4cf2e7aac269562a11d4f11da5cb603684902f4e')
  download(BASE,'install-admin-145.py',helper,'0d5b0f40216a248a0293a54bd647b3b85fa28317')
  h=runpy.run_path(str(helper))
  gateway,asset,script=h['assets']();baseline=h['baseline'];status=h['status'];protected=h['protected'];atom=h['atom']
  code=h['CODE'];operation=code/'admin-operations.cjs';qual=code/'qualification.cjs';policy=code/'qualification-policy.json'
  for f in [operation,code/'manager.cjs',code/'catalogue.cjs',code/'admin-socket.cjs']:protected(f)
  need(out(['git','hash-object',str(operation)])=='f32b9b14d8442a9cca5fc11cb0cb81a813f35446','Installed operations not original 145')
  for n,pin in [('manager.cjs',FILES['manager.cjs']),('catalogue.cjs',FILES['catalogue.cjs']),('admin-socket.cjs','aa5c3aceae00dd05e8e5074d81627548786b5ecc')]:
   need(out(['git','hash-object',str(code/n)])==pin,'Installed dependency differs: '+n)
  need(not any(os.path.lexists(p) for p in [qual,policy]),'Qualification already installed; inspect first')
  original=asset.read_bytes();old_ui=old.read_bytes();old_ops=operation.read_bytes();old_gateway=gateway.read_bytes()
  need(original.endswith(old_ui+b'\n') and original.count(old_ui)==1,'Admin UI suffix differs')
  for name,pin in FILES.items():download(a.ref,name,stage/name,pin)
  new_ui=original[:-(len(old_ui)+1)]+(stage/'admin-ui.js').read_bytes()+b'\n'
  check=stage/'patched.js';check.write_bytes(new_ui);node=out(['which','node'])
  run([node,'--check',str(check)])
  run([node,'--test',*[str(stage/n) for n in ['catalogue.test.cjs','manager.test.cjs','admin-operations.test.cjs','qualification.test.cjs']]])
  print('PASS: 29 supplier tests and Admin source anchors',flush=True)
  before=baseline(script)
  def private(action):
   r=json.loads(run(['runuser','-u',h['ROLE'],'--','curl','--disable','-fsS','--max-time','10','--unix-socket',h['SOCKET'],'-H','Content-Type: application/json','--data',json.dumps({'actor':'0'*64,'action':action,'input':{}}),'http://localhost/operations']))
   need(r.get('publicationAllowed') is False and r.get('orderable') is False,'Private boundary differs');return r
  private('summary')
  for unit in ['teyza-supplier-manager.service','teyza-cj-refresh-145.timer',h['UNIT']+'.socket']:
   need(out(['systemctl','is-active',unit])=='active','Existing service inactive: '+unit)
  print('PREFLIGHT_PASSED; EXISTING_PUBLICATION_DISABLED',flush=True)
  if a.mode=='preflight':return
  backup=Path(tempfile.mkdtemp(prefix='/root/teyza-qualification-146-backup-'))
  shutil.copy2(asset,backup/'admin-ui.js');shutil.copy2(operation,backup/operation.name)
  print('Private rollback backup:',backup,flush=True)
  need(asset.read_bytes()==original and operation.read_bytes()==old_ops and gateway.read_bytes()==old_gateway,'Concurrent source change')
  mode=stat.S_IMODE(asset.stat().st_mode);opmode=stat.S_IMODE(operation.stat().st_mode)
  try:
   atom(qual,(stage/'qualification.cjs').read_bytes(),0o644)
   atom(policy,(stage/'qualification-policy.json').read_bytes(),0o644)
   atom(operation,(stage/'admin-operations.cjs').read_bytes(),opmode)
   run(['systemctl','restart',h['UNIT']+'.service'])
   listing=private('list')
   need(all(x.get('qualification',{}).get('publicationAllowed') is False and x.get('qualification',{}).get('orderable') is False for x in listing.get('entries',[])),'Qualification response invalid')
   need(asset.read_bytes()==original and gateway.read_bytes()==old_gateway,'Concurrent Admin change')
   atom(asset,new_ui,mode);run(['systemctl','restart',h['STAFF_UNIT']])
   for _ in range(25):
    try:
     need(baseline(script)==before and gateway.read_bytes()==old_gateway,'Existing Admin gates or gateway changed')
     for action in ['summary','list','bulk-review','services','service-add','service-review','preview']:
      need(status('/admin/supplier-catalogue/'+action,True) in ('401','403'),'Unauthenticated route not denied')
     for unit in ['teyza-supplier-manager.service','teyza-cj-refresh-145.timer',h['UNIT']+'.socket']:
      need(out(['systemctl','is-active',unit])=='active','Existing service inactive')
     listing=private('list');break
    except Exception:time.sleep(1)
   else:raise RuntimeError('Post-upgrade validation incomplete')
   counts={}
   for p in listing['entries']:
    q=p['qualification']['state'];counts[q]=counts.get(q,0)+1
   print(json.dumps({'candidateTotal':listing['total'],'sampled':len(listing['entries']),'sampleQualifications':counts,'publicationAllowed':False,'orderable':False}))
   print('QUALIFICATION_146_INSTALLED; AUTHORIZED_BROWSER_TEST_PENDING; PUBLICATION_DISABLED')
  except Exception:
   try:
    atom(asset,original,mode);atom(operation,old_ops,opmode)
    qual.unlink(missing_ok=True);policy.unlink(missing_ok=True)
    run(['systemctl','restart',h['UNIT']+'.service']);run(['systemctl','restart',h['STAFF_UNIT']])
    private('summary');print('ROLLBACK_ATTEMPTED; VERIFY EXISTING ADMIN HEALTH',file=sys.stderr)
   except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
   raise
if __name__=='__main__':
 try:main()
 except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
