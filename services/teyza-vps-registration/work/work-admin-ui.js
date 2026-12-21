// Injected into the existing authenticated staff dashboard bundle.
function teyzaResetWork136(){document.getElementById('teyza-work-136')?.remove();}
async function teyzaLoadWork136(){
 if(!token||identity?.role!=='admin'||identity.scope!=='full')return;
 const grid=$('dash-sent')?.closest('.communication-metrics');if(!grid)return;
 teyzaResetWork136();
 const panel=document.createElement('section');panel.className='panel';panel.id='teyza-work-136';grid.after(panel);
 const g=generation,live=()=>g===generation&&!!token&&identity?.role==='admin'&&identity.scope==='full'&&document.getElementById(panel.id)===panel;
 const el=(tag,text,parent=panel)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;parent.append(e);return e;};
 el('h2','Teyza Work');const status=el('p','Loading free recruitment overview…');
 const reload=el('button','Refresh');reload.type='button';reload.onclick=()=>void teyzaLoadWork136();
 try{
  const r=await api('crm/list',{workAdmin:true,action:'list',data:{}});if(!live())return;
  status.textContent='Professional profiles: '+Number(r.profiles||0)+ ' · Projects: '+Number(r.projects||0)+' · Private PDF CVs: '+Number(r.pdfs||0)+' · Vacancies: '+Number(r.vacancies||0)+' · Applications: '+Number(r.applications||0);
  el('h3','Vacancies awaiting review or reports');
  if(!Array.isArray(r.items)||!r.items.length)el('p','No vacancies awaiting review.');
  for(const item of r.items||[]){
   const card=el('article',undefined);card.className='panel';
   el('h4',String(item.details?.title||'Vacancy'),card);
   el('p',String(item.business||'Business')+' · '+String(item.details?.area||'')+' · '+String(item.state||''),card);
   el('p',String(item.details?.description||''),card);
   el('p','Reported: '+Number(item.reports||0),card);
   const label=el('label','Review note (minimum 12 characters)',card),note=el('textarea',undefined,label);note.maxLength=500;
   for(const decision of item.state==='pending'?['published','rejected']:item.state==='published'?['closed']:[]){
    const button=el('button',decision==='published'?'Publish vacancy':decision==='rejected'?'Reject vacancy':'Close vacancy',card);
    button.type='button';button.onclick=async()=>{
     if(!live()||note.value.trim().length<12){status.textContent='Enter a review note first.';return;}
     if(!window.confirm('Confirm this vacancy decision?'))return;
     button.disabled=true;
     try{await api('crm/list',{workAdmin:true,action:'decide',data:{id:item.id,decision,note:note.value.trim()}});if(live())void teyzaLoadWork136();}
     catch{if(live()){status.textContent='Review failed. Refresh and try again.';button.disabled=false;}}
    };
   }
  }
 }catch{if(live())status.textContent='Teyza Work overview unavailable. Refresh to retry.';}
}
