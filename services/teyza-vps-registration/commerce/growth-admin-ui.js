// Session-bound Admin growth centre. No raw payment credentials or
// applicant verification documents. All decisions use the secure review API.
var growthAdminSequence=0,growthAdminBusy=false;
// Decode already authenticated, scanner-normalized JPEG bytes directly into
// a canvas. No data URL, blob URL, remote image request or CSP exception.
// Fail closed: a missing or undecodable paid creative must not be published
// from this review screen.
async function renderGrowthAdCreative(parent,encoded,current){
 let bitmap=null;
 try{
  if(typeof encoded!=='string'||encoded.length>720000||!current())return false;
  const clean=encoded.replace(/\s/g,'');
  if(clean.length>700000||!(/^[A-Za-z0-9+/]+={0,2}$/).test(clean))return false;
  const bytes=Uint8Array.from(atob(clean),x=>x.charCodeAt(0));
  if(bytes.length<128||bytes.length>524288||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||bytes.at(-2)!==255||bytes.at(-1)!==217)return false;
  bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
  if(!current()||!Number.isInteger(bitmap.width)||!Number.isInteger(bitmap.height)||bitmap.width<1||bitmap.height<1||bitmap.width>6000||bitmap.height>6000||bitmap.width*bitmap.height>20000000)return false;
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Paid advertisement image for independent review');
  Object.assign(canvas.style,{width:'100%',maxWidth:'420px',height:'auto',borderRadius:'12px',display:'block'});
  const ctx=canvas.getContext('2d');if(!ctx)return false;
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  if(!current())return false;
  parent.append(canvas);return true;
 }catch{return false;}
 finally{bitmap?.close();}
}
function resetGrowthAdmin(){
 ++growthAdminSequence;growthAdminBusy=false;
 const panel=$('growth-admin-panel');if(panel){panel.hidden=true;$('growth-admin-results').replaceChildren();$('growth-admin-status').textContent='';}
}
function initGrowthAdmin(){
 const root=$('advertising-studio');
 if(!root||!isVerificationAdmin()||root.hidden)return;
 let panel=$('growth-admin-panel');
 if(!panel){
  const el=(tag,text,parent)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=String(text);parent.append(x);return x;};
  panel=el('section',undefined,root);panel.id='growth-admin-panel';panel.className='panel';
  el('h3','Campaign management',panel);
  el('p','Create and preview advertisements, review paid seller campaigns and track publication. Complimentary promotions are not recorded as payments.',panel);
  const refresh=el('button','Refresh advertisements',panel);refresh.type='button';refresh.onclick=()=>void loadGrowthAdmin();
  const notice=el('p','Loading your advertising workspace…',panel);notice.id='growth-admin-status';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');
  const results=el('div',undefined,panel);results.id='growth-admin-results';
  root.append(panel);
 }
 panel.hidden=false;
}
async function loadGrowthAdmin(){
 if(growthAdminBusy||!isVerificationAdmin()||!$('advertising-studio')||$('advertising-studio').hidden)return;
 const g=generation,seq=++growthAdminSequence,notice=$('growth-admin-status'),host=$('growth-admin-results');
 if(!host||!notice)return;
 const current=()=>g===generation&&seq===growthAdminSequence&&isVerificationAdmin()&&!$('advertising-studio').hidden&&!$('growth-admin-panel').hidden;
 growthAdminBusy=true;host.replaceChildren();notice.textContent='Loading advertising dashboard…';
 const el=(tag,text,parent)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=String(text??'—');parent.append(x);return x;};
 const nav=el('div',undefined,host);Object.assign(nav.style,{display:'flex',flexWrap:'wrap',gap:'10px',margin:'0 0 18px'});nav.setAttribute('aria-label','Advertising Studio sections');
 const studioButton=el('button','Create and manage ads',nav),reviewButton=el('button','Paid seller approvals',nav);
 studioButton.type=reviewButton.type='button';
 const studio=el('section',undefined,host),root=el('section',undefined,host);root.hidden=true;
 studio.id='advertising-create-manage';root.id='advertising-paid-review';
 const select=showStudio=>{if(!current())return;studio.hidden=!showStudio;root.hidden=showStudio;studioButton.setAttribute('aria-pressed',String(showStudio));reviewButton.setAttribute('aria-pressed',String(!showStudio));};
 studioButton.onclick=()=>select(true);reviewButton.onclick=()=>select(false);select(true);
 // The creator/gallery is independent of the legacy location and paid queue.
 try{await renderAdminAdStudio(studio,current);}catch{if(current())el('p','Creator could not load. Refresh advertisements to retry.',studio);}
 if(!current())return;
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
     if(g===generation&&isVerificationAdmin()&&!$('advertising-studio').hidden)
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
  const legacy=el('details',undefined,root);el('summary','Legacy GPS location reviews (not required to advertise)',legacy);
  if(!data.locations.length)el('p','No GPS submissions waiting for review.',legacy);
  for(const x of data.locations){
   const card=el('section',undefined,legacy);card.className='panel';el('h4',x.business,card);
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
   const preview=el('article',undefined,card);Object.assign(preview.style,{maxWidth:'420px',border:'1px solid #c9dbd1',borderRadius:'16px',padding:'14px',marginBottom:'12px',background:'#f5faf6'});el('small','SPONSORED · SHOPPER PREVIEW',preview);
   if(x.creativeRequired===true){
    const shown=await renderGrowthAdCreative(preview,x.imageBase64,current);
    if(!current())return;
    if(!shown){el('p','Creative image could not be displayed — publication held. Refresh in an up-to-date browser.',card);continue;}
   }
   el('h4',x.title,preview);if(x.offerPrice)el('strong',x.offerPrice,preview);if(x.area)el('p',x.area,preview);el('p',x.message,preview);el('small','View offer',preview);
   el('p',money(x.amountCents)+' · '+count(x.days)+' days · paid '+date(x.paidAt),card);
   if(x.locationReady!==true||x.listingActive!==true){el('p','Publication held: active listing and confirmed business address required.',card);continue;}
   actions(card,['I independently reviewed the advertisement image (where supplied), offer price, information, area and paid duration.'],'growth-ad-publish',x.id,false);
  }
  notice.textContent='Advertising Studio ready. Select Paid seller approvals to review submitted campaigns.';
 }catch(e){if(current()){el('p','Paid seller review unavailable. Refresh to retry. The creator and campaign gallery remain separate.',root);notice.textContent='Paid seller review unavailable; use Create and manage ads or refresh.';}}
 finally{if(current())growthAdminBusy=false;}
}

