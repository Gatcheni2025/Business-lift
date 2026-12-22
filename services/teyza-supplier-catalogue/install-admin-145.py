#!/usr/bin/env python3
"""Pinned, additive Admin module. Preflight never changes production."""
import argparse, hashlib, json, os, re, shutil, stat, subprocess, tempfile, time, sys
from pathlib import Path
from html.parser import HTMLParser
STAFF_UNIT='teyza-staff.service'
ROLE='teyza_staff_app'
MANAGER='teyza-cj-pilot'
DATA='/var/lib/teyza-supplier-manager'
SOCKET='/run/teyza-supplier-admin.sock'
UNIT='teyza-supplier-admin-145'
CODE=Path('/opt/teyza-supplier-admin-145')
FILES={
 'admin-operations.cjs':'f32b9b14d8442a9cca5fc11cb0cb81a813f35446',
 'admin-socket.cjs':'aa5c3aceae00dd05e8e5074d81627548786b5ecc',
 'admin-client.cjs':'cd64afbcf2bc092b2b7a12f3fd76d52038103916',
 'admin-ui.js':'4cf2e7aac269562a11d4f11da5cb603684902f4e',
 'admin-operations.test.cjs':'eeb63f506821275f3f88f412d23d1b9ec9a137e0',
 'catalogue.cjs':'0bf83bb90b9949b8b5add23fb0703d9467cda6c5',
 'catalogue.test.cjs':'4aeb7986790a37b5cd4ce056966bdd3db070c61b',
 'manager.cjs':'9e974b792db68779955d9dd11b9b4a56f187070a',
 'manager-server.cjs':'d1f337ced00562ce3595b58e1b86d11536f6fdd4',
 'manager.test.cjs':'386ebf5dcb2f00c11abf72ef06e9eff5227172d7'}
def need(x,msg):
 if not x:raise RuntimeError(msg)
def run(args,timeout=60):
 p=subprocess.run(args,capture_output=True,timeout=timeout)
 need(p.returncode==0,args[0]+' failed: '+str(p.returncode));return p.stdout
def out(args):return run(args).decode().strip()
def prop(key):return out(['systemctl','show',STAFF_UNIT,'-p',key,'--value'])
def sha(b):return hashlib.sha256(b).hexdigest()
def protected(p):
 s=p.lstat();need(stat.S_ISREG(s.st_mode) and not p.is_symlink() and s.st_uid==0 and not s.st_mode&0o022,'Unsafe Admin file: '+p.name)
def atom(p,data,mode):
 fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.'+p.name+'.')
 try:
  with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
  os.chmod(tmp,mode);os.chown(tmp,0,0);os.replace(tmp,p)
 finally:
  if os.path.exists(tmp):os.unlink(tmp)
def single(s,old,new):
 need(s.count(old)==1,'Admin anchor differs: '+old[:70]);return s.replace(old,new,1)
class Index(HTMLParser):
 def __init__(self):super().__init__();self.scripts=[];self.ids=[]
 def handle_starttag(self,tag,attrs):
  a=dict(attrs)
  if tag=='script' and a.get('src'):self.scripts.append(a['src'])
  if a.get('id'):self.ids.append(a['id'])
def assets():
 need(prop('ActiveState')=='active' and prop('User')==ROLE and prop('Group')==ROLE,'Admin service binding differs')
 root=Path(prop('WorkingDirectory'));need(str(root).startswith('/opt/teyza-staff-') and root.resolve()==root and root.stat().st_uid==0 and not root.stat().st_mode&0o022,'Unsafe Admin directory')
 gateway=root/'gateway.cjs';index=root/'index.html';protected(gateway);protected(index)
 idx=Index();idx.feed(index.read_text());need(len(idx.scripts)==1 and all(idx.ids.count(i)==1 for i in ('overview','workspace','nav','heading')),'Admin HTML differs')
 script=idx.scripts[0];need(re.fullmatch(r'/admin/[A-Za-z0-9_.-]+\.js',script),'Admin script URL differs')
 matches=re.findall(r"['\"]"+re.escape(script)+r"['\"]\s*:\s*\[\s*['\"]([a-zA-Z0-9_.-]+\.js)['\"]",gateway.read_text())
 need(len(matches)==1,'Admin asset mapping differs');asset=root/matches[0];protected(asset);return gateway,asset,script
def patch_gateway(src):
 need('supplier-catalogue/' not in src,'Supplier route already present')
 branches=re.findall(r"   \}else if\(req\.method==='POST'&&\[[^\n]+\]\.includes\(req\.url\)\)\{",src)
 choices=[b for b in branches if "'/admin/agent-management/agent-list'" in b]
 need(len(choices)==1,'Existing authenticated agent route anchor differs')
 old=choices[0]
 need("const id=await auth.session(token);requireAdmin(id);" in src and "if(!same(await auth.session(token),id))throw err(403,'Session changed.');" in src,'Admin session primitives differ')
 new="""   }else if(req.method==='POST'&&['/admin/supplier-catalogue/summary','/admin/supplier-catalogue/list','/admin/supplier-catalogue/bulk-review','/admin/supplier-catalogue/services','/admin/supplier-catalogue/service-add','/admin/supplier-catalogue/service-review','/admin/supplier-catalogue/preview'].includes(req.url)){
      const id=await auth.session(token);requireAdmin(id);
      const input=await jsonBody(req);
      if(!same(await auth.session(token),id))throw err(403,'Session changed.');
      result=await require('./supplier-admin-145-client.cjs').call(id,token,req.url.split('/').pop(),input);
      if(!same(await auth.session(token),id))throw err(403,'Session changed.');
"""
 return single(src,old,new+old)
