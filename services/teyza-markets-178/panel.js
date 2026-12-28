function mountMarkets178(){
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
