// Session-bound Admin growth centre. No raw payment credentials or
// applicant verification documents. All decisions use the secure review API.
var growthAdminSequence=0,growthAdminBusy=false;
function resetGrowthAdmin(){
 ++growthAdminSequence;growthAdminBusy=false;
 const panel=$('growth-admin-panel');if(panel){panel.hidden=true;$('growth-admin-results').replaceChildren();$('growth-admin-status').textContent='';}
}
function initGrowthAdmin(){
 const root=$('real-business-review');
 if(!root||!isVerificationAdmin()||$('business-verification').hidden)return;
 let panel=$('growth-admin-panel');
 if(!panel){
  const el=(tag,text,parent)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=String(text);parent.append(x);return x;};
  panel=el('section',undefined,root);panel.id='growth-admin-panel';panel.className='panel';
  el('h3','Commerce and advertising',panel);
  el('p','Verify locations and publish paid campaigns. Existing listing fees and selling subscriptions remain separate.',panel);
  const refresh=el('button','Refresh commerce dashboard',panel);refresh.type='button';refresh.onclick=()=>void loadGrowthAdmin();
  const notice=el('p','Select Refresh to load the latest verified activity.',panel);notice.id='growth-admin-status';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  const results=el('div',undefined,panel);results.id='growth-admin-results';
  root.prepend(panel);
 }
 panel.hidden=false;
}
async function loadGrowthAdmin(){
 if(growthAdminBusy||!isVerificationAdmin()||$('business-verification').hidden)return;
 const g=generation,seq=++growthAdminSequence,notice=$('growth-admin-status'),root=$('growth-admin-results');
 if(!root||!notice)return;
 const current=()=>g===generation&&seq===growthAdminSequence&&isVerificationAdmin()&&!$('business-verification').hidden&&!$('real-business-review').hidden&&!$('growth-admin-panel').hidden;
 growthAdminBusy=true;root.replaceChildren();notice.textContent='Loading commerce dashboard…';
 const el=(tag,text,parent)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=String(text??'—');parent.append(x);return x;};
 const money=v=>Number.isSafeInteger(v)&&v>=0?'R'+(v/100).toFixed(2):'Unavailable';
 const count=v=>Number.isSafeInteger(v)&&v>=0?String(v):'Unavailable';
 const date=v=>{const d=new Date(v);return Number.isFinite(d.getTime())?d.toLocaleString('en-ZA',{timeZone:'Africa/Johannesburg'}):'Unavailable';};
 const actions=(parent,labels,action,id,location)=>{
  const checks=labels.map(label=>{const l=el('label',undefined,parent),c=el('input',undefined,l);c.type='checkbox';l.append(' '+label);l.style.display='block';l.style.margin='8px 0';return c;});
  const note=el('textarea',undefined,parent);note.maxLength=500;note.rows=2;note.placeholder='Independent review evidence / reason (12–500 characters)';note.setAttribute('aria-label','Independent review evidence or reason');note.style.width='100%';
  const status=el('p','',parent);status.setAttribute('role','status');
  let working=false;
  const buttons=[];
  const update=()=>{for(const b of buttons)b.disabled=working||!current()||note.value.trim().length<12||(b.dataset.confirm==='all'&&!checks.every(c=>c.checked));};
  const make=(label,decision,all)=>{
   const b=el('button',label,parent);b.type='button';b.dataset.confirm=all?'all':'reason';buttons.push(b);
   b.onclick=async()=>{
    if(!current()||b.disabled||working)return;
    working=true;update();status.textContent='Recording independent review…';
    try{
     const payload={id,note:note.value.trim(),confirmed:true};if(location)payload.decision=decision;
     const result=await api('registrations/real/'+action,payload);
     if(!current())return;
     const expected=location?(decision==='approve'?'approved':'needs_correction'):'published';
     if(result.state!==expected)throw Error('Decision not confirmed');
     growthAdminBusy=false;await loadGrowthAdmin();
     if(g===generation&&isVerificationAdmin()&&!$('business-verification').hidden)
      $('growth-admin-status').textContent=location?(decision==='approve'?'Location approved. Eligible advertising checkout will refresh automatically.':'Correction request recorded for the owner.'):'Paid advertisement published; purchased duration starts now.';
    }catch(e){if(current())status.textContent='Decision not confirmed. Refresh the dashboard before retrying; check eligibility and independent reviewer.';}
    finally{working=false;if(current())update();}
   };
  };
  make(location?'Approve location':'Approve and publish paid advertisement','approve',true);
  if(location)make('Request location correction','needs_correction',false);
  for(const c of checks)c.onchange=update;note.oninput=update;update();
 };
 try{
  const data=await api('registrations/real/growth-list',{});
  if(!current())return;
  if(data?.schema!==1||!data.totals||!Array.isArray(data.locations)||data.locations.length>50||!Array.isArray(data.advertisements)||data.advertisements.length>50)throw Error('Invalid commerce dashboard response');
  const t=data.totals,stats=el('div',undefined,root);Object.assign(stats.style,{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(140px,1fr))',gap:'10px'});
  for(const [label,value] of [['Awaiting GPS capture',count(t.awaitingCapture)],['Locations to review',count(t.locationsPending)],['Paid ads to publish',count(t.adsPending)],['Active ads',count(t.activeAds)],['Active selling',count(t.activeSelling)],['Selling payments',money(t.sellingInitialPaidCents)],['Selling renewals',money(t.sellingRenewalPaidCents)],['Advertising payments',money(t.advertisingPaidCents)]]){
   const item=el('div',undefined,stats);item.className='panel';el('strong',value,item);el('p',label,item);
  }
  el('p','Payment totals are verified gross commerce receipts recorded in Teyza, not historical listing payments, net settlement or a bank balance.',root);
  el('h4','Business locations awaiting review',root);
  if(!data.locations.length)el('p','No GPS submissions waiting for review.',root);
  for(const x of data.locations){
   const card=el('section',undefined,root);card.className='panel';el('h4',x.business,card);
   el('p',[x.address,x.area,x.city,x.province].filter(Boolean).join(' · '),card);
   el('p','Owner-captured GPS: '+x.latitude+', '+x.longitude+' · accuracy '+x.accuracyM+' m',card);
   el('p','Submitted '+date(x.submittedAt)+' · Advertising payment clearance: '+(x.advertisingClearance===true?'Yes':'Not cleared'),card);
   if(x.listingActive!==true){el('p','Inactive listing — review held.',card);continue;}
   actions(card,['I independently verified the owner-captured GPS against the actual business premises.','I checked the local directory and duplicate business records; no unresolved claim remains.'],'growth-location-decide',x.id,true);
  }
  el('h4','Paid advertisements awaiting publication',root);
  if(!data.advertisements.length)el('p','No verified paid campaigns awaiting publication.',root);
  for(const x of data.advertisements){
   const card=el('section',undefined,root);card.className='panel';el('h4',x.business,card);
   if(x.creativeRequired===true){
    if(typeof x.imageBase64!=='string'||x.imageBase64.replace(/\s/g,'').length>700000){el('p','Creative image unavailable — publication held.',card);continue;}
    const image=el('img',undefined,card);image.alt='Advertisement image for review';image.src='data:image/jpeg;base64,'+x.imageBase64.replace(/\s/g,'');Object.assign(image.style,{width:'100%',maxWidth:'420px',borderRadius:'12px',display:'block'});
   }
   el('strong',x.title,card);if(x.offerPrice)el('p','Advertised price: '+x.offerPrice,card);if(x.area)el('p','Advertised area: '+x.area,card);el('p',x.message,card);
   el('p',money(x.amountCents)+' · '+count(x.days)+' days · paid '+date(x.paidAt),card);
   if(x.locationReady!==true||x.listingActive!==true){el('p','Publication held: active listing and confirmed business address required.',card);continue;}
   actions(card,['I independently reviewed the advertisement image (where supplied), offer price, information, area and paid duration.'],'growth-ad-publish',x.id,false);
  }
  notice.textContent='Commerce dashboard loaded. Up to 50 locations and 8 paid advertisements are displayed; refresh after review.';
 }catch(e){if(current())notice.textContent='Commerce dashboard unavailable. Refresh to retry.';}
 finally{if(current())growthAdminBusy=false;}
}