def patch_ui(src,addition):
 need('TEYZA_SUPPLIER_ADMIN_UI_145' not in src,'Supplier UI already present')
 for a in ("async function api(route,data,authToken=token){","function reset(message=''){","function show(panel,title){","$('heading').textContent=title;","const entries=admin?[['overview','Dashboard'],"):
  need(src.count(a)==1,'Admin UI anchor differs: '+a)
 loops=re.findall(r"for\(const id of \[('overview',[^\]\r\n]+)\]\)\$\(id\)\.hidden=id!==panel;",src)
 need(len(loops)==1,'Admin panel visibility list differs')
 old="for(const id of ["+loops[0]+"])$(id).hidden=id!==panel;"
 src=single(src,old,"for(const id of ["+loops[0]+",'supplier-catalogue-145'])$(id).hidden=id!==panel;")
 src=single(src,"function show(panel,title){","function show(panel,title){supplier145Close();supplier145Ensure();")
 src=single(src,"$('heading').textContent=title;","$('heading').textContent=title;if(panel==='supplier-catalogue-145')supplier145Open();")
 src=single(src,"function reset(message=''){","function reset(message=''){supplier145Close();")
 src=single(src,"const entries=admin?[['overview','Dashboard'],","const entries=admin?[['overview','Dashboard'],['supplier-catalogue-145','Supplier catalogue'],")
 return src.rstrip()+'\n'+addition+'\n'
def direct():
 pid=prop('MainPID');need(pid.isdigit() and int(pid)>1,'Admin PID missing')
 marker=re.compile(r'pid='+pid+r'(?:,|\))');choices=[]
 for line in out(['ss','-H','-lntp']).splitlines():
  if marker.search(line) and re.fullmatch(r'127\.0\.0\.1:[0-9]{1,5}',line.split()[3]):choices.append(([], 'http://'+line.split()[3]))
 for line in out(['ss','-H','-lxnp']).splitlines():
  if marker.search(line) and re.fullmatch(r'/run/teyza[-A-Za-z0-9_./]+',line.split()[4]) and Path(line.split()[4]).is_socket():choices.append((['--unix-socket',line.split()[4]],'http://localhost'))
 need(len(choices)==1,'Admin listener differs');return choices[0]
def status(route,post=False,public=False):
 args,base=(['--resolve','admin.teyza.co.za:443:127.0.0.1'],'https://admin.teyza.co.za') if public else direct()
 return out(['curl','--disable','--noproxy','*','-sS','--max-time','8','-o','/dev/null','-w','%{http_code}','-H','Host: admin.teyza.co.za',*(['-H','Content-Type: application/json','-H','X-Teyza-Admin: 1','--data','{}'] if post else []),*args,base+route])
def baseline(script):
 b=(status('/admin/',public=True),status(script),status('/admin/agent-management/agent-list',True))
 need(b[0] in ('200','302','401','403') and b[1]=='403' and b[2] in ('401','403'),'Existing Admin device/session gate differs');return b
def download(ref,stage):
 for name,pin in FILES.items():
  p=stage/name
  run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','200000','-o',str(p),'https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/services/teyza-supplier-catalogue/'+name])
  need(out(['git','hash-object',str(p)])==pin,'Pinned source mismatch: '+name)