// Admin promotions deliberately use the original authenticated Admin API.
// Small chunks keep the existing per-request body and security limits intact.
async function renderAdminAdStudio(root,current){
 const el=(tag,text,parent)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text);parent.append(node);return node;};
 const endpoint='registrations/real/growth-ad-studio';
 const call=async payload=>{if(!current())throw Error('Session changed');const result=await api(endpoint,payload);if(!current())throw Error('Session changed');return result;};
 const section=el('section',undefined,root);section.className='panel';
 el('h3','Create an Admin advertisement',section);
 el('p','Official Teyza or owner-authorized complimentary business promotions. No customer charge or paid revenue is created. Another full Admin must approve before publication.',section);
 const status=el('p','',section);status.setAttribute('role','status');
 const form=el('form',undefined,section);const fields=el('fieldset',undefined,form);Object.assign(fields.style,{border:'0',padding:'0',margin:'0',minWidth:'0'});
 const layout=el('div',undefined,fields);Object.assign(layout.style,{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,280px),1fr))',gap:'16px',alignItems:'start'});
 const column=el('div',undefined,layout);
 const input=(label,tag,limit,placeholder)=>{const l=el('label',label,column);l.style.display='block';const node=el(tag,undefined,l);node.style.width='100%';node.maxLength=limit;node.placeholder=placeholder;node.required=true;return node;};
 const search=input('Find approved business','input',100,'Business name');search.type='search';search.required=false;
 const find=el('button','Find business',column);find.type='button';
 const business=input('Approved business','select',0,'');
 const address=el('p','',column);
 const image=input('Upload promotional image (JPG / PNG, up to 10 MB)','input',0,'');image.type='file';image.accept='image/jpeg,image/png';image.required=false;
 const title=input('Headline','input',80,'Your special offer');
 const price=input('Offer price','input',40,'R25 or Price on request');
 const area=input('Area / township','input',80,'Durban');
 const message=input('Advertisement information','textarea',240,'Tell shoppers about the offer');message.rows=3;
 const duration=input('Duration','select',0,'');for(let i=1;i<=52;i++){const o=el('option',(i*7)+' days',duration);o.value=String(i);}
 const note=input('Authorization / campaign reason','textarea',500,'Record the business owner’s permission or official Teyza campaign authorization');note.rows=3;
 const confirmLabel=el('label',undefined,column);const consent=el('input',undefined,confirmLabel);consent.type='checkbox';confirmLabel.append(' I confirm this complimentary promotion and image are authorized.');
 const submit=el('button','Save for independent approval',column);submit.type='submit';submit.disabled=true;
 const preview=el('article',undefined,layout);Object.assign(preview.style,{border:'1px solid #c9dbd1',borderRadius:'18px',padding:'16px',background:'#f5faf6',maxWidth:'420px',overflowWrap:'anywhere'});
 el('small','SPONSORED · SHOPPER PREVIEW',preview);
 const imageFrame=el('div',undefined,preview);const canvas=el('canvas',undefined,imageFrame);canvas.width=640;canvas.height=400;Object.assign(canvas.style,{width:'100%',height:'auto',borderRadius:'12px',background:'#dcebe1',display:'block'});canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Advertisement preview');
 const pvBusiness=el('p','Choose business',preview),pvPrice=el('strong','Your price',preview),pvArea=el('p','Your area',preview),pvTitle=el('h3','Your headline',preview),pvMessage=el('p','Your advertisement information',preview);el('strong','View offer',preview);
 let rows=[],bytes='',imageSequence=0,busy=false,offset=0;
 const gallery=el('div',undefined,section);
 const selected=()=>rows.find(x=>x.id===business.value);
 const valid=()=>Boolean(selected()&&bytes&&consent.checked&&title.value.trim().length>=5&&price.value.trim()&&area.value.trim().length>=2&&message.value.trim().length>=12&&note.value.trim().length>=12);
 const refreshPreview=()=>{pvBusiness.textContent=selected()?.name||'Choose business';pvPrice.textContent=price.value.trim()||'Your price';pvArea.textContent=area.value.trim()||'Your area';pvTitle.textContent=title.value.trim()||'Your headline';pvMessage.textContent=message.value.trim()||'Your advertisement information';submit.disabled=busy||!valid();};
 for(const field of [title,price,area,message,note,consent]){field.addEventListener('input',refreshPreview);field.addEventListener('change',refreshPreview);}
 business.onchange=()=>{area.value=selected()?.area||'';address.textContent=selected()?.address||'';refreshPreview();};
 image.onchange=async()=>{
  const seq=++imageSequence,file=image.files?.[0];bytes='';consent.checked=false;refreshPreview();const ctx=canvas.getContext('2d');ctx?.clearRect(0,0,640,400);if(!file)return;
  if(!ctx||!['image/jpeg','image/png'].includes(file.type)||file.size>10485760){status.textContent='Choose a JPG or PNG up to 10 MB.';return;}
  let bitmap;try{bitmap=await createImageBitmap(file);if(!current()||seq!==imageSequence)return;if(bitmap.width<320||bitmap.height<320)throw Error('small image');
   ctx.fillStyle='#fff';ctx.fillRect(0,0,640,400);const scale=Math.max(640/bitmap.width,400/bitmap.height),w=bitmap.width*scale,h=bitmap.height*scale;ctx.drawImage(bitmap,(640-w)/2,(400-h)/2,w,h);
   const encoded=canvas.toDataURL('image/jpeg',.78).split(',')[1];if(!encoded||encoded.length>699052)throw Error('large image');bytes=encoded;status.textContent='Photo ready. The final advertisement uses this crop.';
  }catch{if(current()&&seq===imageSequence){bytes='';ctx.clearRect(0,0,640,400);status.textContent='Choose a clear photo at least 320 × 320 pixels.';}}
  finally{bitmap?.close();if(current()&&seq===imageSequence)refreshPreview();}
 };
 async function card(parent,x,isStaff){
  const c=el('article',undefined,parent);Object.assign(c.style,{border:'1px solid #d3e2da',borderRadius:'14px',padding:'14px',minWidth:'0',overflowWrap:'anywhere'});
  el('small',isStaff?'ADMIN PROMOTION · '+x.state:'PAID SELLER · '+x.state,c);
  const shown=x.imageBase64?await renderGrowthAdCreative(c,x.imageBase64,current):!isStaff&&!x.creativeRequired;
  if(!current())return;
  if(!shown)el('p','Image unavailable; publication held.',c);
  el('strong',x.business,c);el('h4',x.title,c);if(x.offerPrice)el('strong',x.offerPrice,c);if(x.area)el('p',x.area,c);el('p',x.message,c);el('small','View offer',c);
  el('p',String(x.days)+' days · '+(isStaff?'Complimentary':'R'+(x.amountCents/100).toFixed(2)),c);
  if(x.startsAt&&x.endsAt)el('p','Published '+new Date(x.startsAt).toLocaleString('en-ZA')+' · ends '+new Date(x.endsAt).toLocaleString('en-ZA'),c);
  if(!isStaff)return;
  el('p','Authorization: '+x.authorizationNote,c);
  if(x.state==='pending_review'&&!x.canPublish)el('p','Awaiting another eligible full Admin to review.',c);
  if((shown&&x.canPublish)||x.canWithdraw){
   const review=el('textarea',undefined,c);review.placeholder='Independent review / withdrawal reason (12–500 characters)';review.maxLength=500;review.style.width='100%';
   const label=el('label',undefined,c),check=el('input',undefined,label);check.type='checkbox';label.append(' I confirm this decision.');
   const controls=[];let acting=false;
   const update=()=>{for(const b of controls)b.disabled=acting||!check.checked||review.value.trim().length<12;};check.onchange=update;review.oninput=update;
   const action=(text,decision)=>{const b=el('button',text,c);b.type='button';controls.push(b);b.onclick=async()=>{if(b.disabled||!current())return;acting=true;update();try{await call({action:'decide',id:x.id,decision,note:review.value.trim(),confirmed:true});status.textContent=decision==='publish'?'Advertisement approved and published.':'Advertisement withdrawn.';await load(offset);}catch{if(current())status.textContent='Decision not confirmed. Refresh before retrying.';}finally{acting=false;update();}};};
   if(shown&&x.canPublish)action('Approve and publish','publish');if(x.canWithdraw)action('Withdraw promotion','withdraw');update();
  }
 }
 async function load(page=0,filter=search.value.trim()){
  if(!current())return;
  const x=await call({action:'list',offset:page,search:filter});if(x.schema!==1||!Array.isArray(x.businesses)||!Array.isArray(x.staffAds)||!Array.isArray(x.paidAds))throw Error('Invalid studio');
  const old=business.value;rows=x.businesses;business.replaceChildren();const blank=el('option','Choose business',business);blank.value='';for(const b of rows){const o=el('option',b.name+' · '+(b.area||b.address||''),business);o.value=b.id;}
  if(rows.some(b=>b.id===old))business.value=old;else business.onchange();refreshPreview();
  offset=page;gallery.replaceChildren();el('h3','Admin promotions and published seller advertisements',gallery);
  const grid=el('div',undefined,gallery);Object.assign(grid.style,{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,260px),1fr))',gap:'12px'});
  for(const item of x.staffAds){if(!current())return;await card(grid,item,true);}for(const item of x.paidAds){if(!current())return;await card(grid,item,false);}
  if(!current())return;if(!x.staffAds.length&&!x.paidAds.length)el('p','No campaigns on this page.',gallery);
  const prev=el('button','Previous',gallery),next=el('button','Next',gallery);prev.type=next.type='button';prev.disabled=page===0;next.disabled=page+4>=Math.max(x.staffCount,x.paidCount);
  prev.onclick=()=>void load(Math.max(0,page-4)).catch(()=>{if(current())status.textContent='Unable to load campaigns.';});next.onclick=()=>void load(page+4).catch(()=>{if(current())status.textContent='Unable to load campaigns.';});
 }
 find.onclick=()=>void load(0).catch(()=>{if(current())status.textContent='Business search unavailable.';});
 form.onsubmit=async e=>{
  e.preventDefault();if(busy||!valid()||!current())return;busy=true;fields.disabled=true;refreshPreview();
  const id=crypto.randomUUID(),chosen=business.value,details={title:title.value.trim(),message:message.value.trim(),offerPrice:price.value.trim(),area:area.value.trim(),blocks:Number(duration.value),confirmed:true},authorization=note.value.trim();
  try{
   const raw=atob(bytes);await call({action:'begin',id,size:raw.length});
   for(let pos=0,index=0;pos<raw.length;pos+=4500,index++){await call({action:'chunk',id,index,base64:btoa(raw.slice(pos,pos+4500))});status.textContent='Uploading photo '+Math.min(100,Math.round((pos+4500)/raw.length*100))+'%';}
   status.textContent='Securely checking and saving photo…';const result=await call({action:'save',id,business:chosen,details,note:authorization});if(result.state!=='pending_review')throw Error('Unexpected state');
   status.textContent='Saved. Another full Admin can now approve and publish this advertisement.';form.reset();bytes='';++imageSequence;canvas.getContext('2d')?.clearRect(0,0,640,400);await load(0);
  }catch{if(current())status.textContent='Save not confirmed. Refresh campaigns before attempting another upload.';}
  finally{if(current()){busy=false;fields.disabled=false;refreshPreview();}}
 };
 try{await load(0);}catch{if(current())status.textContent='Admin advertising studio unavailable. Refresh the dashboard.';}
}
