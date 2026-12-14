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
  Object.assign(canvas.style,{width:'100%',maxWidth:'420px',height:'auto',maxHeight:'155px',objectFit:'contain',borderRadius:'12px',display:'block'});
  const ctx=canvas.getContext('2d');if(!ctx)return false;
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  if(!current())return false;
  parent.append(canvas);return true;
 }catch{return false;}
 finally{bitmap?.close();}
}
// Match the compact mobile home-carousel card in every review surface.
function growthAdReviewPreview(parent,x,isStaff){
 const el=(tag,text,host)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=String(text??'');host.append(node);return node;};
 const preview=el('article',undefined,parent);
 Object.assign(preview.style,{display:'grid',gridTemplateColumns:'minmax(0,1fr) minmax(0,112px)',gap:'9px',maxWidth:'340px',minHeight:'195px',padding:'11px',background:'#fff',border:'1px solid #c4d8c8',borderRadius:'18px',boxSizing:'border-box',margin:'12px 0',overflowWrap:'anywhere',alignItems:'center'});
 const copy=el('div',undefined,preview);Object.assign(copy.style,{display:'flex',flexDirection:'column',gap:'4px',minWidth:'0',justifyContent:'center'});
 const label=el('small',isStaff?'SPONSORED · TEYZA':'SPONSORED',copy);Object.assign(label.style,{color:'#806000',fontWeight:'800',fontSize:'10px'});
 const title=el('strong',x.title,copy);Object.assign(title.style,{fontSize:'16px',lineHeight:'1.2',color:'#075b43',display:'-webkit-box',webkitLineClamp:'2',webkitBoxOrient:'vertical',overflow:'hidden'});
 let price;if(x.offerPrice){price=el('strong',x.offerPrice,copy);Object.assign(price.style,{fontSize:'17px',color:'#075b43',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'});}
 const business=el('strong',[x.business,x.area].filter(Boolean).join(' · '),copy);Object.assign(business.style,{fontSize:'11px',overflow:'hidden',whiteSpace:'nowrap',textOverflow:'ellipsis'});
 const message=el('div',x.message,copy);Object.assign(message.style,{fontSize:'12px',lineHeight:'1.35',maxHeight:'2.7em',overflow:'hidden'});
 const cta=el('strong',x.externalAdvertiser?'View offer →':'View business →',copy);Object.assign(cta.style,{color:'#075b43',fontSize:'14px',marginTop:'4px'});
 const photo=el('div',undefined,preview);Object.assign(photo.style,{height:'155px',background:'#f0f5f0',borderRadius:'12px',overflow:'hidden',display:'flex',alignItems:'center',justifyContent:'center'});
 teyzaTemplateBanner(preview,copy,photo,title,[label,price,cta],x.templateKey);
 return photo;
}
const teyzaAdTemplates=[["classic_teyza","Classic Sponsored","All businesses","#ffffff","#075b43","#075b43","#233e32","#eef5ef",false],["corporate_blue","Corporate Blue","Professional services / finance","#08355d","#ffffff","#7de5ff","#e6f5ff","#165f8b",false],["retail_sale","Retail & Furniture","Retail / wholesale","#173b39","#ffffff","#c7ef61","#e5f6e3","#315950",false],["food_dark","Restaurant Special","Food / takeaways","#171717","#ffffff","#ffd032","#fff5df","#39352b",true],["food_bright","Fresh Food Offer","Food / daily specials","#fff1d6","#59200b","#a12b1d","#59200b","#f9d18e",true],["training_workshop","Training & Events","Education / events","#242424","#ffffff","#ffad43","#fff4e9","#414141",false]];
const teyzaAdStyle=key=>teyzaAdTemplates.find(x=>x[0]===key)||teyzaAdTemplates[0];
function teyzaTemplateBanner(card,copy,photo,headline,accents,key){
 const t=teyzaAdStyle(key);
 Object.assign(card.style,{display:'grid',gridTemplateColumns:t[8]?'minmax(0,44%) minmax(0,1fr)':'minmax(0,1fr) minmax(0,44%)',background:t[3],color:t[6],borderColor:t[0]==='classic_teyza'?'#c4d8c8':t[3],gap:'10px',padding:'11px',borderRadius:'18px',alignItems:'center'});
 Object.assign(copy.style,{gridColumn:t[8]?'2':'1',gridRow:'1',color:t[6],minWidth:'0'});
 Object.assign(photo.style,{gridColumn:t[8]?'1':'2',gridRow:'1',background:t[7],height:'155px',borderRadius:'12px'});
 if(headline)headline.style.color=t[4];for(const node of accents)if(node)node.style.color=t[5];
}
function teyzaTemplateChooser(host,onSelect,initial='classic_teyza'){
 const buttons=new Map();let selected=teyzaAdStyle(initial)[0];
 Object.assign(host.style,{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,138px),1fr))',gap:'8px',margin:'8px 0 16px'});
 const select=(key,notify=true)=>{selected=teyzaAdStyle(key)[0];for(const [k,b] of buttons){b.setAttribute('aria-pressed',String(k===selected));b.style.border=k===selected?'2px solid #007e61':'1px solid #cfddd2';b.style.boxShadow=k===selected?'0 0 0 2px #c9ebdd':'none';}if(notify)onSelect(selected);};
 for(const t of teyzaAdTemplates){
  const b=document.createElement('button');b.type='button';Object.assign(b.style,{display:'block',minWidth:'0',textAlign:'left',padding:'7px',borderRadius:'12px',background:'#fff',color:'#163a34',minHeight:'0'});
  const mini=document.createElement('div');Object.assign(mini.style,{height:'62px',borderRadius:'8px',background:t[3],display:'flex',flexDirection:t[8]?'row-reverse':'row',gap:'4px',alignItems:'stretch',padding:'5px',overflow:'hidden'});
  const copy=document.createElement('div');Object.assign(copy.style,{flex:'1',minWidth:'0',display:'grid',alignContent:'center',gap:'4px'});
  const line=document.createElement('strong');line.textContent='SPECIAL OFFER';Object.assign(line.style,{fontSize:'8px',lineHeight:'1.1',color:t[4]});copy.append(line);
  const price=document.createElement('strong');price.textContent='R99';Object.assign(price.style,{fontSize:'14px',lineHeight:'1',color:t[5]});copy.append(price);
  const bar=document.createElement('div');Object.assign(bar.style,{height:'5px',width:'65%',background:t[5],borderRadius:'3px'});copy.append(bar);
  const art=document.createElement('div');art.textContent='IMAGE';Object.assign(art.style,{width:'43%',display:'grid',placeItems:'center',background:t[7],color:t[0]==='classic_teyza'?'#075b43':t[4],borderRadius:'5px',fontSize:'8px',fontWeight:'700'});
  mini.append(copy,art);const name=document.createElement('strong');name.textContent=t[1];Object.assign(name.style,{display:'block',fontSize:'11px',marginTop:'5px'});const cat=document.createElement('small');cat.textContent=t[2];Object.assign(cat.style,{display:'block',fontSize:'9px',color:'#52645a'});b.append(mini,name,cat);host.append(b);buttons.set(t[0],b);b.onclick=()=>select(t[0]);
 }
 select(selected,false);return {select,get value(){return selected;}};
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
  const checks=labels.map(label=>{const l=el('label',undefined,parent),c=el('input',undefined,l);c.type='checkbox';l.append(' '+label);l.style.display='block';Object.assign(l.style,{display:'flex',alignItems:'flex-start',gap:'10px',margin:'8px 0'});Object.assign(c.style,{width:'18px',height:'18px',minWidth:'18px',margin:'2px 0',flex:'none',accentColor:'#006b55'});return c;});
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
      $('growth-admin-status').textContent=location?(decision==='approve'?'Location approved. Eligible advertising checkout will refresh automatically.':'Correction request recorded for the owner.'):'Advertisement published. A revised paid campaign keeps its original end date.';
    }catch(e){if(current())status.textContent='Decision not confirmed. Refresh the dashboard before retrying; check eligibility and campaign eligibility.';}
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
  el('h4','Paid seller campaigns and advertisement edits awaiting approval',root);
  if(!data.advertisements.length)el('p','No verified paid campaigns awaiting publication.',root);
  for(const x of data.advertisements){
   const card=el('section',undefined,root);card.className='panel';el('h4',x.business,card);if(x.revisionReview)el('p','Owner edit · existing payment and end date retained',card);
   const preview=growthAdReviewPreview(card,x,false);
   if(x.creativeRequired===true){
    const shown=await renderGrowthAdCreative(preview,x.imageBase64,current);
    if(!current())return;
    if(!shown){el('p','Creative image could not be displayed — publication held. Refresh in an up-to-date browser.',card);continue;}
   }
   if(x.creativeRequired!==true)el('span','Offer',preview);
   el('p','Full advertisement: '+x.title+' · '+x.message,card);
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
 el('p','Create complimentary advertisements for any business, organization or event. A Teyza listing is optional. Admin-created advertisements do not create a customer charge. Self-service seller advertisements still require payment and Admin approval.',section);
 const status=el('p','',section);status.setAttribute('role','status');
 const form=el('form',undefined,section);form.noValidate=true;const fields=el('fieldset',undefined,form);Object.assign(fields.style,{border:'0',padding:'0',margin:'0',minWidth:'0'});
 const layout=el('div',undefined,fields);Object.assign(layout.style,{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,280px),1fr))',gap:'16px',alignItems:'start'});
 const column=el('div',undefined,layout);
 const input=(label,tag,limit,placeholder)=>{const l=el('label',label,column);l.style.display='block';const node=el(tag,undefined,l);node.style.width='100%';if(limit>0)node.maxLength=limit;node.placeholder=placeholder;node.required=true;return node;};
 const search=input('Find approved business','input',100,'Business name');search.type='search';search.required=false;
 const find=el('button','Find business',column);find.type='button';
 const business=input('Advertiser / business','select',0,'');
 const externalName=input('Advertiser name (not listed on Teyza)','input',100,'Business, organization or event name');externalName.required=false;externalName.parentElement.hidden=true;externalName.parentElement.style.display='none';
 const external=()=>business.value==='external';
 const address=el('p','',column);const pinPanel=el('details',undefined,column);pinPanel.hidden=true;el('summary','Publish verified business on map (optional)',pinPanel);el('p','Only publish coordinates independently checked against the saved premises address. This does not affect advertising checkout.',pinPanel);
 const addressMap=el('a','Find saved business address on map',pinPanel);addressMap.target='_blank';addressMap.rel='noopener noreferrer';
 const pinFields=el('div',undefined,pinPanel);const pinInput=(label)=>{const l=el('label',label,pinFields);const x=el('input',undefined,l);x.type='text';x.inputMode='decimal';return x;};const latitude=pinInput('Verified latitude'),longitude=pinInput('Verified longitude');const pinLink=el('input',undefined,pinFields);pinLink.type='url';pinLink.placeholder='Optional: paste OpenStreetMap link with map coordinates';pinLink.setAttribute('aria-label','Verified map link');pinLink.onchange=()=>{try{const u=new URL(pinLink.value.trim());if(u.protocol!=='https:'||!['www.openstreetmap.org','openstreetmap.org'].includes(u.hostname))throw Error();const match=u.hash.match(/^#map=([0-9]+)\/(-?[0-9.]+)\/(-?[0-9.]+)/);const lat=u.searchParams.get('mlat')||match?.[2],lon=u.searchParams.get('mlon')||match?.[3];if(!lat||!lon||Number(lat)<-35||Number(lat)>-22||Number(lon)<16||Number(lon)>34||!Number.isFinite(Number(lat))||!Number.isFinite(Number(lon)))throw Error();latitude.value=lat;longitude.value=lon;pinButton.disabled=!pinValid();}catch{status.textContent='Use an OpenStreetMap link containing the verified coordinates, or enter the two coordinates directly.';}};
 const pinNote=el('textarea',undefined,pinFields);pinNote.placeholder='Record source and how you verified the premises';pinNote.maxLength=500;pinNote.setAttribute('aria-label','Map location verification reference');const pinLabel=el('label',undefined,pinFields),pinCheck=el('input',undefined,pinLabel);pinCheck.type='checkbox';Object.assign(pinLabel.style,{display:'flex',gap:'8px',alignItems:'flex-start'});Object.assign(pinCheck.style,{width:'18px',height:'18px',minWidth:'18px',margin:'2px 0'});pinLabel.append(' I verified the exact premises and its map location.');const pinButton=el('button','Publish Teyza Verified map marker',pinFields);pinButton.type='button';pinButton.disabled=true;
 const pinValid=()=>selected()?.mapPending===true&&latitude.value.trim()!==''&&longitude.value.trim()!==''&&Number.isFinite(Number(latitude.value))&&Number(latitude.value)>=-35&&Number(latitude.value)<=-22&&Number.isFinite(Number(longitude.value))&&Number(longitude.value)>=16&&Number(longitude.value)<=34&&pinNote.value.trim().length>=12&&pinCheck.checked;
 for(const field of [latitude,longitude,pinNote,pinCheck]){field.addEventListener('input',()=>pinButton.disabled=!pinValid());field.addEventListener('change',()=>pinButton.disabled=!pinValid());}
 pinButton.onclick=async()=>{if(!current()||!pinValid())return;pinButton.disabled=true;try{await call({action:'map-pin',business:business.value,latitude:Number(latitude.value),longitude:Number(longitude.value),note:pinNote.value.trim(),confirmed:true});status.textContent='Verified business map marker published. Refresh the App.';await load(offset);}catch{if(current())status.textContent='Map location was not accepted. Verify the address and eligibility.';}finally{if(current())pinButton.disabled=!pinValid();}};
 el('h4','Choose your advertisement design',column);const templateHost=el('div',undefined,column);const templateChooser=teyzaTemplateChooser(templateHost,()=>refreshPreview());
 const profilePanel=el('details',undefined,column);profilePanel.hidden=true;el('summary','Public business profile · about, photo and contacts',profilePanel);
 el('p','Publish the owner-authorized public storefront image and verified business contact channels. Private verification documents and selfies are never published.',profilePanel);
 const profileState=el('p','',profilePanel);
 const publicPreview=el('img',undefined,profilePanel);publicPreview.alt='Current public business photo';publicPreview.hidden=true;Object.assign(publicPreview.style,{maxWidth:'220px',width:'100%',height:'140px',objectFit:'contain'});
 el('label','About my business',profilePanel);
 const about=el('textarea',undefined,profilePanel);about.maxLength=1000;about.rows=4;about.setAttribute('aria-label','About my business');about.placeholder='Describe this business, its products and services';
 const aboutLabel=el('label',undefined,profilePanel),aboutConsent=el('input',undefined,aboutLabel);aboutConsent.type='checkbox';Object.assign(aboutConsent.style,{width:'18px',height:'18px'});aboutLabel.append(' Owner authorized this exact public description.');
 const aboutNote=el('textarea',undefined,profilePanel);aboutNote.maxLength=500;aboutNote.placeholder='Record owner authorization / reference';
 const aboutButton=el('button','Publish About my business',profilePanel);aboutButton.type='button';aboutButton.disabled=true;
 const profileImage=el('input',undefined,profilePanel);profileImage.type='file';profileImage.accept='image/jpeg,image/png';profileImage.setAttribute('aria-label','Public storefront photo');
 const photoLabel=el('label',undefined,profilePanel),photoConsent=el('input',undefined,photoLabel);photoConsent.type='checkbox';Object.assign(photoConsent.style,{width:'18px',height:'18px',margin:'2px 8px 2px 0'});photoLabel.append(' Owner authorized this exact storefront photograph for public display.');
 const photoNote=el('textarea',undefined,profilePanel);photoNote.placeholder='Record owner photo permission / reference';photoNote.maxLength=500;
 const photoButton=el('button','Publish storefront photo',profilePanel);photoButton.type='button';photoButton.disabled=true;
 const contacts=el('fieldset',undefined,profilePanel);el('legend','Public contact channels',contacts);
 const toggle=(label)=>{const l=el('label',undefined,contacts);Object.assign(l.style,{display:'flex',gap:'8px',alignItems:'center'});const c=el('input',undefined,l);c.type='checkbox';Object.assign(c.style,{width:'18px',height:'18px',margin:'2px 0'});l.append(label);return c;};
 const callCheck=toggle('Enable calls to verified public business number'),chatCheck=toggle('Publish verified WhatsApp number'),contactConsent=toggle('Owner authorized the selected public contact settings');
 const contactNote=el('textarea',undefined,contacts);contactNote.placeholder='Record owner authorization / reference';contactNote.maxLength=500;
 const contactButton=el('button','Save public contact settings',contacts);contactButton.type='button';contactButton.disabled=true;
 let profileBusy=false;
 const refreshProfile=()=>{const b=selected(),p=b?.publicProfile;profilePanel.hidden=!b;profileState.textContent=p?'Photo: '+(p.logoUrl?'Published':'Not published')+' · Call: '+(p.callPublished?'Enabled':'Not published')+' · Teyza chat: Required · WhatsApp: '+(p.chatPublished?'Published':'Not published'):'';photoButton.disabled=busy||profileBusy||!b||!profileImage.files?.[0]||!photoConsent.checked||photoNote.value.trim().length<12;contactButton.disabled=busy||profileBusy||!b||!contactConsent.checked||contactNote.value.trim().length<12;aboutButton.disabled=busy||profileBusy||!b||!aboutConsent.checked||aboutNote.value.trim().length<12;};
 for(const field of [about,aboutConsent,aboutNote,profileImage,photoConsent,photoNote,callCheck,chatCheck,contactConsent,contactNote]){field.addEventListener('change',refreshProfile);field.addEventListener('input',refreshProfile);}
 aboutButton.onclick=async()=>{if(aboutButton.disabled||!current())return;const chosen=business.value;profileBusy=true;refreshProfile();try{const result=await call({action:'profile-about',business:chosen,about:about.value.trim().replace(/\s+/g,' '),note:aboutNote.value.trim(),confirmed:true});if(result.state!=='published')throw Error('Description publication not confirmed');status.textContent='About my business published. Refresh Teyza App.';aboutConsent.checked=false;aboutNote.value='';await load(offset);}catch{if(current())status.textContent='Description publication not confirmed. Verify owner consent and independent Admin eligibility.';}finally{profileBusy=false;if(current())refreshProfile();}};
 photoButton.onclick=async()=>{if(photoButton.disabled||!current())return;const chosen=business.value,file=profileImage.files[0],authorization=photoNote.value.trim();profileBusy=true;refreshProfile();refreshPreview();let bitmap;
 try{if(!['image/jpeg','image/png'].includes(file.type)||file.size>10485760)throw Error('Choose a JPG or PNG up to 10 MB.');bitmap=await createImageBitmap(file);if(bitmap.width<320||bitmap.height<320)throw Error('Use a photo at least 320 × 320 pixels.');const c=document.createElement('canvas');const scale=Math.min(1,900/Math.max(bitmap.width,bitmap.height));c.width=Math.round(bitmap.width*scale);c.height=Math.round(bitmap.height*scale);const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bitmap,0,0,c.width,c.height);const raw=atob(c.toDataURL('image/jpeg',.75).split(',')[1]);if(raw.length>524288)throw Error('Use a smaller public photograph.');
 const id=crypto.randomUUID();await call({action:'begin',id,size:raw.length});for(let pos=0,index=0;pos<raw.length;pos+=4500,index++){await call({action:'chunk',id,index,base64:btoa(raw.slice(pos,pos+4500))});status.textContent='Uploading authorized storefront photo '+Math.min(100,Math.round((pos+4500)/raw.length*100))+'%';}
 const result=await call({action:'save',id,business:chosen,photo:true,note:authorization,confirmed:true});if(result.state!=='published')throw Error('Photo publication not confirmed.');status.textContent='Public storefront photograph published. Refresh Teyza App.';profileImage.value='';photoConsent.checked=false;photoNote.value='';await load(offset);
 }catch(e){if(current())status.textContent='Photo not confirmed. Check image, owner authorization and independent Admin eligibility before retrying.';}finally{bitmap?.close();profileBusy=false;if(current()){refreshProfile();refreshPreview();}}};
 contactButton.onclick=async()=>{if(contactButton.disabled||!current())return;profileBusy=true;refreshProfile();refreshPreview();try{await call({action:'profile-contacts',business:business.value,call:callCheck.checked,chat:chatCheck.checked,note:contactNote.value.trim(),confirmed:true});status.textContent='Authorized public contact settings saved. Refresh Teyza App.';contactConsent.checked=false;contactNote.value='';await load(offset);}catch{if(current())status.textContent='Contact publication not confirmed. Only verified phone and consented, verified WhatsApp numbers can be enabled.';}finally{profileBusy=false;if(current()){refreshProfile();refreshPreview();}}};
 const image=input('Upload promotional image (JPG / PNG, up to 10 MB)','input',0,'');image.type='file';image.accept='image/jpeg,image/png';image.required=false;
 const title=input('Headline','input',80,'Your special offer');
 const price=input('Offer price','input',40,'R25 or Price on request');
 const area=input('Area / township','input',80,'Durban');
 const message=input('Advertisement information','textarea',240,'Tell shoppers about the offer');message.rows=3;
 const duration=input('Duration','select',0,'');for(let i=1;i<=52;i++){const o=el('option',(i*7)+' days',duration);o.value=String(i);}
 const note=input('Authorization reference (optional)','textarea',500,'Optional: record the source of permission');note.rows=2;note.required=false;
 const confirmLabel=el('label',undefined,column);Object.assign(confirmLabel.style,{display:'flex',alignItems:'flex-start',gap:'10px',margin:'12px 0'});const consent=el('input',undefined,confirmLabel);consent.type='checkbox';Object.assign(consent.style,{width:'18px',height:'18px',minWidth:'18px',margin:'2px 0',flex:'none',accentColor:'#006b55'});confirmLabel.append(' I confirm this complimentary promotion and image are authorized.');
 const submit=el('button','Save draft for approval',column);submit.type='submit';submit.disabled=true;const publishButton=el('button','Save & publish',column);publishButton.type='submit';publishButton.disabled=true;Object.assign(publishButton.style,{background:'#006b55',color:'#fff',marginLeft:'8px'});
 const device=el('aside',undefined,layout);Object.assign(device.style,{position:'sticky',top:'16px',maxWidth:'364px',width:'100%',boxSizing:'border-box',border:'1px solid #c9dbd1',borderRadius:'26px',padding:'12px',background:'#f4f8f5'});
 el('small','LIVE APP PREVIEW · HOME CAROUSEL',device);
 const preview=el('article',undefined,device);Object.assign(preview.style,{display:'grid',gridTemplateColumns:'minmax(0,1fr) minmax(0,112px)',gap:'9px',background:'#fff',padding:'11px',border:'1px solid #c4d8c8',borderRadius:'18px',minHeight:'195px',boxSizing:'border-box',marginTop:'12px',overflowWrap:'anywhere'});
 const copy=el('div',undefined,preview);Object.assign(copy.style,{display:'flex',flexDirection:'column',minWidth:'0',justifyContent:'center',gap:'4px'});
 const sponsored=el('small','SPONSORED · TEYZA',copy);Object.assign(sponsored.style,{color:'#806000',fontWeight:'800',fontSize:'10px'});
 const pvTitle=el('strong','Your headline',copy);Object.assign(pvTitle.style,{fontSize:'16px',lineHeight:'1.2',color:'#075b43'});
 const pvPrice=el('strong','Your price',copy);Object.assign(pvPrice.style,{fontSize:'17px',color:'#075b43'});
 const pvBusiness=el('strong','Choose business',copy);pvBusiness.style.fontSize='11px';
 const pvArea=el('small','Your area',copy);pvArea.style.fontSize='11px';
 const pvMessage=el('div','Your advertisement information',copy);Object.assign(pvMessage.style,{fontSize:'12px',lineHeight:'1.35',maxHeight:'2.7em',overflow:'hidden'});
 const cta=el('strong','View business →',copy);Object.assign(cta.style,{color:'#075b43',fontSize:'12px',marginTop:'4px'});
 const imageFrame=el('div',undefined,preview);Object.assign(imageFrame.style,{position:'relative',borderRadius:'12px',background:'#f0f5f0',overflow:'hidden',display:'flex',alignItems:'center'});
 const canvas=el('canvas',undefined,imageFrame);canvas.width=640;canvas.height=400;Object.assign(canvas.style,{width:'100%',height:'155px',objectFit:'contain',display:'block'});canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Advertisement preview');
 el('small','The full image is preserved. Linked adverts open a Teyza business; independent adverts open offer details.',device);
 let rows=[],bytes='',imageSequence=0,busy=false,offset=0,attempt=null;
 const gallery=el('div',undefined,section);
 const selected=()=>rows.find(x=>x.id===business.value);const advertiserReady=()=>external()?externalName.value.trim().length>=2:!!selected();
 const valid=()=>Boolean(advertiserReady()&&bytes&&consent.checked&&title.value.trim().length>=5&&price.value.trim()&&area.value.trim().length>=2&&message.value.trim().length>=12);
 const missing=el('p','',column);missing.setAttribute('role','status');Object.assign(missing.style,{color:'#526b5c',fontSize:'12px'});
 const refreshPreview=()=>{pvBusiness.textContent=external()?(externalName.value.trim()||'Advertiser name'):(selected()?.name||'Choose business');cta.textContent=external()?'View offer →':'View business →';pvPrice.textContent=price.value.trim()||'Your price';pvArea.textContent=area.value.trim()||'Your area';pvTitle.textContent=title.value.trim()||'Your headline';pvMessage.textContent=message.value.trim()||'Your advertisement information';teyzaTemplateBanner(preview,copy,imageFrame,pvTitle,[sponsored,pvPrice,cta],templateChooser.value);submit.disabled=publishButton.disabled=busy||profileBusy||!valid();const pending=[!advertiserReady()?(external()?'advertiser name':'choose advertiser'):null,!bytes?'image':null,title.value.trim().length<5?'headline (5 characters)':null,!price.value.trim()?'offer price':null,area.value.trim().length<2?'area':null,message.value.trim().length<12?'information (12 characters)':null,!consent.checked?'authorization confirmation':null].filter(Boolean);missing.textContent=pending.length?'Complete: '+pending.join(', ')+'.':'Ready. Save a draft or publish now.';};
 for(const field of [title,price,area,message,note,consent,externalName]){field.addEventListener('input',refreshPreview);field.addEventListener('change',refreshPreview);}
 business.onchange=()=>{externalName.parentElement.hidden=!external();externalName.parentElement.style.display=external()?'block':'none';if(!external())area.value=selected()?.area||'';address.textContent=selected()?.address||'';pinPanel.hidden=selected()?.mapPending!==true;addressMap.href='https://www.openstreetmap.org/search?query='+encodeURIComponent([selected()?.address,selected()?.area,selected()?.city,'South Africa'].filter(Boolean).join(', '));latitude.value=longitude.value=pinNote.value=pinLink.value='';profileImage.value='';about.value=selected()?.publicProfile?.aboutBusiness||'';aboutConsent.checked=false;aboutNote.value='';const logo=selected()?.publicProfile?.logoUrl||'';publicPreview.hidden=!/^https:\/\/teyza\.co\.za\/public-business-logos\/[a-f0-9-]{36}-[a-f0-9]{64}\.jpg$/.test(logo);if(publicPreview.hidden)publicPreview.removeAttribute('src');else publicPreview.src=logo;photoConsent.checked=contactConsent.checked=false;photoNote.value=contactNote.value='';callCheck.checked=selected()?.publicProfile?.callPublished===true;chatCheck.checked=selected()?.publicProfile?.chatPublished===true;refreshProfile();pinCheck.checked=false;pinButton.disabled=true;refreshPreview();};
 image.onchange=async()=>{
  const seq=++imageSequence,file=image.files?.[0];bytes='';consent.checked=false;refreshPreview();const ctx=canvas.getContext('2d');ctx?.clearRect(0,0,640,400);if(!file)return;
  if(!ctx||!['image/jpeg','image/png'].includes(file.type)||file.size>10485760){status.textContent='Choose a JPG or PNG up to 10 MB.';return;}
  let bitmap;try{bitmap=await createImageBitmap(file);if(!current()||seq!==imageSequence)return;if(bitmap.width<320||bitmap.height<320)throw Error('small image');
   ctx.fillStyle='#fff';ctx.fillRect(0,0,640,400);const scale=Math.min(640/bitmap.width,400/bitmap.height),w=bitmap.width*scale,h=bitmap.height*scale;ctx.drawImage(bitmap,(640-w)/2,(400-h)/2,w,h);
   const encoded=canvas.toDataURL('image/jpeg',.78).split(',')[1];if(!encoded||encoded.length>699052)throw Error('large image');bytes=encoded;status.textContent='Photo ready. The complete artwork is preserved without cropping.';
  }catch{if(current()&&seq===imageSequence){bytes='';ctx.clearRect(0,0,640,400);status.textContent='Choose a clear photo at least 320 × 320 pixels.';}}
  finally{bitmap?.close();if(current()&&seq===imageSequence)refreshPreview();}
 };
 async function card(parent,x,isStaff){
  const c=el('article',undefined,parent);Object.assign(c.style,{border:'1px solid #d3e2da',borderRadius:'14px',padding:'14px',minWidth:'0',overflowWrap:'anywhere'});
  el('small',isStaff?'ADMIN PROMOTION · '+x.state:'PAID SELLER · '+x.state,c);
  const preview=growthAdReviewPreview(c,x,isStaff);
  const shown=x.imageBase64?await renderGrowthAdCreative(preview,x.imageBase64,current):!isStaff&&!x.creativeRequired;
  if(!x.imageBase64&&shown)el('span','Offer',preview);
  if(!current())return;
  if(!shown)el('p','Image unavailable; publication held.',c);
  el('p','Full advertisement: '+x.title+' · '+x.message,c);
  el('p',String(x.days)+' days · '+(isStaff?'Complimentary':'R'+(x.amountCents/100).toFixed(2)),c);
  if(x.startsAt&&x.endsAt)el('p','Published '+new Date(x.startsAt).toLocaleString('en-ZA')+' · ends '+new Date(x.endsAt).toLocaleString('en-ZA'),c);
  if(!isStaff)return;
  el('p','Authorization: '+x.authorizationNote,c);
  if(x.state==='pending_review'&&!x.canPublish)el('p','Publication is held until the campaign meets the requirements.',c);
  if((shown&&x.canPublish)||x.canWithdraw){
   const review=el('textarea',undefined,c);review.placeholder='Review / withdrawal reason (12–500 characters)';review.maxLength=500;review.style.width='100%';
   const label=el('label',undefined,c),check=el('input',undefined,label);check.type='checkbox';Object.assign(label.style,{display:'flex',gap:'10px',alignItems:'flex-start'});Object.assign(check.style,{width:'18px',height:'18px',flex:'none',margin:'2px 0',accentColor:'#006b55'});label.append(' I confirm this decision.');
   const controls=[];let acting=false;
   const update=()=>{for(const b of controls)b.disabled=acting||!check.checked||(b.dataset.decision==='withdraw'&&review.value.trim().length<12);};check.onchange=update;review.oninput=update;
   const action=(text,decision)=>{const b=el('button',text,c);b.type='button';b.dataset.decision=decision;controls.push(b);b.onclick=async()=>{if(b.disabled||!current())return;acting=true;update();try{await call({action:'decide',id:x.id,decision,note:review.value.trim().length>=12?review.value.trim():'Full Admin confirmed the final advertisement for publication.',confirmed:true});status.textContent=decision==='publish'?'Advertisement approved and published.':'Advertisement withdrawn.';await load(offset);}catch{if(current())status.textContent='Decision not confirmed. Refresh before retrying.';}finally{acting=false;update();}};};
   if(shown&&x.canPublish)action('Approve and publish','publish');if(x.canWithdraw)action('Withdraw promotion','withdraw');update();
  }
 }
 async function load(page=0,filter=search.value.trim()){
  if(!current())return;
  const x=await call({action:'list',offset:page,search:filter});if(x.schema!==1||!Array.isArray(x.businesses)||!Array.isArray(x.staffAds)||!Array.isArray(x.paidAds))throw Error('Invalid studio');
  const old=business.value;rows=x.businesses;business.replaceChildren();const blank=el('option','Choose advertiser',business);blank.value='';const independent=el('option','Other advertiser / not listed on Teyza',business);independent.value='external';for(const b of rows){const o=el('option',b.name+' · '+(b.area||b.address||''),business);o.value=b.id;}
  if(old==='external'||rows.some(b=>b.id===old)){business.value=old;pinPanel.hidden=selected()?.mapPending!==true;externalName.parentElement.hidden=!external();externalName.parentElement.style.display=external()?'block':'none';}else business.onchange();refreshProfile();refreshPreview();
  offset=page;gallery.replaceChildren();el('h3','Admin promotions and published seller advertisements',gallery);
  const grid=el('div',undefined,gallery);Object.assign(grid.style,{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,260px),1fr))',gap:'12px'});
  for(const item of x.staffAds){if(!current())return;await card(grid,item,true);}for(const item of x.paidAds){if(!current())return;await card(grid,item,false);}
  if(!current())return;if(!x.staffAds.length&&!x.paidAds.length)el('p','No campaigns on this page.',gallery);
  const prev=el('button','Previous',gallery),next=el('button','Next',gallery);prev.type=next.type='button';prev.disabled=page===0;next.disabled=page+4>=Math.max(x.staffCount,x.paidCount);
  prev.onclick=()=>void load(Math.max(0,page-4)).catch(()=>{if(current())status.textContent='Unable to load campaigns.';});next.onclick=()=>void load(page+4).catch(()=>{if(current())status.textContent='Unable to load campaigns.';});
 }
 find.onclick=()=>void load(0).catch(()=>{if(current())status.textContent='Business search unavailable.';});
 form.onsubmit=async e=>{
  e.preventDefault();if(busy||!valid()||!current())return;
  const publish=e.submitter===publishButton,chosen=external()?null:business.value,details={...(external()?{advertiserName:externalName.value.trim()}:{}),title:title.value.trim(),message:message.value.trim(),offerPrice:price.value.trim(),area:area.value.trim(),blocks:Number(duration.value),confirmed:true,templateKey:templateChooser.value};
  const authorization=note.value.trim().length>=12?note.value.trim():'Admin confirmed authorization for this complimentary business promotion.';
  const fingerprint=JSON.stringify([chosen,details,authorization,bytes]);if(!attempt||attempt.fingerprint!==fingerprint)attempt={id:crypto.randomUUID(),fingerprint};
  const id=attempt.id;busy=true;fields.disabled=true;refreshPreview();let phase='Starting secure image upload';
  try{
   status.textContent=phase+'…';const raw=atob(bytes);await call({action:'begin',id,size:raw.length});
   phase='Uploading photo';for(let pos=0,index=0;pos<raw.length;pos+=4500,index++){await call({action:'chunk',id,index,base64:btoa(raw.slice(pos,pos+4500))});status.textContent=phase+' '+Math.min(100,Math.round((pos+4500)/raw.length*100))+'%';}
   phase='Checking image and saving advertisement';status.textContent=phase+'…';const payload={action:'save',id,business:chosen,details,note:authorization};if(publish)payload.publish=true;
   const result=await call(payload);if(!['pending_review','published'].includes(result.state))throw Error('Unexpected state');
   status.textContent=result.state==='published'?'Advertisement published. It is now eligible for the shopper App.':publish?'Advertisement saved, but publication is held. Review the campaign below.':'Draft saved. Approve and publish below.';
   form.reset();business.onchange();bytes='';attempt=null;++imageSequence;templateChooser.select('classic_teyza',false);canvas.getContext('2d')?.clearRect(0,0,640,400);
   // Do not clear a confirmed save if gallery refresh fails.
   try{search.value='';await load(0);}catch{if(current())status.textContent+=' Refresh advertisements to see the campaign.';}
  }catch(e){if(current())status.textContent=phase+' failed. Your form is retained. If your session expired, sign in again and check the campaign gallery before retrying.';}
  finally{if(current()){busy=false;fields.disabled=false;refreshPreview();}}
 };
 try{await load(0);}catch{if(current())status.textContent='Admin advertising studio unavailable. Refresh the dashboard.';}
}


// Locality shortcuts use the existing province-restricted directory lookup.
// This starter catalogue is intentionally not represented as exhaustive.
const teyzaLocalityChoices={
 "Eastern Cape":{"Buffalo City":["East London","Mdantsane","Dimbaza","Duncan Village","Ginsberg","Qonce","Zwelitsha"],"Nelson Mandela Bay":["Gqeberha","Motherwell","KwaZakhele","New Brighton","Zwide","Uitenhage","Kwanobuhle"],"Other towns and townships":["Mthatha","Butterworth","Komani","Makhanda","Alice","Bizana","Lusikisiki","Port St Johns","Sterkspruit"]},
 "Free State":{"Mangaung":["Bloemfontein","Botshabelo","Thaba Nchu","Heidedal","Batho","Rocklands"],"Other towns and townships":["Welkom","Thabong","Virginia","Odendaalsrus","Kroonstad","Maokeng","Sasolburg","Zamdela","Harrismith","Phuthaditjhaba","Bethlehem","Bohlokong"]},
 "Gauteng":{"Johannesburg":["Soweto","Alexandra","Diepsloot","Orange Farm","Lenasia","Cosmo City","Dobsonville","Protea Glen","Diepkloof","Meadowlands"],"Tshwane":["Mamelodi","Soshanguve","Ga-Rankuwa","Atteridgeville","Hammanskraal","Mabopane","Pretoria"],"Ekurhuleni":["Tembisa","Katlehong","Thokoza","Vosloorus","Daveyton","Duduza","Tsakane","KwaThema"],"Other towns and townships":["Sebokeng","Evaton","Sharpeville","Kagiso","Mohlakeng","Bekkersdal","Khutsong","Vereeniging"]},
 "KwaZulu-Natal":{"eThekwini":["Durban","KwaMashu","Inanda","Ntuzuma","Umlazi","Lamontville","Clermont","KwaDabeka","Avoca Hills","Mount Edgecombe","Phoenix","Newlands East","Chesterville","Cato Manor","Mpumalanga","KwaNdengezi"],"Pietermaritzburg and Midlands":["Pietermaritzburg","Imbali","Edendale","Sobantu","Ashdown","Howick","Mpophomeni"],"Other towns and townships":["Richards Bay","Empangeni","Esikhaleni","Ngwelezana","Newcastle","Madadeni","Osizweni","Ladysmith","Ezakheni","Dundee","Ulundi","Vryheid","Port Shepstone","Gamalakhe","KwaDukuza","Mandeni"]},
 "Limpopo":{"Polokwane area":["Polokwane","Seshego","Mankweng","Lebowakgomo","Mokopane","Mahwelereng"],"Other towns and townships":["Tzaneen","Nkowankowa","Giyani","Thohoyandou","Sibasa","Musina","Makhado","Elim","Bela-Bela","Modimolle","Burgersfort","Jane Furse","Groblersdal"]},
 "Mpumalanga":{"Mbombela area":["Mbombela","KaNyamazane","Pienaar","Matsulu","Kabokweni","White River","Hazyview"],"Other towns and townships":["Emalahleni","KwaGuqa","Middelburg","Mhluzi","Secunda","eMbalenhle","Ermelo","Wesselton","Standerton","Sakhile","Bethal","Breyten","Barberton","Belfast","Siyabuswa","Kwamhlanga"]},
 "North West":{"Rustenburg area":["Rustenburg","Tlhabane","Boitekong","Phokeng","Marikana"],"Other towns and townships":["Mahikeng","Mmabatho","Lichtenburg","Itsoseng","Klerksdorp","Jouberton","Potchefstroom","Ikageng","Wolmaransstad","Christiana","Vryburg","Taung","Brits","Letlhabile","Mothutlung","Zeerust"]},
 "Northern Cape":{"Kimberley area":["Kimberley","Galeshewe","Roodepan"],"Other towns and townships":["Upington","Paballelo","Kuruman","Mothibistad","Kathu","Postmasburg","De Aar","Colesberg","Springbok","Port Nolloth","Calvinia","Prieska","Douglas"]},
 "Western Cape":{"Cape Town":["Khayelitsha","Mitchells Plain","Gugulethu","Langa","Nyanga","Delft","Philippi","Crossroads","Kraaifontein","Dunoon","Atlantis","Masiphumelele","Mfuleni","Kuils River"],"Other towns and townships":["Paarl","Mbekweni","Stellenbosch","Kayamandi","Worcester","Zwelethemba","George","Thembalethu","Mossel Bay","KwaNonqaba","Knysna","Sedgefield","Hermanus","Zwelihle","Vredenburg","Saldanha"]}
};
function installTeyzaLocalityBrowse(){
 if(document.getElementById('teyza-locality-browse'))return;
 const heading=[...document.querySelectorAll('h1,h2,h3,h4')].find(e=>e.textContent.trim()==='Find local businesses');
 const scope=heading?.closest('section')||heading?.parentElement?.parentElement;if(!scope)return;
 const labelFor=label=>{
  const tag=[...scope.querySelectorAll('label')].find(l=>[...l.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim()===label||l.textContent.trim()===label);
  return tag?.control||tag?.querySelector('input,select')||(tag?.htmlFor?document.getElementById(tag.htmlFor):null);
 };
 const province=labelFor('Province')||[...scope.querySelectorAll('select')].find(e=>[...e.options].some(o=>o.textContent.trim()==='KwaZulu-Natal')&&[...e.options].some(o=>o.textContent.trim()==='Gauteng')&&e.closest('section')?.textContent.includes('Find local businesses'));
 const town=labelFor('Town or township')||[...scope.querySelectorAll('input')].find(e=>e.placeholder==='e.g. Durban');
 const button=[...scope.querySelectorAll('button')].find(e=>e.textContent.trim()==='Find locality');
 if(!province||!town||!button)return;
 const host=town.closest('label')||town.parentElement;if(!host)return;
 const panel=document.createElement('div');panel.id='teyza-locality-browse';Object.assign(panel.style,{margin:'8px 0 12px',maxWidth:'100%'});
 const label=document.createElement('label');label.textContent='Browse towns and townships in selected province';label.htmlFor='teyza-locality-choice';
 const select=document.createElement('select');select.id='teyza-locality-choice';select.style.width='100%';
 const note=document.createElement('small');note.textContent='Popular areas. Select one to search the national directory, or type any other locality above.';
 panel.append(label,select,note);host.insertAdjacentElement('afterend',panel);
 const rebuild=()=>{select.replaceChildren();const blank=document.createElement('option');blank.value='';blank.textContent='Choose a town or township';select.append(blank);
 const name=province.selectedOptions[0]?.textContent.trim()||province.value;const groups=teyzaLocalityChoices[name]||teyzaLocalityChoices[province.value]||{};
 for(const [group,areas] of Object.entries(groups)){const g=document.createElement('optgroup');g.label=group;for(const area of areas){const o=document.createElement('option');o.value=area;o.textContent=area;g.append(o);}select.append(g);}
 select.disabled=province.disabled||!Object.keys(groups).length;};
 province.addEventListener('change',rebuild);province.addEventListener('focus',rebuild);new MutationObserver(rebuild).observe(province,{attributes:true,attributeFilter:['disabled'],childList:true,subtree:true});rebuild();
 select.addEventListener('change',()=>{if(!select.value||town.disabled||button.disabled)return;town.value=select.value;town.dispatchEvent(new Event('input',{bubbles:true}));town.dispatchEvent(new Event('change',{bubbles:true}));button.click();});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',installTeyzaLocalityBrowse,{once:true});else installTeyzaLocalityBrowse();