def main():
 os.umask(0o077);a=argparse.ArgumentParser();a.add_argument('mode',choices=['preflight','install']);a.add_argument('--ref',required=True);a.add_argument('--gateway-sha');a.add_argument('--ui-sha');args=a.parse_args()
 need(os.geteuid()==0 and re.fullmatch(r'[a-f0-9]{40}',args.ref),'Root and immutable ref required')
 gateway,asset,script=assets();g=gateway.read_bytes();u=asset.read_bytes()
 print('Gateway SHA256:',sha(g),flush=True);print('Admin UI SHA256:',sha(u),flush=True);print('Admin asset:',asset.name,flush=True)
 need(out(['systemctl','is-active','teyza-supplier-manager.service'])=='active','Existing supplier manager not active')
 before=baseline(script)
 node=Path(os.readlink('/proc/'+prop('MainPID')+'/exe'));need(node.is_file() and node.name in ('node','nodejs'),'Admin Node runtime missing')
 supplier_node=out(['which','node'])
 with tempfile.TemporaryDirectory(prefix='teyza-supplier-admin-check-') as temp:
  stage=Path(temp);download(args.ref,stage)
  ng=patch_gateway(g.decode()).encode();nu=patch_ui(u.decode(),(stage/'admin-ui.js').read_text()).encode()
  for name,data in [('gateway-check.cjs',ng),('ui-check.js',nu)]:
   p=stage/name;p.write_bytes(data);run([str(node),'--check',str(p)])
  tests=run([supplier_node,'--test',str(stage/'catalogue.test.cjs'),str(stage/'manager.test.cjs'),str(stage/'admin-operations.test.cjs')]);print(tests.decode().splitlines()[-8:])
  print('PASS: existing Admin gates, exact route and UI anchors, syntax and supplier tests',flush=True)
  if args.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
  need(args.gateway_sha==sha(g) and args.ui_sha==sha(u),'Preflight hashes differ; do not install')
  client=gateway.parent/'supplier-admin-145-client.cjs';service=Path('/etc/systemd/system/'+UNIT+'.service');socket=Path('/etc/systemd/system/'+UNIT+'.socket')
  need(not any(os.path.lexists(p) for p in [CODE,client,service,socket,Path(SOCKET)]),'Existing integration files; inspect first')
  backup=Path(tempfile.mkdtemp(prefix='/root/teyza-supplier-admin-backup-'));shutil.copy2(gateway,backup/gateway.name);shutil.copy2(asset,backup/asset.name);print('Rollback backup:',backup,flush=True)
  gm=stat.S_IMODE(gateway.stat().st_mode);um=stat.S_IMODE(asset.stat().st_mode);changed=False
  try:
   CODE.mkdir(mode=0o755);CODE.chmod(0o755)
   for n in ['manager.cjs','catalogue.cjs','admin-operations.cjs','admin-socket.cjs']:atom(CODE/n,(stage/n).read_bytes(),0o644)
   atom(client,(stage/'admin-client.cjs').read_bytes(),0o644)
   atom(socket,('[Unit]\nDescription=Teyza private supplier Admin socket\n[Socket]\nListenStream='+SOCKET+'\nSocketUser='+MANAGER+'\nSocketGroup='+ROLE+'\nSocketMode=0660\nRemoveOnStop=true\n[Install]\nWantedBy=sockets.target\n').encode(),0o644)
   atom(service,('[Unit]\nDescription=Teyza private supplier Admin operations\n[Service]\nUser='+MANAGER+'\nGroup='+MANAGER+'\nUMask=0077\nEnvironment=TEYZA_MANAGER_DATA='+DATA+'\nExecStart='+supplier_node+' '+str(CODE/'admin-socket.cjs')+'\nNoNewPrivileges=true\nProtectSystem=strict\nProtectHome=true\nPrivateTmp=true\nReadWritePaths='+DATA+'\nInaccessiblePaths=-/var/lib/teyza-cj-pilot-144/cj-api.key -/var/lib/teyza-cj-pilot-144/staging\nRestrictAddressFamilies=AF_UNIX\n').encode(),0o644)
   run(['systemctl','daemon-reload']);run(['systemctl','enable','--now',UNIT+'.socket'])
   response=json.loads(run(['runuser','-u',ROLE,'--','curl','--disable','-fsS','--max-time','10','--unix-socket',SOCKET,'-H','Content-Type: application/json','--data',json.dumps({'actor':'0'*64,'action':'summary','input':{}}),'http://localhost/operations']))
   need(response.get('publicationAllowed') is False and response.get('orderable') is False,'Private socket health differs')
   need(gateway.read_bytes()==g and asset.read_bytes()==u,'Concurrent Admin change')
   changed=True;atom(gateway,ng,gm);atom(asset,nu,um);run(['systemctl','restart',STAFF_UNIT])
   for _ in range(30):
    try:
     need(baseline(script)==before,'Existing Admin behavior changed')
     for action in ['summary','list','bulk-review','services','service-add','service-review','preview']:
      need(status('/admin/supplier-catalogue/'+action,True) in ('401','403'),'Unauthenticated catalogue route did not deny')
     need(out(['systemctl','is-active','teyza-supplier-manager.service'])=='active','Existing manager changed');break
    except Exception:time.sleep(1)
   else:raise RuntimeError('Admin recovery or denial checks not confirmed')
   print('ADMIN_SUPPLIER_MODULE_INSTALLED; AUTHORIZED_BROWSER_TEST_PENDING; PUBLICATION_DISABLED')
  except Exception:
   try:
    if changed:atom(gateway,g,gm);atom(asset,u,um);run(['systemctl','restart',STAFF_UNIT])
    subprocess.run(['systemctl','disable','--now',UNIT+'.socket'],capture_output=True);subprocess.run(['systemctl','stop',UNIT+'.service'],capture_output=True)
    for p in [client,service,socket]:p.unlink(missing_ok=True)
    if CODE.exists():shutil.rmtree(CODE)
    run(['systemctl','daemon-reload'])
    print('ROLLBACK_ATTEMPTED; verify existing Admin health',file=sys.stderr)
   except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
   raise
if __name__=='__main__':
 try:main()
 except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
