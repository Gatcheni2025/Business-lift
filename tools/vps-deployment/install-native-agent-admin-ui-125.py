#!/usr/bin/env python3
"""Connect the existing Admin dashboard to the verified native agent directory.
No account is created and no invitation is sent during installation.
"""
import argparse, hashlib, os, re, shutil, stat, subprocess, sys, tempfile, time
from html.parser import HTMLParser
from pathlib import Path

STAFF=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
SERVICE='teyza-staff.service'
ROLE='teyza_staff_app'
SCRIPT='/admin/staff-business-review-110.js'
MARK='// TEYZA_NATIVE_AGENT_ADMIN_UI_125'
BASE_SHA256='0f4b0f009f8547db5a981492512bbbff711a0154ffa8a6656faaf87d8bed2c65'
BASE_BYTES=277550
UI=r"""
// TEYZA_NATIVE_AGENT_ADMIN_UI_125
var nativeAgent125Cleanup;
function nativeAgent125Close(){
 if(nativeAgent125Cleanup){nativeAgent125Cleanup();nativeAgent125Cleanup=null;}
}
function nativeAgent125Ensure(){
 let p=$('native-agent-125');
 if(!p){p=document.createElement('section');p.id='native-agent-125';p.hidden=true;$('overview').parentElement.append(p);}
 return p;
}
function nativeAgent125Open(){
 const root=nativeAgent125Ensure(),g=generation,t=token;
 const current=()=>!!t&&token===t&&generation===g&&identity?.role==='admin'&&identity.scope==='full'&&!root.hidden&&!$('workspace').hidden;
 if(!current())return;
 const el=(tag,txt,parent=root)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;parent.append(n);return n;};
 const panel=el('section',null);panel.className='card';
 let closed=false,busy=false,ready=false,mailReady=false,attempted=new Set();
 const live=()=>!closed&&current()&&panel.isConnected;
 const request=async(action,data)=>{
  if(!live())throw Error('Admin session changed.');
  const r=await api('agent-management/'+action,data,t);
  if(!live())throw Error('Admin session changed.');
  return r;
 };
 el('h2','Field agent management',panel);
 el('p','Create an agent profile, then send a private password setup link to their work email.',panel);
 const form=el('form',null,panel),fields=el('fieldset',null,form);fields.disabled=true;
 function input(label,name,type,max){
  const l=el('label',label,fields),n=el('input',null,l);n.type=type;n.name=name;n.maxLength=max;n.required=true;return n;
 }
 input('Full name','name','text',160);input('Work email','email','email',254);input('Mobile number','phone','tel',32);
 const label=el('label','Province',fields),province=el('select',null,label);province.name='province';province.required=true;
 const placeholder=el('option','Select a province',province);placeholder.value='';placeholder.disabled=true;placeholder.selected=true;
 for(const value of ['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape']){const o=el('option',value,province);o.value=value;}
 input('Assigned town / area','area','text',120);
 const save=el('button','Create agent profile',fields);save.type='submit';
 const status=el('p','Loading agent records…',panel);status.setAttribute('role','status');
 const reload=el('button','Refresh agent list',panel);reload.type='button';reload.disabled=true;
 const list=el('div',null,panel);
 const buttons=()=>Array.from(list.querySelectorAll('button'));
 function update(){fields.disabled=busy||!ready;reload.disabled=busy;for(const b of buttons())b.disabled=busy||!mailReady||attempted.has(b.dataset.agentId);}
 async function refresh(){
  const r=await request('agent-list',{});
  if(r.schema!==1||!Array.isArray(r.agents))throw Error('Agent records unavailable.');
  ready=true;mailReady=r.nativeInviteEnabled===true;list.replaceChildren();
  if(!r.agents.length)el('p','No agent profiles yet.',list);
  for(const a of r.agents){
   if(!a||typeof a.id!=='string')continue;
   const card=el('section',null,list);card.className='card';
   el('strong',String(a.name||'Agent'),card);
   el('p',[a.area,a.province,a.last4?'Phone ending '+a.last4:null].filter(Boolean).join(' · '),card);
   el('p',String(a.state||'unknown').replaceAll('_',' '),card);
   if(typeof a.email==='string')el('p',a.email,card);
   if(a.state==='awaiting_password_setup'&&typeof a.email==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(a.id)){
    const invite=el('button','Email private setup link',card);invite.type='button';invite.dataset.agentId=a.id;
    invite.onclick=async()=>{
     if(!live()||busy||!mailReady||attempted.has(a.id)||!window.confirm('Send a private setup invitation to '+a.email+'?'))return;
     busy=true;attempted.add(a.id);update();
     try{
      const r=await request('agent-invite',{id:a.id});
      if(r.schema!==1||r.state!=='invited')throw Error('Invitation delivery not confirmed.');
      status.textContent='Setup invitation accepted for delivery. The agent must open the link and choose their own password.';
     }catch{if(live())status.textContent='Invitation delivery is unconfirmed. Check with the agent before attempting to send again.';}
     finally{if(live()){busy=false;update();}}
    };
   }
  }
  update();
  return mailReady;
 }
 async function load(){
  if(!live()||busy)return;busy=true;update();
  try{const mail=await refresh();if(live())status.textContent=mail?'Agent profiles loaded.':'Agent profiles loaded. Email invitations are temporarily unavailable.';}
  catch{if(live()){ready=false;mailReady=false;list.replaceChildren();status.textContent='Agent records unavailable. Refresh or sign in again.';}}
  finally{if(live()){busy=false;update();}}
 }
 reload.onclick=load;
 form.onsubmit=async e=>{
  e.preventDefault();if(!live()||busy||!ready||!form.reportValidity())return;
  const data=Object.fromEntries(new FormData(form));
  busy=true;update();
  try{
   const r=await request('agent-create',data);
   if(r.schema!==1||r.state!=='awaiting_password_setup')throw Error('Creation not confirmed.');
   form.reset();
   status.textContent='Agent profile created. Select Email private setup link to invite the agent.';
   try{await refresh();}catch{if(live()){ready=false;mailReady=false;list.replaceChildren();status.textContent='Agent created. Refresh the list before taking another action.';}}
  }catch{if(live())status.textContent='Agent creation could not be confirmed. Refresh the list before retrying.';}
  finally{if(live()){busy=false;update();}}
 };
 nativeAgent125Cleanup=()=>{closed=true;form.reset();list.replaceChildren();panel.remove();};
 load();
}
"""

