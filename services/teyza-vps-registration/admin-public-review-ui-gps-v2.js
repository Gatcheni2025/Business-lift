// Full Admin only; no images in persistent storage, no HTML injection.
var realReviewSeq=0,realViewerSeq=0,realFinalOffset=0,realReviewQueue=null,realReviewDialog=null,realReviewObserver=null;
function clearRealViewer(){
 ++realViewerSeq;const c=$('real-review-canvas'),v=$('real-review-viewer');c.width=1;c.height=1;v.hidden=true;const root=$('real-business-review');if(v.parentNode!==root)root.append(v);
}
function closeRealReviewDialog(){
 const active=realReviewDialog;realReviewDialog=null;clearRealViewer();
 if(active?.open)active.close();
}
function organizeRealReviewWorkspace(){
 const live=$('real-business-review'),workspace=$('business-verification');
 if(!live||!workspace||!workspace.contains(live))return;
 const heading=Array.from(workspace.children).find(n=>n.classList?.contains('section-heading'));
 const title=live.querySelector('h3');if(title)title.textContent='Business approvals';
 $('real-review-refresh').textContent='Refresh applications';
 live.setAttribute('aria-label','Submitted business applications and approvals');
 // Always prioritize the genuine queue, even when an older installed Admin
 // shell wraps it in a different container or has no recognizable heading.
 if(!heading){if(workspace.children[0]!==live)workspace.prepend(live);return;}
 const after=Array.from(workspace.children)[Array.from(workspace.children).indexOf(heading)+1];
 if(after!==live){if(after)workspace.insertBefore(live,after);else workspace.append(live);}
 if($('real-review-support-tools'))return;
 const children=Array.from(workspace.children);
 const tools=document.createElement('details');tools.id='real-review-support-tools';tools.className='panel';
 const summary=document.createElement('summary');summary.textContent='Account identity, subscriptions and legacy tools';tools.append(summary);
 for(const child of children)if(child!==heading&&child!==live)tools.append(child);
 const finance=$('teyza-finance-panel');if(finance)tools.append(finance);
 workspace.append(tools);
}
function resetRealReview(){
 closeRealReviewDialog();realReviewObserver?.disconnect();realReviewObserver=null;
 ++realReviewSeq;realFinalOffset=0;realReviewQueue=null;clearRealViewer();$('real-business-review').hidden=true;
 for(const id of ['real-review-declarations','real-review-evidence','real-review-final'])$(id).replaceChildren();
 $('real-review-status').textContent='';$('real-review-prev').disabled=true;$('real-review-next').disabled=true;
}
const realEvidenceChecks=[['ownerIdentity','Owner identity verified'],['phone','Mobile number verified'],['selfie','Owner selfie inspected'],['frontage','Business premises inspected'],['legal','Legal evidence inspected'],['location','Location confirmed'],['claimAuthority','Ownership authority confirmed'],['duplicateReview','Duplicate business check completed']];
const realFinalChecks=[['ownerIdentity','Owner identity'],['phone','Mobile number'],['selfie','Owner selfie'],['shopFront','Business photographs'],['legalDocument','Legal documents'],['location','Location'],['claimOwnership','Business ownership'],['noDuplicateBusiness','No duplicate business'],['billing','Membership verification']];
async function loadRealReview(offset=0,pageHint=0,focusApplication=null){
 if(!isVerificationAdmin()||$('business-verification').hidden)return;
 closeRealReviewDialog();organizeRealReviewWorkspace();
 const g=generation,seq=++realReviewSeq,notice=$('real-review-status');
 realReviewObserver?.disconnect();realReviewObserver=null;
 if(typeof MutationObserver==='function'){
  realReviewObserver=new MutationObserver(()=>{if(g!==generation||!isVerificationAdmin()||$('business-verification').hidden||$('real-business-review').hidden)closeRealReviewDialog();});
  realReviewObserver.observe($('business-verification'),{attributes:true,attributeFilter:['hidden']});
  realReviewObserver.observe($('real-business-review'),{attributes:true,attributeFilter:['hidden']});
 }
 const current=()=>g===generation&&seq===realReviewSeq&&isVerificationAdmin()&&!$('business-verification').hidden;
 $('real-business-review').hidden=false;
 const lists=['real-review-declarations','real-review-evidence','real-review-final'].map(x=>$(x));lists.forEach(x=>x.replaceChildren());
 const records=[[],[],[]];
 $('real-review-prev').disabled=true;$('real-review-next').disabled=true;
 notice.textContent='Loading genuine registrations…';
 const el=(tag,text,parent)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=String(text??'—');parent.append(x);return x;};
 const button=(label,parent,fn,local=null)=>{const b=el('button',label,parent);b.type='button';b.onclick=async()=>{if(!current()||b.disabled)return;b.disabled=true;try{await fn();}catch(e){if(current()){if(local)local.textContent='The server did not confirm this action. Refresh the application before retrying. If it remains pending, ask support to check the server-side approval diagnostics.';handleError(e,'real-review-status');}}finally{if(current())b.disabled=false;}};return b;};
 const checks=(items,parent)=>Object.fromEntries(items.map(([k,label])=>{const l=el('label',undefined,parent),c=document.createElement('input');c.type='checkbox';l.style.display='flex';l.style.alignItems='center';l.style.gap='10px';l.style.margin='10px 0';c.style.width='20px';c.style.height='20px';c.style.minHeight='0';c.style.flex='0 0 20px';c.style.margin='0';l.append(c);el('span',label,l);return [k,c];}));
 const localNotice=parent=>{const n=el('p','',parent);n.setAttribute('role','status');n.setAttribute('aria-live','polite');n.style.fontWeight='600';return n;};
 function wizard(parent,titles){
  const heading=el('h4','',parent),progress=el('progress',undefined,parent);progress.max=titles.length;progress.style.width='100%';progress.setAttribute('aria-label','Review progress');
  const panels=titles.map(()=>el('section',undefined,parent)),hint=localNotice(parent),nav=el('div',undefined,parent);
  Object.assign(nav.style,{display:'flex',flexWrap:'wrap',gap:'8px',justifyContent:'space-between',position:'sticky',bottom:'0',background:'#fff',padding:'12px 0',borderTop:'1px solid #e0eae5',zIndex:'1'});
  const back=el('button','Previous',nav),next=el('button','Next',nav);back.type=next.type='button';
  let index=0,requirements=titles.map(()=>()=>[]);
  const sync=()=>{const missing=requirements[index]();heading.textContent='Step '+(index+1)+' of '+titles.length+' · '+titles[index];progress.value=index+1;back.disabled=index===0;next.hidden=index===titles.length-1;next.disabled=missing.length>0;hint.textContent=missing.length?'Required: '+missing.join('; '):'All requirements for this step are met.';};
  function show(i){if(!current())return;clearRealViewer();index=i;panels.forEach((panel,j)=>panel.hidden=i!==j);sync();if(realReviewDialog?.open)realReviewDialog.scrollTop=0;}
  back.onclick=()=>{if(index>0)show(index-1);};
  next.onclick=()=>{if(index<panels.length-1&&!requirements[index]().length)show(index+1);else sync();};
  return {panels,sync,start:()=>show(0),require:(i,fn)=>{requirements[i]=fn;},missing:()=>requirements.flatMap(fn=>fn())};
 }
 function reviewCard(parent,title,meta,state,applicationId=null,actionLabel=null){
  const item=el('section',undefined,parent);item.className='panel';
  Object.assign(item.style,{display:'grid',gridTemplateColumns:'minmax(0,1fr) auto',alignItems:'center',gap:'12px',margin:'8px 0',padding:'14px',border:'1px solid #dbe8e1',borderRadius:'12px'});
  const summary=el('div',undefined,item),name=el('strong',title,summary);name.style.overflowWrap='anywhere';
  const subtitle=el('p',meta||'Business application',summary);Object.assign(subtitle.style,{margin:'4px 0 0',fontSize:'13px',color:'#4b655c',overflowWrap:'anywhere'});
  const dialog=el('dialog',undefined,item);dialog.setAttribute('aria-label','Review '+title);
  Object.assign(dialog.style,{width:'min(760px, calc(100% - 24px))',maxWidth:'760px',maxHeight:'90dvh',overflowY:'auto',border:'1px solid #d4e1d9',borderRadius:'18px',padding:'20px',background:'#fff',color:'#173d36',boxSizing:'border-box',boxShadow:'0 18px 80px rgba(18,53,44,.30)'});
  const top=el('div',undefined,dialog);Object.assign(top.style,{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'12px',position:'sticky',top:'-20px',background:'#fff',zIndex:'2',padding:'10px 0',borderBottom:'1px solid #e0eae5'});
  el('h3',title,top);const close=el('button','Close',top);close.type='button';
  const card=el('div',undefined,dialog);
  const launch=el('button',actionLabel||(state==='evidence_accepted'?'Open membership':state==='pending_review'?'Review':'Open'),item);launch.type='button';
  if(actionLabel==='View'){Object.assign(launch.style,{background:'#075b4c',color:'#fff',borderColor:'#075b4c',fontWeight:'700',minHeight:'44px'});launch.setAttribute('aria-label','View '+title+' — open verification and approval');}
  const open=()=>{if(!current())return;closeRealReviewDialog();realReviewDialog=dialog;dialog.showModal();dialog.scrollTop=0;close.focus();};launch.onclick=open;
  close.onclick=()=>{if(realReviewDialog===dialog)closeRealReviewDialog();};
  dialog.addEventListener('cancel',event=>{event.preventDefault();if(realReviewDialog===dialog)closeRealReviewDialog();});
  dialog.addEventListener('close',()=>{if(realReviewDialog===dialog)closeRealReviewDialog();if(current()&&!realReviewDialog)launch.focus();});
  records[lists.indexOf(parent)].push({item,state,applicationId,open});
  return card;
 }
 function resultNotice(text){if(g===generation&&isVerificationAdmin()&&!$('business-verification').hidden){notice.textContent=text;notice.scrollIntoView({block:'nearest'});}}
 const all=c=>Object.values(c).every(x=>x.checked);
 const missingChecks=(c,items)=>items.filter(([k])=>!c[k].checked).map(([,label])=>label);
 const values=c=>Object.fromEntries(Object.keys(c).map(k=>[k,c[k].checked]));
 const reason=parent=>{const l=el('label','Review reason',parent),r=el('textarea',undefined,l);r.maxLength=500;return r;};
 const apiReview=(action,input)=>api('registrations/real/'+action,input);
 try{
  // The isolated review runtime admits only two concurrent operations.
  // Read the three queues in sequence rather than throttling its own request.
  const settled=async(action,input)=>{try{return {status:'fulfilled',value:await apiReview(action,input)};}catch(error){return {status:'rejected',reason:error};}};
  const declarations=await settled('attestations',{});if(!current())return;
  const evidence=await settled('list',{});if(!current())return;
  const final=await settled('final-list',{offset});
  if(!current())return;
  const valid=x=>x.status==='fulfilled'&&Array.isArray(x.value?.items)&&x.value.items.length<=50;
  if(valid(declarations)){
   for(const row of declarations.value.items){
    const card=reviewCard(lists[0],row.businessName,[row.province,row.category,'Document access'].filter(Boolean).join(' · '),'declaration');
    el('h4',row.businessName,card);el('p',[row.province,row.category,row.legalType].filter(Boolean).join(' · '),card);
    el('p','Verified email: '+row.verifiedEmail+' · mobile ending '+row.primaryLast4,card);
    const c=checks([['consent','I reviewed this declaration and confirm independent document capture consent.']],card);
    button('Permit secure document upload',card,async()=>{if(!all(c)){notice.textContent='Confirm the declaration before granting document access.';return;}const r=await apiReview('grant',{id:row.id,confirmedConsent:true});if(r.realEvidenceEnabled!==true||r.businessApproved!==false)throw Error('Capture permission not confirmed.');if(current())await loadRealReview(offset);});
   }
   if(!declarations.value.items.length)el('p','No declarations awaiting access.',lists[0]);
  }else el('p','Declaration review unavailable.',lists[0]);
  if(valid(evidence)){
   for(const row of evidence.value.items){
    const d=row.details||{},card=reviewCard(lists[1],d.name||'Business',[d.province,d.businessType,row.state.replaceAll('_',' ')].filter(Boolean).join(' · '),row.state,row.id);
    el('h4',d.name,card);el('p',[d.province,d.businessType,d.legalType,row.state].filter(Boolean).join(' · '),card);
    if(row.state!=='pending_review'){el('p',row.state==='evidence_accepted'?'Evidence accepted. The owner can proceed to membership.':row.state.replaceAll('_',' '),card);for(const [label,v] of [['Province',d.province],['Address',d.location?.address],['Business type',d.businessType],['Directory claim',d.claimKind]])if(v)el('p',label+': '+v,card);
     if(row.state==='evidence_accepted'){
      const feedback=localNotice(card);
      button('Create or view R1,188 welcome voucher',card,async()=>{
       const v=await apiReview('review',{id:row.id,decision:'issue_welcome_voucher'});
       if(v?.businessApproved!==false||v.membershipActive!==false||v.voucherValueCents!==118800||v.voucherMonths!==12||typeof v.welcomeReference!=='string'||!/^TZ-WELCOME-[a-f0-9]{32}$/.test(v.welcomeReference))throw Error('Voucher creation not confirmed.');
       if(current())feedback.textContent='Welcome voucher: '+v.welcomeReference+' · 12 months free · automatically available to the owner.';
      },feedback);
     }
     continue;}
    if(!Array.isArray(d.assets)||d.assets.length!==3){el('p','Evidence set incomplete. Refresh this application before reviewing.',card);continue;}
    // The owner's saved address is visible immediately, even if GPS failed.
    if(d.location?.address)el('p','Saved business address: '+[...new Set([d.location.address,d.location.area,d.location.city,d.province].filter(Boolean))].join(', '),card);
    const opened=new Set(),pendingLocation=d.location?.directorySearchPending===true||d.location?.latitude==null||d.location?.longitude==null;
    const guide=wizard(card,['Identity and contact','Owner selfie','Business premises','Legal evidence','Business location','Ownership and duplicate check','Review decision']);
    const [identity,selfie,frontage,legal,location,ownership,decisionPanel]=guide.panels;
    const c={};const labels=Object.fromEntries(realEvidenceChecks);
    const groups=[['ownerIdentity','phone'],['selfie'],['frontage'],['legal'],['location'],['claimAuthority','duplicateReview']];
    function details(parent,rows){for(const [label,v] of rows)if(v!==null&&v!==undefined&&v!=='')el('p',label+': '+v,parent);}
    details(identity,[['Verified email',d.verifiedEmail],['Mobile ending',d.primaryLast4],['Business',d.name],['Business type',d.businessType]]);
    details(legal,[['Legal type',d.legalType],['Registered company',d.companyName],['Registration number',d.registrationNumber]]);
    details(location,[['Address',d.location?.address],['Area',d.location?.area],['City',d.location?.city],['Province supplied',d.province]]);
    // Reuse the owner's captured GPS; never substitute the Admin's device location.
    const gps=d.location?.locationSource==='gps'&&d.location.onSiteDeclared===true&&d.location.locationPublicationConsent===true&&Number.isFinite(d.location.latitude)&&d.location.latitude>=-35&&d.location.latitude<=-22&&Number.isFinite(d.location.longitude)&&d.location.longitude>=16&&d.location.longitude<=33&&Number.isFinite(d.location.accuracyM)&&d.location.accuracyM>0&&d.location.accuracyM<=100&&Number.isSafeInteger(d.location.capturedAt);
    if(gps){
     el('p','Location captured during signup. Accuracy about '+Math.round(d.location.accuracyM)+' m. This is the saved business location, not your current location.',location);
     const mapLink=el('a','View saved business location on map',location);
     mapLink.href='https://www.openstreetmap.org/?mlat='+encodeURIComponent(d.location.latitude)+'&mlon='+encodeURIComponent(d.location.longitude)+'#map=19/'+encodeURIComponent(d.location.latitude)+'/'+encodeURIComponent(d.location.longitude);
     mapLink.target='_blank';mapLink.rel='noopener noreferrer';
     if(pendingLocation){
      const confirmed=checks([['premises','I inspected the captured map position and confirmed it matches the business premises.']],location);
      const feedback=localNotice(location);
      button('Use saved signup location',location,async()=>{
       if(!confirmed.premises.checked){feedback.textContent='Confirm the saved location on the map first.';return;}
       const point={id:row.id,revision:row.revision,latitude:d.location.latitude,longitude:d.location.longitude};
       const lookup=await apiReview('review',{...point,decision:'location_lookup'});
       if(!current())return;
       if(lookup?.businessApproved!==false||!Array.isArray(lookup.candidates)||lookup.claimKind!==d.claimKind||lookup.placeId!==d.placeId)throw Error('Location lookup not confirmed.');
       if(d.claimKind==='existing'&&!lookup.candidates.some(x=>x.placeId===d.placeId)){feedback.textContent='The original directory claim could not be confirmed. Review the claim separately.';return;}
       if(d.claimKind==='new'&&lookup.candidates.some(x=>x.suggested)){feedback.textContent='A possible matching business exists. Resolve the duplicate or ownership claim before publishing.';return;}
       const resolved=await apiReview('review',{...point,decision:'location_resolve',kind:d.claimKind,placeId:d.claimKind==='existing'?d.placeId:null,ownerConfirmedClaim:false,reason:'Admin inspected the owner-captured signup GPS against the saved business address and retried directory verification.'});
       if(resolved?.locationResolved!==true||resolved.businessApproved!==false)throw Error('Location resolution not confirmed.');
       if(current()){await loadRealReview(offset,4,row.id);resultNotice('Saved signup location verified. Complete the current evidence review and final approval. No coordinate entry required.');}
      },feedback);
     }
    }
    const addressOnly=pendingLocation&&d.claimKind==='new'&&typeof d.location?.address==='string'&&d.location.address.trim().length>=5&&typeof d.location?.area==='string'&&d.location.area.trim().length>=2&&typeof d.location?.city==='string'&&d.location.city.trim().length>=2;
    let locationNote=null,province=null;
    if(d.declaredProvince&&d.declaredProvince!==d.province)el('p','Original declaration province: '+d.declaredProvince+'.',location);
    if(addressOnly){
     el('p',gps?'The directory check is pending. Use the saved signup location above to retry it before accepting address-only review.':'GPS or directory match unavailable. Use the saved business address. Confirm the address and correct the province if necessary. Map publication will remain pending until a valid pin and directory check are available.',location);
     province=el('select',undefined,el('label','Confirm province (change only if incorrect)',location));
     for(const name of ['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape']){const o=el('option',name,province);o.value=name;}
     province.value=d.province||'';
     locationNote={value:'Admin confirmed the owner-supplied business address; map pin remains pending.'};
     province.addEventListener('change',guide.sync);
    }else if(pendingLocation)el('p','The saved address or existing directory claim needs correction before it can be accepted.',location);
    else el('p',d.location?.locationSource==='manual'?'Saved map location available for review.':'Device location supplied with the business address.',location);
    details(ownership,[['Directory claim',d.claimKind],['Directory ID',d.placeId]]);
    const docKinds={1:['selfie'],2:['shop_front'],3:['id','passport','company_registration']};
    const assetFor=i=>d.assets.find(a=>docKinds[i]?.includes(a.kind));
    for(let i=0;i<groups.length;i++){
     const panel=guide.panels[i],asset=assetFor(i),items=groups[i].map(k=>[k,labels[k]]);
     if(i>=1&&i<=3){
      if(!asset){el('p','Required document unavailable. Request correction.',panel);}
      else{
       const viewed=el('p','Document not yet opened.',panel),feedback=localNotice(panel);
       button('View private '+({1:'owner selfie',2:'business premises',3:'legal document'}[i]),panel,async()=>{
        clearRealViewer();const viewer=realViewerSeq;
        const r=await apiReview('view',{id:row.id,revision:row.revision,assetId:asset.assetId});
        if(!current()||viewer!==realViewerSeq)return;
        if(r?.mime!=='image/jpeg'||typeof r.base64!=='string'||r.base64.length>13981016)throw Error('Document unavailable.');
        const bytes=Uint8Array.from(atob(r.base64),x=>x.charCodeAt(0));let bitmap;
        try{
         bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
         if(!current()||viewer!==realViewerSeq)return;
         if(bitmap.width<1||bitmap.height<1||bitmap.width*bitmap.height>24000000)throw Error('Unexpected image dimensions.');
         const canvas=$('real-review-canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;canvas.style.maxHeight='55dvh';canvas.style.maxWidth='100%';canvas.style.objectFit='contain';canvas.getContext('2d').drawImage(bitmap,0,0);
         $('real-review-viewer-title').textContent='Private '+asset.kind;panel.append($('real-review-viewer'));$('real-review-viewer').hidden=false;opened.add(asset.assetId);
         viewed.textContent='Document opened. Inspect it, then confirm the check below.';feedback.textContent='';guide.sync();
        }finally{bytes.fill(0);bitmap?.close();}
       },feedback);
      }
     }
     Object.assign(c,checks(items,panel));
     for(const [k] of items)c[k].addEventListener('change',guide.sync);
     guide.require(i,()=>[
      ...missingChecks(c,items),
      ...(i>=1&&i<=3&&(!asset||!opened.has(asset.assetId))?['Open and inspect the required private document']:[]),
      ...(i===4&&pendingLocation&&!addressOnly?['Location or directory verification must be completed']:[]),
      ...(i===4&&addressOnly&&(!province.value||locationNote.value.trim().length<8)?['Confirm the saved address and province']:[])
     ]);
    }
    el('p','Confirm the evidence checks. The owner does not need to return to the form; final approval is the next Admin action.',decisionPanel);
    const feedback=localNotice(decisionPanel);
    el('p','Verification acceptance is recorded automatically. No comment is required.',decisionPanel);
    button('Accept verification evidence',decisionPanel,async()=>{
     const missing=guide.missing();if(missing.length||opened.size!==3||(pendingLocation&&!addressOnly)){feedback.textContent='Cannot accept: '+(missing.join('; ')||'Complete document and location verification.');return;}
     const r=await apiReview('review',addressOnly?{id:row.id,revision:row.revision,decision:'accept_saved_address',checks:values(c),province:province.value,note:locationNote.value.trim()}:{id:row.id,revision:row.revision,decision:'evidence_accepted',checks:values(c),reason:'All required private verification evidence inspected and accepted by Admin.'});
     if(r?.state!=='evidence_accepted'||r.businessApproved!==false)throw Error('Evidence acceptance not confirmed.');
     if(current()){await loadRealReview(offset,0,row.id);resultNotice('Verification evidence accepted. Continue to final approval if the complete application is submitted.');}
    },feedback);
    const resolve=el('details',undefined,card);el('summary','Request correction or reject',resolve);el('p','If any requirement cannot be verified, explain what the business owner must correct. No need to complete unrelated checks.',resolve);
    const correction=reason(resolve),resolution=localNotice(resolve);
    for(const [decision,label] of [['needs_correction','Request evidence correction'],['rejected','Reject verification evidence']])button(label,resolve,async()=>{
     if(correction.value.trim().length<3){resolution.textContent='Enter a reason (at least 3 characters).';return;}
     const r=await apiReview('review',{id:row.id,revision:row.revision,decision,checks:values(c),reason:correction.value.trim()});
     if(r?.state!==decision||r.businessApproved!==false)throw Error('Review decision not confirmed.');
     if(current()){await loadRealReview(offset);resultNotice(decision==='needs_correction'?'Correction request saved. The business owner can refresh the registration.':'Evidence rejection recorded.');}
    },resolution);
    guide.start();
   }
   if(!evidence.value.items.length)el('p','No current evidence reviews.',lists[1]);
  }else el('p','Private evidence review unavailable.',lists[1]);
  if(valid(final)&&Number.isSafeInteger(final.value.total)&&final.value.offset===offset){
   realFinalOffset=offset;
   for(const row of final.value.items){
    const matchingEvidence=valid(evidence)?evidence.value.items.find(x=>x.id===row.id):null;
    const ready=row.state==='pending_review'&&row.evidenceState==='evidence_accepted';
    const canStart=row.state==='pending_review'&&['pending_review','evidence_accepted'].includes(row.evidenceState);
    const summary=[matchingEvidence?.details?.verifiedEmail,row.province,row.membership?(row.membership.tier==='plus'?'Business Plus':'Business Listing')+' · '+row.membership.paymentState:row.mode==='voucher'?'12 months free':row.mode,row.state==='pending_review'?(ready?'Ready for final verification and approval':'Verification required before approval'):row.state.replaceAll('_',' ')].filter(Boolean).join(' · ');
    const received=typeof row.submittedAt==='string'&&!Number.isNaN(Date.parse(row.submittedAt))?new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Johannesburg'}).format(new Date(row.submittedAt)):'Not available';
    const card=reviewCard(lists[2],row.name||'Business application',summary+' · Received: '+received,row.state,row.id,'View');
    el('h4',row.name||'Business application',card);el('p',[row.province,row.mode,row.state].filter(Boolean).join(' · '),card);
    function showPayment(parent){
     const m=row.membership;
     el('h4',m.tier==='plus'?'Business Plus':'Business Listing',parent);
     el('p','First payment R59 · R'+m.renewalCents/100+' monthly thereafter · '+m.paymentState.replaceAll('_',' '),parent);
     el('p',m.cancelled?'Renewal cancelled':m.nextDue?'Payment due '+new Date(m.nextDue).toLocaleDateString('en-ZA'):row.state==='approved'?'Awaiting first payment':'Payment only after approval',parent);
     for(const r of m.receipts)el('p',new Date(r.paidAt).toLocaleDateString('en-ZA')+' · R'+r.amountCents/100+' · '+r.reference,parent);
    }
    if(row.membership)showPayment(card);
    const requested=Array.isArray(row.requestedTeyzaServices)?row.requestedTeyzaServices:null;
    function showRequestedServices(parent){
     if(!requested||row.membership)return;
     const names={'teyza:listing':'Shop listing','teyza:selling':'Sell on Teyza','teyza:advertising':'Advertise on Teyza'};
     el('h4','Requested Teyza services',parent);
     for(const key of requested)if(!row.membership&&Object.hasOwn(names,key))el('p',names[key]+(key==='teyza:listing'?' — '+(row.mode==='voucher'?'12 months free':'listing membership'):' — interest only; separate activation required'),parent);
     el('p','No selling or advertising charges are authorised by this application.',parent);
    }
    // TEYZA-COMMERCIAL-REGISTRATION-HISTORY-V1: private Admin application record.
    if(row.state==='approved'&&row.commercialReview){
     const cr=row.commercialReview,history=el('section',undefined,card);history.className='panel';
     el('h4','Historical registration and commercial services',history);
     el('p',cr.listingActive===true?'Business approved · Listing membership active':'Listing membership inactive or business no longer eligible',history);
     if(cr.historyCurrent!==true)el('p','Historical payment inventory is not current. New recurring payments require a current inventory.',history);
     const labels={eligible:'Eligible for R99 monthly selling checkout',existing_selling:'Existing selling subscription — resume or manage it; no second subscription',listing_inactive:'Listing membership inactive',owner_binding_review:'Verify owner/account binding',selling_revoked:'Selling clearance revoked',selling_linked_to_other_registration:'Selling subscription linked to another registration — reconcile the existing billing',selling_payment_review:'Existing selling payment or subscription needs reconciliation',history_refresh_required:'Waiting for read-only payment inventory refresh',historical_billing_review:'Unclassified or prior selling subscription found — reconcile before a duplicate charge'};
     if(!row.membership)el('p','Sell on Teyza: '+(labels[cr.sellingState]||'Review unavailable'),history);
     el('p','Advertise on Teyza: '+(cr.advertisingEligible===true?(cr.advertisingAddressReady===true?'Eligible for R29 / 7 days':'Eligible — owner must confirm the saved business address'):'Not eligible'),history);
     const old=el('details',undefined,history);el('summary','Previous registrations and payment history',old);
     const businesses=Array.isArray(cr.businesses)?cr.businesses:[],subscriptions=Array.isArray(cr.subscriptions)?cr.subscriptions:[];
     if(!businesses.length&&!subscriptions.length)el('p',cr.historyCurrent===true?'No matching historical records found.':'History not confirmed.',old);
     else el('p','Potential historical matches — verify ownership before acting. Previous listing payments are separate from selling.',old);
     for(const b of businesses)el('p','Previous registration: '+(b.name||'Unnamed business')+' · '+(b.approvalStatus||'Status unavailable'),old);
     for(const s of subscriptions){
      const kind={listing:'Listing membership',selling:'Selling subscription',advertising:'Advertising subscription',unclassified:'Unclassified subscription'}[s.kind]||'Unclassified subscription';
      const amount=Number.isSafeInteger(s.amountCents)&&s.currency==='ZAR'?new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR'}).format(s.amountCents/100):'Amount unavailable';
      const next=typeof s.nextPaymentAt==='string'&&Number.isFinite(Date.parse(s.nextPaymentAt))?new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeZone:'Africa/Johannesburg'}).format(new Date(s.nextPaymentAt)):'Not recorded';
      el('p',kind+' · '+(s.plan||'Plan unavailable')+' · '+amount+' / '+(s.interval||'interval unavailable')+' · '+(s.status||'Status unavailable')+' · Next payment: '+next,old);
     }
     el('p','Read-only history. This view never imports, cancels, transfers or charges a subscription.',history);
    }
    if(row.state!=='pending_review'){showRequestedServices(card);if(row.reason)el('p','Decision reason: '+row.reason,card);if(row.historyReview?.state==='reconciled'){el('h4','Migration approval recorded',card);el('p','Private Admin note: '+row.historyReview.note,card);el('p','Reviewed: '+row.historyReview.reviewedAt,card);}continue;}
    if(row.evidenceState==='pending_review'){
     showRequestedServices(card);
     el('p','The owner has completed registration. Review the submitted documents and location before making the final approval decision.',card);
     const rec=records[2].at(-1);
     // The first button in the dialog is Close; select the visible row action instead.
     const rowAction=Array.from(rec.item.children).find(n=>n.tagName==='BUTTON');
     if(rowAction)rowAction.onclick=()=>openApplication(1,row.id);
     button('Review submitted documents',card,()=>openApplication(1,row.id));
     continue;
    }
    if(row.evidenceState!=='evidence_accepted'){el('p','Current verification is unavailable. Refresh or request assistance; approval is locked.',card);continue;}
    const guide=wizard(card,['Identity and contact','Owner selfie','Business premises','Legal document','Location and ownership','Membership','Final approval']);
    const groups=[realFinalChecks.slice(0,2),realFinalChecks.slice(2,3),realFinalChecks.slice(3,4),realFinalChecks.slice(4,5),realFinalChecks.slice(5,8),realFinalChecks.slice(8)],c={},opened=new Set();
    const prior=valid(evidence)?evidence.value.items.find(x=>x.id===row.id&&x.state==='evidence_accepted'):null,d=prior?.details;
    if(d){for(const [i,lines] of [[0,[['Email',d.verifiedEmail],['Mobile ending',d.primaryLast4]]],[3,[['Evidence status','Accepted'],['Legal type',d.legalType]]],[4,[['Province',d.province],['Address',d.location?.address],['Area',d.location?.area],['City',d.location?.city],['Directory claim',d.claimKind]]]])for(const [label,value] of lines)if(value)el('p',label+': '+value,guide.panels[i]);}
    else el('p','Earlier evidence summary is not in this loaded queue. Check the accepted review before confirming evidence.',guide.panels[1]);
    if(d?.location?.mapPublicationPending===true)el('p','Saved address verified by Admin. Map placement and paid listing charges remain pending until location and directory verification is completed.',guide.panels[4]);
    if(row.membership){
     showPayment(guide.panels[5]);
     if(!row.membership.cardOnFile)guide.require(5,()=>['Owner must verify the card at R0 before approval']);
     else el('p','Card verified at R0. Approval schedules the first R59 collection.',guide.panels[5]);
    }
    else el('p',row.mode==='voucher'?'12 months free listing — reserved welcome or NBC voucher.':row.mode==='card'?'Card membership: verify the required completed card verification and refund.':'Verify the recorded membership selection.',guide.panels[5]);
    showRequestedServices(guide.panels[5]);
    const kinds={1:['selfie'],2:['shop_front'],3:['id','passport','company_registration']};
    for(let i=0;i<groups.length;i++){
     const panel=guide.panels[i],isDocument=i>=1&&i<=3;
     const asset=isDocument&&Array.isArray(d?.assets)?d.assets.find(a=>kinds[i].includes(a.kind)):null;
     if(isDocument){
      const feedback=localNotice(panel);
      if(!asset)el('p','The private document is unavailable. Refresh the application or request correction. Approval cannot continue.',panel);
      else button('View document',panel,async()=>{
       clearRealViewer();const viewer=realViewerSeq;
       const r=await apiReview('view',{id:row.id,revision:prior.revision,assetId:asset.assetId});
       if(!current()||viewer!==realViewerSeq)return;
       if(r?.mime!=='image/jpeg'||typeof r.base64!=='string'||r.base64.length>13981016)throw Error('Document unavailable');
       const bytes=Uint8Array.from(atob(r.base64),x=>x.charCodeAt(0));let bitmap;
       try{
        bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
        if(!current()||viewer!==realViewerSeq)return;
        if(bitmap.width<1||bitmap.height<1||bitmap.width*bitmap.height>24000000)throw Error('Unexpected image dimensions');
        const canvas=$('real-review-canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;canvas.style.maxHeight='55dvh';canvas.style.maxWidth='100%';canvas.style.objectFit='contain';canvas.getContext('2d').drawImage(bitmap,0,0);
        $('real-review-viewer-title').textContent='Private '+asset.kind;panel.append($('real-review-viewer'));$('real-review-viewer').hidden=false;
        opened.add(asset.assetId);feedback.textContent='Document displayed. Confirm Viewed and accepted.';guide.sync();
       }finally{bytes.fill(0);bitmap?.close();}
      },feedback);
     }
     const labels=isDocument?groups[i].map(([key])=>[key,'Viewed and accepted']):groups[i];
     Object.assign(c,checks(labels,panel));
     groups[i].forEach(([k])=>c[k].addEventListener('change',guide.sync));
     guide.require(i,()=>[...missingChecks(c,groups[i]),...(isDocument&&(!asset||!opened.has(asset.assetId))?['View the required private document']:[])]);
    }
    const decision=guide.panels[6],feedback=localNotice(decision);
    const history=row.historyReview,migration=history?.state==='migration_ready';
    const normal=['new','pending_continuation'].includes(history?.state);
    let confirmMigration=null,migrationNote=null;
    if(!normal){
     const panel=el('section',undefined,decision);panel.className='panel';
     el('h4','Historical registration / migration review',panel);
     el('p',migration?'A verified historical owner was found. Approve the separate new business only after independently confirming ownership and reviewing the previous listing and billing.':history?.state==='unavailable'?'Historical inventory unavailable or stale. Refresh before approval.':'Historical records need identity or finance reconciliation before approval can be enabled.',panel);
     const match=v=>v===true?'Matched':v===false?'Not matched':'Unavailable';
     el('p','Firebase UID: '+match(history?.historicalUidMatches)+' · Email: '+match(history?.historicalEmailMatches)+' · Provider identifier: '+match(history?.historicalProviderMatches),panel);
     el('p','Historical owner/provider binding: '+(history?.historicalProviderBindingVerified===true?'Verified':'Not verified'),panel);
     for(const h of Array.isArray(history?.businesses)?history.businesses:[]){
      el('p','Previous business: '+(h.name||'Unknown')+' · Approval: '+(h.approvalStatus||'Unknown'),panel);
      if(Array.isArray(h.flags)&&h.flags.length)el('p','Review flags: '+h.flags.join(', '),panel);
     }
     for(const s of Array.isArray(history?.subscriptions)?history.subscriptions:[]){
      const amount=Number.isSafeInteger(s.amountCents)&&s.currency==='ZAR'?new Intl.NumberFormat('en-ZA',{style:'currency',currency:'ZAR'}).format(s.amountCents/100):'Amount unavailable';
      const next=typeof s.nextPaymentAt==='string'&&Number.isFinite(Date.parse(s.nextPaymentAt))?new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeZone:'Africa/Johannesburg'}).format(new Date(s.nextPaymentAt)):'Not recorded';
      el('p',(s.plan||'Historical subscription')+' · '+amount+' / '+(s.interval||'interval unavailable')+' · '+(s.status||'Unknown')+' · Next payment: '+next,panel);
     }
     el('p','Historical subscriptions are not cancelled, transferred or charged by this decision. Free welcome listings require no new payment.',panel);
     if(migration){
      confirmMigration=checks([['migration','I independently verified historical ownership, confirmed this is a separate legitimate business and reviewed existing billing obligations.']],panel).migration;
      const label=el('label','Private Admin migration approval note (required)',panel);migrationNote=el('textarea',undefined,label);migrationNote.maxLength=500;migrationNote.rows=4;
      migrationNote.placeholder='Record ownership evidence and why this separate listing may be approved. Do not include document numbers, passwords or payment details.';
      guide.require(6,()=>[...(!confirmMigration.checked?['Confirm historical ownership and separate business']:[]),...(migrationNote.value.trim().length<12?['Enter a private approval note (12–500 characters)']:[])]);
      confirmMigration.addEventListener('change',guide.sync);migrationNote.addEventListener('input',guide.sync);
     }else guide.require(6,()=>['Resolve historical identity or finance review first']);
    }else el('p','All verification checks must be completed before approval. Teyza records the decision automatically; no approval comment is required.',decision);
    const approveButton=button(migration?'Approve migrated business':'Approve',decision,async()=>{
     const missing=guide.missing();if(missing.length){feedback.textContent='Cannot approve: '+missing.join('; ');return;}
     if(row.membership&&!row.membership.cardOnFile){feedback.textContent='Owner card verification is pending.';return;}
     if(!window.confirm(row.membership?'Approve this business, notify the owner and collect R59 from the verified card?':'Approve this business application?'))return;
     const payload={id:row.id,revision:row.revision,decision:'approve',checks:values(c),reason:migration?migrationNote.value.trim().replace(/\s+/g,' '):'All required business verification checks confirmed by Admin.'};
     if(migration)payload.migrationConfirmed=true;
     const r=await apiReview('final-decide',payload);
     if(r.businessApproved!==true)throw Error('Approval not confirmed.');
     if(current()){await loadRealReview(offset);resultNotice('Business approval confirmed. The decision has been recorded for welcome notification delivery.');}
    },feedback);
    approveButton.disabled=!normal&&!migration;
    Object.assign(approveButton.style,{background:'#075b4c',color:'#fff',borderColor:'#075b4c',fontWeight:'700',minHeight:'44px'});
    const resolve=el('details',undefined,card);el('summary','Request correction or reject',resolve);const correction=reason(resolve),resolution=localNotice(resolve);el('p','Enter a clear, actionable reason for the owner. Do not include ID numbers or other private document details.',resolve);
    for(const [decision,label] of [['needs_correction','Request correction'],['reject','Reject application']])button(label,resolve,async()=>{
     if(correction.value.trim().length<8){resolution.textContent='Enter a review reason (at least 8 characters).';return;}
     if(!window.confirm(label+' for this application?'))return;
     await apiReview('final-decide',{id:row.id,revision:row.revision,decision,checks:{},reason:correction.value.trim()});
     if(current()){await loadRealReview(offset);resultNotice('Final decision and the reason have been recorded for applicant notification.');}
    },resolution);
    guide.start();
   }
   $('real-review-prev').disabled=offset===0;$('real-review-next').disabled=offset+final.value.items.length>=final.value.total||!final.value.items.length;
   if(!final.value.items.length)el('p','No final applications.',lists[2]);
  }else el('p','Final approval is not enabled.',lists[2]);
  const queueData=[declarations,evidence,evidence,final],queueNames=['Document access','Evidence checks','Membership & vouchers','Final approval'];
  const groups=[records[0],records[1].filter(r=>r.state!=='evidence_accepted'),records[1].filter(r=>r.state==='evidence_accepted'),records[2]];
  const listIndex=[0,1,1,2],pages=[0,0,0,0],pageSize=8;
  if(pageHint>0)pages[3]=Math.min(Math.floor(Math.max(0,groups[3].length-1)/pageSize),pageHint);
  let tabs=$('real-review-queues');
  if(!tabs){tabs=el('div',undefined,$('real-business-review'));tabs.id='real-review-queues';tabs.setAttribute('aria-label','Business verification queues');lists[0].parentNode.insertBefore(tabs,lists[0].previousElementSibling);}
  tabs.replaceChildren();Object.assign(tabs.style,{display:'flex',flexWrap:'wrap',gap:'8px',margin:'12px 0'});
  let pageLabel=$('real-review-page-label');
  if(!pageLabel){pageLabel=el('p','',$('real-business-review'));pageLabel.id='real-review-page-label';pageLabel.setAttribute('role','status');$('real-review-prev').parentNode.insertBefore(pageLabel,$('real-review-prev'));}
  const prev=$('real-review-prev'),next=$('real-review-next'),finalPrev=prev.disabled,finalNext=next.disabled;
  prev.textContent='Previous page';next.textContent='Next page';
  const tabButtons=queueNames.map((label,i)=>{const b=el('button',label+' ('+(valid(queueData[i])?(i===3&&Number.isSafeInteger(final.value.total)?final.value.total:groups[i].length):'unavailable')+')',tabs);b.type='button';b.onclick=()=>selectQueue(i);return b;});
  function selectQueue(i){
   if(!current())return;closeRealReviewDialog();realReviewQueue=i;
   const group=groups[i],page=pages[i],start=page*pageSize,end=Math.min(group.length,start+pageSize);
   for(const rows of records)for(const r of rows){r.item.hidden=true;r.item.style.display='none';}
   for(const r of group.slice(start,end)){r.item.hidden=false;r.item.style.display='grid';}
   lists.forEach((list,j)=>{list.hidden=listIndex[i]!==j;const heading=list.previousElementSibling;if(heading?.tagName==='H4'){heading.hidden=listIndex[i]!==j;if(!heading.hidden)heading.textContent=queueNames[i];}});
   tabButtons.forEach((b,j)=>{b.setAttribute('aria-pressed',String(i===j));b.disabled=i===j;});
   pageLabel.textContent=!valid(queueData[i])?'Queue temporarily unavailable.':group.length?'Showing '+((i===3?offset:0)+start+1)+'–'+((i===3?offset:0)+end)+' of '+(i===3?final.value.total:group.length):'No applications in this queue.';
   prev.hidden=next.hidden=false;prev.disabled=page===0&&(i!==3||finalPrev);next.disabled=end>=group.length&&(i!==3||finalNext);
   prev.onclick=()=>{if(page>0){pages[i]--;selectQueue(i);}else if(i===3&&!finalPrev)void loadRealReview(Math.max(0,offset-50),Infinity);};
   next.onclick=()=>{if(end<group.length){pages[i]++;selectQueue(i);}else if(i===3&&!finalNext)void loadRealReview(offset+50);};
  }
  function openApplication(queue,id){
   const position=groups[queue].findIndex(r=>r.applicationId===id);
   if(position<0){resultNotice('The requested review is not in this loaded page. Refresh the application queues.');return;}
   pages[queue]=Math.floor(position/pageSize);selectQueue(queue);groups[queue][position].open();
  }
  if(focusApplication&&groups[3].some(r=>r.applicationId===focusApplication)){
   openApplication(3,focusApplication);
  }else{
   if(realReviewQueue===null||!groups[realReviewQueue]?.length)realReviewQueue=groups[3].some(r=>r.state==='pending_review')?3:groups[1].some(r=>r.state==='pending_review')?1:groups[0].length?0:groups[2].length?2:groups[3].length?3:1;
   selectQueue(realReviewQueue);
  }
  notice.textContent=valid(final)?(groups[3].some(r=>r.state==='pending_review')?'Select View beside a submitted business. Verification checks must be completed before the final decision.':'No pending applications on this page. Incomplete registrations and account identity requests are not ready for approval.'):'Final approval queue unavailable. Refresh applications; do not approve from the identity-only list.';
 }catch(e){if(current()){lists.forEach(x=>x.replaceChildren());handleError(e,'real-review-status');}}
}
$('real-review-close').onclick=clearRealViewer;
$('real-review-refresh').onclick=()=>loadRealReview(realFinalOffset);

