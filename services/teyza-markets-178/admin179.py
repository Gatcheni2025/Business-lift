"""Patch only the active staff asset. Run as root on the existing markets installation."""
import os,stat,subprocess,tempfile,time
from pathlib import Path
target=Path('/opt/teyza-staff-v72-email-411566186bb8da63/app-business-review-110.js')
url='https://admin.teyza.co.za/admin/staff-business-review-110.js'
node='/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node'
panel=r"""function mountMarkets178(){
 if(!isVerificationAdmin()||$('markets178'))return;
 const panel=document.createElement('details');panel.id='markets178';
 const add=(parent,tag,label)=>{const el=document.createElement(tag);el.textContent=label;parent.append(el);return el;};
 add(panel,'summary','Countries & product demand');
 const content=add(panel,'section','');
 $('real-business-review').prepend(panel);
 let code='ZA',page=0,seq=0;
 const button=(p,text,fn)=>{const b=add(p,'button',text);b.type='button';b.onclick=fn;return b;};
 const table=(headers)=>{const t=add(content,'table',''),head=add(t,'tr','');headers.forEach(h=>add(head,'th',h));return (...values)=>{const tr=add(t,'tr','');for(const v of values)add(tr,'td',v);return tr;};};
 async function read(action='read',extra={}){
  const ticket=++seq,session=generation;
  if(!panel.open||!isVerificationAdmin())return;
  content.replaceChildren();add(content,'p','Loading markets…');
  const current=()=>panel.isConnected&&panel.open&&ticket===seq&&session===generation&&isVerificationAdmin();
  try{
   const r=(await api('registrations/real/list',{markets178:{country:code,action,...(action==='read'?{offset:page*50}:extra)}})).markets178;
   if(!current())return;
   if(!r?.ok)throw Error();
   content.replaceChildren();
   add(content,'h3','Countries & product demand');
   add(content,'p','Checkout stays in South Africa. Counts cover 30 days, except waiting lists which show all current unique emails. Views and basket adds are events, not orders.');
   button(content,'Refresh',()=>read());
   const row=table(['Country','Currency','Views','Waiting','Browsing','Waiting list']);
   for(const m of r.markets){
    const tr=row();button(add(tr,'td',''),m.name,()=>{code=m.country;page=0;read();});
    [m.currency,m.views,m.signups].forEach(x=>add(tr,'td',x));
    for(const key of ['browse','waitlist']){
     const cell=add(tr,'td','');
     if(m.country==='ZA'){cell.textContent=key==='browse'?'Domestic':'—';continue;}
     const verb=m[key]?'Pause':'Enable';
     button(cell,verb,()=>{if(confirm(verb+' '+(key==='browse'?'browsing':'waiting list')+' in '+m.name+'?')){
      page=0;read('set',{browse:!!m.browse,waitlist:!!m.waitlist,[key]:!m[key]});}});
    }
   }
   add(content,'h3',r.markets.find(m=>m.country===code).name+' • Top products');
   const product=table(['Product','Views','Basket adds','Launch requests']);
   for(const x of r.products)product(x.title,x.views,x.adds,x.wanted);
   if(!r.products.length)add(content,'p','No activity recorded yet.');
   if(code==='ZA')return;
   add(content,'h3','Launch updates only • page '+(page+1));
   const lead=table(['Joined','Email','Interest','Product','Manage']);
   for(const l of r.leads){
    const line=lead(l.created,l.email,l.role,l.title||'Any');
    button(add(line,'td',''),'Remove',()=>{if(confirm('Remove this waiting list entry?')){page=0;read('remove',{id:l.id});}});
   }
   if(page)button(content,'Previous',()=>{page--;read();});
   if(r.leads.length===50)button(content,'Next',()=>{page++;read();});
  }catch{if(current()){content.replaceChildren();add(content,'p','Could not verify the result. Refresh to check.');button(content,'Refresh',()=>read());}}
 }
 panel.ontoggle=()=>{if(panel.open)read();else{seq++;content.replaceChildren();}};
}
"""
def check(ok,msg):
 if not ok:raise RuntimeError(msg)
def build(s):
 reset='function resetRealReview(){'
 load='organizeRealReviewWorkspace();'
 check(s.count(reset)==1 and s.count(load)==1 and 'mountMarkets178' not in s,'Unexpected staff asset')
 return s.replace(reset,panel+'\n'+reset+"\n document.getElementById('markets178')?.remove();").replace(load,load+'mountMarkets178();')
def run(*args):
 return subprocess.check_output(args,timeout=35)
def live():
 return run('curl','--disable','-fsS','--max-time','15',url)
def main():
 os.umask(0o077)
 for p in (target,*target.parents):
  st=p.lstat()
  check(not stat.S_ISLNK(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,'Untrusted path')
 meta=target.stat()
 old=target.read_bytes()
 check(live()==old,'Live staff script differs')
 run('systemctl','is-active','teyza-markets178','teyza-public-review','teyza-staff')
 if b'mountMarkets178();' in old and panel.encode() in old:
  print('Already active');return
 new=build(old.decode()).encode()
 backup=Path(tempfile.mkdtemp(prefix='teyza-admin179-',dir='/root'))/target.name
 backup.write_bytes(old)
 print('Saved original:',backup,flush=True)
 def put(content):
  with tempfile.NamedTemporaryFile(dir=target.parent,suffix='.js',delete=False) as f:
   f.write(content);f.flush();os.fsync(f.fileno())
  tmp=Path(f.name)
  try:
   run(node,'--check',str(tmp))
   os.chown(tmp,0,meta.st_gid);tmp.chmod(stat.S_IMODE(meta.st_mode))
   os.replace(tmp,target)
  finally:tmp.unlink(missing_ok=True)
 def restart():
  run('systemctl','restart','teyza-staff');time.sleep(3)
  run('systemctl','is-active','teyza-staff')
 check(target.read_bytes()==old,'Staff source changed')
 put(new)
 try:
  restart()
  check(live()==new,'Staff script verification failed')
 except BaseException:
  if target.read_bytes()==new:
   put(old);restart();check(live()==old,'Verify rollback')
  raise
 print('Live Admin script verified. Refresh Business Verification and open Countries & product demand.')
if __name__=='__main__':main()