def require(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,timeout=60):
    p=subprocess.run(args,capture_output=True,timeout=timeout)
    require(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def out(args):return run(args).decode().strip()
def prop(key):return out(['systemctl','show','--no-pager',SERVICE,'-p',key,'--value'])
def protected(p):
    st=p.lstat()
    require(stat.S_ISREG(st.st_mode) and not p.is_symlink() and st.st_uid==0 and not st.st_mode&0o022,'Unsafe source: '+p.name)
def atom(p,data,mode):
    fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.'+p.name+'.')
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.chown(tmp,0,0);os.chmod(tmp,mode);os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
class Index(HTMLParser):
    def __init__(self):super().__init__();self.scripts=[];self.ids=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='script' and a.get('src'):self.scripts.append(a['src'])
        if a.get('id'):self.ids.append(a['id'])
def active_asset():
    require(prop('WorkingDirectory')==str(STAFF) and prop('User')==ROLE and prop('Group')==ROLE,'Admin service binding differs')
    require(STAFF.resolve()==STAFF and STAFF.stat().st_uid==0 and not STAFF.stat().st_mode&0o022,'Unsafe Admin directory')
    index=STAFF/'index.html';gateway=STAFF/'gateway.cjs'
    protected(index);protected(gateway)
    parser=Index();parser.feed(index.read_text())
    require(parser.scripts==[SCRIPT] and all(parser.ids.count(x)==1 for x in ('overview','workspace','nav','heading')) and 'native-agent-125' not in parser.ids,'Active Admin HTML differs')
    raw=gateway.read_text()
    require(raw.count("'/admin/agent-management/agent-invite'")==1 and "require('./agent-native-125/admin-native-route.cjs')" in raw,'Verified native Admin route missing')
    matches=re.findall(r"['\"]"+re.escape(SCRIPT)+r"['\"]\s*:\s*\[\s*['\"]([a-zA-Z0-9_.-]+\.js)['\"]",raw)
    require(len(matches)==1,'Active Admin asset mapping differs')
    p=STAFF/matches[0];protected(p);return p
def single(src,old,new):
    require(src.count(old)==1,'Admin source anchor differs: '+old[:65])
    return src.replace(old,new,1)
def patch(src):
    require(MARK not in src and 'nativeAgent125' not in src and 'native-agent-125' not in src,'Existing UI patch or name collision')
    for anchor in ("async function api(route,data,authToken=token){","function reset(message=''){","function show(panel,title){","function buildNav(){const admin=identity.role==='admin'&&identity.scope==='full';const entries=admin?[['overview','Dashboard'],","$('workspace').hidden=false;buildNav();","generation++;token=null;identity=null;"):
        require(src.count(anchor)==1,'Admin session anchor differs: '+anchor[:65])
    # Match only the existing show() section list (not another loop).
    loop=re.findall(r"for\(const id of \[('overview',[^\]\r\n]+)\]\)\$\(id\)\.hidden=id!==panel;",src)
    require(len(loop)==1,'Admin panel list differs')
    old="for(const id of ["+loop[0]+"])$(id).hidden=id!==panel;"
    src=single(src,old,"for(const id of ["+loop[0]+",'native-agent-125'])$(id).hidden=id!==panel;")
    src=single(src,"function show(panel,title){","function show(panel,title){nativeAgent125Close();nativeAgent125Ensure();")
    src=single(src,"$('heading').textContent=title;","$('heading').textContent=title;if(panel==='native-agent-125')nativeAgent125Open();")
    src=single(src,"function reset(message=''){","function reset(message=''){nativeAgent125Close();")
    src=single(src,"const entries=admin?[['overview','Dashboard'],","const entries=admin?[['overview','Dashboard'],['native-agent-125','Agents'],")
    src=single(src,"b.prepend(navIcon(panel));","b.prepend(navIcon(panel==='native-agent-125'?'roster':panel));")
    require("show(panel,title);" in src,'Admin navigation handler differs')
    return src.rstrip()+"\n"+UI+"\n"
def test_patch():
    fixture="""let token=null,identity=null,generation=0;
async function api(route,data,authToken=token){}
function reset(message=''){generation++;token=null;identity=null;}
function show(panel,title){for(const id of ['overview','roster'])$(id).hidden=id!==panel;$('heading').textContent=title;}
function buildNav(){const admin=identity.role==='admin'&&identity.scope==='full';const entries=admin?[['overview','Dashboard'],['roster','Staff accounts']]:[];b.prepend(navIcon(panel));b.onclick=()=>{show(panel,title);};}
function logged(){$('workspace').hidden=false;buildNav();}
"""
    result=patch(fixture)
    require(result.count(MARK)==1 and "['native-agent-125','Agents']" in result and "'roster','native-agent-125'" in result,'UI patch fixture failed')
    for f in (fixture.replace("function reset(message=''){","function reset(){"),result):
        try:patch(f)
        except RuntimeError:pass
        else:raise RuntimeError('Unsafe repeated or changed source accepted')
def web_status():
    return out(['curl','--disable','--noproxy','*','--resolve','admin.teyza.co.za:443:127.0.0.1','-sS','--max-time','8','-o','/dev/null','-w','%{http_code}','https://admin.teyza.co.za/admin/'])
def direct():
    pid=prop('MainPID');require(pid.isdigit() and int(pid)>1,'Admin service PID missing')
    marker=re.compile(r'pid='+re.escape(pid)+r'(?:,|\))');choices=[]
    for line in out(['ss','-H','-lntp']).splitlines():
        if marker.search(line):
            address=line.split()[3]
            if re.fullmatch(r'127\.0\.0\.1:[0-9]{1,5}',address):choices.append(([], 'http://'+address))
    for line in out(['ss','-H','-lxnp']).splitlines():
        if marker.search(line):
            address=line.split()[4]
            if re.fullmatch(r'/run/teyza[-A-Za-z0-9_./]+',address) and Path(address).is_socket():choices.append((['--unix-socket',address],'http://localhost'))
    require(len(choices)==1,'Admin direct listener not unique')
    return choices[0]
def direct_get(path):
    args,base=direct()
    return run(['curl','--disable','--noproxy','*','-sS','--max-time','10','--max-filesize','3000000','-H','Host: admin.teyza.co.za',*args,'-w','\n%{http_code}',base+path]).rsplit(b'\n',1)
def denial():
    args,base=direct()
    for action in ('agent-list','agent-create','agent-invite'):
        code=out(['curl','--disable','--noproxy','*','-sS','--max-time','8','-o','/dev/null','-w','%{http_code}','-H','Host: admin.teyza.co.za','-H','Content-Type: application/json','-H','X-Teyza-Admin: 1','--data','{}',*args,base+'/admin/agent-management/'+action])
        require(code in ('401','403'),'Unauthenticated Admin route did not deny')
def node():
    p=Path(os.readlink('/proc/'+prop('MainPID')+'/exe'));require(p.is_file() and p.name in ('node','nodejs'),'Node runtime not found');return str(p)
def check_source(data):
    with tempfile.TemporaryDirectory(prefix='teyza-admin-agent-ui-check-') as folder:
        p=Path(folder)/'check.js';p.write_bytes(data);run([node(),'--check',str(p)])
def base_ok(data):
    return len(data)==BASE_BYTES and hashlib.sha256(data).hexdigest()==BASE_SHA256
def gate():
    # The live device gate deliberately denies unauthorised static asset
    # requests. Do not forge proxy credentials to fetch the protected asset.
    body,code=direct_get(SCRIPT)
    require(code==b'403','Admin static device gate did not deny')
    return body
def expected_from_backup(p):
    # Verify the exact installed bytes against an independently pinned original.
    for folder in sorted(Path('/root').glob('teyza-agent-admin-ui-125-*')):
        if not folder.is_dir() or folder.is_symlink():continue
        st=folder.stat()
        if st.st_uid!=0 or st.st_mode&0o077:continue
        original=folder/p.name
        if not original.is_file() or original.is_symlink():continue
        protected(original)
        data=original.read_bytes()
        if base_ok(data):return patch(data.decode()).encode()
    raise RuntimeError('Pinned private UI rollback original not found')
def check_live(p,expected=None,gate_body=None):
    require(prop('ActiveState')=='active','Admin service inactive')
    data=p.read_bytes()
    if expected is None:expected=expected_from_backup(p)
    require(data==expected and data.count(MARK.encode())==1 and data.endswith(UI.encode()+b'\n'),'Installed Admin UI source differs')
    check_source(data);denial()
    body=gate()
    if gate_body is not None:require(body==gate_body,'Admin device denial response changed')
    require(web_status() in ('200','302','401','403'),'Admin HTTPS unavailable')
    print('ADMIN_NATIVE_AGENT_UI_INSTALLED; DEVICE_GATE_PRESERVED; AUTHORIZED_BROWSER_TEST_PENDING; NO_ACCOUNT_CREATED_OR_EMAIL_SENT',flush=True)
def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser();parser.add_argument('mode',choices=('preflight','install','verify','self-test'));a=parser.parse_args()
    test_patch()
    if a.mode=='self-test':print('PASS: UI patch and refusal fixtures');return
    require(os.geteuid()==0,'Root required')
    p=active_asset()
    if a.mode=='verify':check_live(p);return
    before=web_status();require(before in ('200','302','401','403'),'Existing Admin HTTPS unavailable')
    require(prop('ActiveState')=='active','Admin service inactive')
    denial()
    prior_gate=gate()
    original=p.read_bytes()
    require(base_ok(original),'Active Admin disk source differs from diagnostic SHA256 or size')
    changed=patch(original.decode()).encode();check_source(changed)
    print('PASS: exact pinned Admin disk source, session anchors, local JS syntax, device gate and private route denial',flush=True)
    print('Active asset:',p.name,'Git blob:',out(['git','hash-object',str(p)]),flush=True)
    if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
    mode=stat.S_IMODE(p.stat().st_mode)
    backup=Path(tempfile.mkdtemp(prefix='/root/teyza-agent-admin-ui-125-'))
    shutil.copy2(p,backup/p.name);print('Private Admin UI rollback backup:',backup,flush=True)
    require(p.read_bytes()==original,'Concurrent Admin script modification')
    old_pid=prop('MainPID')
    try:
        atom(p,changed,mode)
        # The gateway preloads asset.body when starting. Restart so the new
        # worker loads the changed bytes while preserving the device gate.
        run(['systemctl','restart',SERVICE])
        for _ in range(25):
            try:
                require(prop('MainPID')!=old_pid,'Admin worker did not restart')
                require(web_status()==before,'Admin HTTPS changed')
                check_live(p,changed,prior_gate);break
            except Exception:time.sleep(1)
        else:raise RuntimeError('Admin restart or protected UI verification not confirmed')
    except Exception:
        try:
            atom(p,original,mode)
            run(['systemctl','restart',SERVICE])
            for _ in range(25):
                try:
                    if p.read_bytes()==original and gate()==prior_gate and web_status()==before:
                        denial();break
                except Exception:pass
                time.sleep(1)
            else:raise RuntimeError('Rollback verification not confirmed')
            print('ROLLBACK_COMPLETED',file=sys.stderr)
        except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
        raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
