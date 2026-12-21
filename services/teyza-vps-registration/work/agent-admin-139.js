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
  const box=el('section');
  el('h3','Quick jobs · Agent applications',box);
  const list=el('div',undefined,box);
  async function inbox(offset){
    list.textContent='Loading applications…';
    try{
      const {items}=await api('crm/list',{workAdmin:true,action:'agent_inbox',data:{offset}});
      if(!live())return;
      list.replaceChildren();
      if(!items.length)el('p','No more applications.',list);
      for(const row of items){
        const article=el('article',undefined,list);article.className='panel';
        el('h4',row.name+' · '+row.area,article);
        el('small',new Date(row.created_at).toLocaleString(),article);
        el('p',row.message,article).style.whiteSpace='pre-wrap';
        if(!row.available){el('p','CV no longer available.',article);continue;}
        const cv=el('button','Download CV',article);cv.type='button';
        cv.onclick=async()=>{
          if(!live())return;
          cv.disabled=true;
          try{
            const chunks=[];let offset=0,total;
            do{
              const r=await api('crm/list',{workAdmin:true,action:'agent_cv',data:{id:row.id,offset}});
              if(!live())return;
              if(!Number.isInteger(r.total)||r.total<10||r.total>524288||total&&total!==r.total)throw Error();
              total=r.total;
              const part=Uint8Array.from(atob(r.chunk),c=>c.charCodeAt(0));
              if(!part.length||part.length+offset>total)throw Error();
              chunks.push(part);offset+=part.length;
            }while(offset<total);
            const a=document.createElement('a');
            a.href=URL.createObjectURL(new Blob(chunks,{type:'application/pdf'}));
            a.download='Teyza-application-CV.pdf';a.click();
            setTimeout(()=>URL.revokeObjectURL(a.href),30000);
          }catch{if(live())cv.textContent='CV unavailable · Retry';}
          finally{cv.disabled=false;}
        };
      }
      for(const [name,next] of [['Previous',offset-20],['Next',offset+20]]){
        if(next<0||next>offset&&items.length<20)continue;
        const b=el('button',name,list);b.type='button';b.onclick=()=>void inbox(next);
      }
    }catch{if(live())list.textContent='Could not load applications. Refresh to try again.';}
  }
  void inbox(0);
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
