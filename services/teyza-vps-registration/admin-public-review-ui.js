// Full Admin only; no images in persistent storage, no HTML injection.
var realReviewSeq=0,realViewerSeq=0,realFinalOffset=0,realReviewQueue=null;
function clearRealViewer(){
 ++realViewerSeq;const c=$('real-review-canvas'),v=$('real-review-viewer');c.width=1;c.height=1;v.hidden=true;const root=$('real-business-review');if(v.parentNode!==root)root.append(v);
}
function resetRealReview(){
 ++realReviewSeq;realFinalOffset=0;realReviewQueue=null;clearRealViewer();$('real-business-review').hidden=true;
 for(const id of ['real-review-declarations','real-review-evidence','real-review-final'])$(id).replaceChildren();
 $('real-review-status').textContent='';$('real-review-prev').disabled=true;$('real-review-next').disabled=true;
}
const realEvidenceChecks=[['ownerIdentity','Owner identity verified'],['phone','Mobile number verified'],['selfie','Owner selfie inspected'],['frontage','Business premises inspected'],['legal','Legal evidence inspected'],['location','Location confirmed'],['claimAuthority','Ownership authority confirmed'],['duplicateReview','Duplicate business check completed']];
const realFinalChecks=[['ownerIdentity','Owner identity'],['phone','Mobile number'],['selfie','Owner selfie'],['shopFront','Business photographs'],['legalDocument','Legal documents'],['location','Location'],['claimOwnership','Business ownership'],['noDuplicateBusiness','No duplicate business'],['billing','Membership verification']];
async function loadRealReview(offset=0){
 if(!isVerificationAdmin()||$('business-verification').hidden)return;
 const g=generation,seq=++realReviewSeq,notice=$('real-review-status');clearRealViewer();
 const current=()=>g===generation&&seq===realReviewSeq&&isVerificationAdmin()&&!$('business-verification').hidden;
 $('real-business-review').hidden=false;
 const lists=['real-review-declarations','real-review-evidence','real-review-final'].map(x=>$(x));lists.forEach(x=>x.replaceChildren());
 $('real-review-prev').disabled=true;$('real-review-next').disabled=true;
 notice.textContent='Loading genuine registrations…';
 const el=(tag,text,parent)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=String(text??'—');parent.append(x);return x;};
 const button=(label,parent,fn,local=null)=>{const b=el('button',label,parent);b.type='button';b.onclick=async()=>{if(!current()||b.disabled)return;b.disabled=true;try{await fn();}catch(e){if(current()){if(local)local.textContent='Request not confirmed. Refresh the review if the application has changed, or retry the current step.';handleError(e,'real-review-status');}}finally{if(current())b.disabled=false;}};return b;};
 const checks=(items,parent)=>Object.fromEntries(items.map(([k,label])=>{const l=el('label',undefined,parent),c=document.createElement('input');c.type='checkbox';l.style.display='flex';l.style.alignItems='center';l.style.gap='10px';l.style.margin='10px 0';c.style.width='20px';c.style.height='20px';c.style.minHeight='0';c.style.flex='0 0 20px';c.style.margin='0';l.append(c);el('span',label,l);return [k,c];}));
 const localNotice=parent=>{const n=el('p','',parent);n.setAttribute('role','status');n.setAttribute('aria-live','polite');n.style.fontWeight='600';return n;};
 function wizard(parent,titles){
  const heading=el('h4','',parent),progress=el('progress',undefined,parent);progress.max=titles.length;progress.style.width='100%';progress.setAttribute('aria-label','Review progress');
  const panels=titles.map(()=>el('section',undefined,parent)),hint=localNotice(parent),nav=el('div',undefined,parent);
  nav.style.display='flex';nav.style.flexWrap='wrap';nav.style.gap='8px';
  const back=el('button','Previous',nav),next=el('button','Next',nav);back.type=next.type='button';
  let index=0,requirements=titles.map(()=>()=>[]);
  const sync=()=>{const missing=requirements[index]();heading.textContent='Step '+(index+1)+' of '+titles.length+' · '+titles[index];progress.value=index+1;back.disabled=index===0;next.hidden=index===titles.length-1;next.disabled=missing.length>0;hint.textContent=missing.length?'Required: '+missing.join('; '):'All requirements for this step are met.';};
  function show(i){if(!current())return;clearRealViewer();index=i;panels.forEach((panel,j)=>panel.hidden=i!==j);sync();}
  back.onclick=()=>{if(index>0)show(index-1);};
  next.onclick=()=>{if(index<panels.length-1&&!requirements[index]().length)show(index+1);else sync();};
  return {panels,sync,start:()=>show(0),require:(i,fn)=>{requirements[i]=fn;},missing:()=>requirements.flatMap(fn=>fn())};
 }
 function reviewCard(parent,title){const outer=el('details',undefined,parent);outer.className='panel';el('summary',title,outer);const card=el('div',undefined,outer);outer.addEventListener('toggle',()=>{if(outer.open){for(const sibling of parent.children)if(sibling!==outer&&sibling.tagName==='DETAILS')sibling.open=false;}else if(outer.contains($('real-review-viewer')))clearRealViewer();});if(!parent.querySelector('details[open]'))outer.open=true;return card;}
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
    const card=el('section',undefined,lists[0]);card.className='panel';
    el('h4',row.businessName,card);el('p',[row.province,row.category,row.legalType].filter(Boolean).join(' · '),card);
    el('p','Verified email: '+row.verifiedEmail+' · mobile ending '+row.primaryLast4,card);
    const c=checks([['consent','I reviewed this declaration and confirm independent document capture consent.']],card);
    button('Permit secure document upload',card,async()=>{if(!all(c)){notice.textContent='Confirm the declaration before granting document access.';return;}const r=await apiReview('grant',{id:row.id,confirmedConsent:true});if(r.realEvidenceEnabled!==true||r.businessApproved!==false)throw Error('Capture permission not confirmed.');if(current())await loadRealReview(offset);});
   }
   if(!declarations.value.items.length)el('p','No declarations awaiting access.',lists[0]);
  }else el('p','Declaration review unavailable.',lists[0]);
  if(valid(evidence)){
   for(const row of evidence.value.items){
    const d=row.details||{},card=reviewCard(lists[1],(d.name||'Business')+' · '+row.state.replaceAll('_',' '));
    el('h4',d.name,card);el('p',[d.province,d.businessType,d.legalType,row.state].filter(Boolean).join(' · '),card);
    if(row.state!=='pending_review'){el('p',row.state==='evidence_accepted'?'Evidence accepted. The owner can proceed to membership.':row.state.replaceAll('_',' '),card);for(const [label,v] of [['Province',d.province],['Address',d.location?.address],['Business type',d.businessType],['Directory claim',d.claimKind]])if(v)el('p',label+': '+v,card);continue;}
    if(!Array.isArray(d.assets)||d.assets.length!==3){el('p','Evidence set incomplete. Refresh this application before reviewing.',card);continue;}
    // The owner's saved address is visible immediately, even if GPS failed.
    if(d.location?.address)el('p','Saved business address: '+[d.location.address,d.location.area,d.location.city,d.province].filter(Boolean).join(', '),card);
    const opened=new Set(),pendingLocation=d.location?.directorySearchPending===true||d.location?.latitude==null||d.location?.longitude==null;
    const guide=wizard(card,['Identity and contact','Owner selfie','Business premises','Legal evidence','Business location','Ownership and duplicate check','Review decision']);
    const [identity,selfie,frontage,legal,location,ownership,decisionPanel]=guide.panels;
    const c={};const labels=Object.fromEntries(realEvidenceChecks);
    const groups=[['ownerIdentity','phone'],['selfie'],['frontage'],['legal'],['location'],['claimAuthority','duplicateReview']];
    function details(parent,rows){for(const [label,v] of rows)if(v!==null&&v!==undefined&&v!=='')el('p',label+': '+v,parent);}
    details(identity,[['Verified email',d.verifiedEmail],['Mobile ending',d.primaryLast4],['Business',d.name],['Business type',d.businessType]]);
    details(legal,[['Legal type',d.legalType],['Registered company',d.companyName],['Registration number',d.registrationNumber]]);
    details(location,[['Province',d.province],['Address',d.location?.address],['Area',d.location?.area],['City',d.location?.city],['Coordinates',pendingLocation&&d.location?.latitude==null?'Not supplied':[d.location?.latitude,d.location?.longitude].join(', ')]]);
    if(d.declaredProvince&&d.declaredProvince!==d.province)el('p','Original declaration province: '+d.declaredProvince+'. Confirm the corrected province independently.',location);
    if(d.location?.locationSource==='manual')el('p','Owner-entered location, not GPS. Independently check the map pin and address.',location);
    if(pendingLocation){
     const help=el('section',undefined,card);help.className='panel';
     // Before the wizard so a new review does not have to reopen documents twice.
     card.insertBefore(help,guide.panels[0]);
     el('h4','Resolve saved business location',help);
     el('p','GPS is unavailable or the directory check is pending. Confirm the saved address independently, locate the actual premises, and copy its map pin. Never use the Admin device location unless it is at the premises.',help);
     const addressText=[d.location?.address,d.location?.area,d.location?.city,d.province,'South Africa'].filter(Boolean).join(', ');
     if(d.location?.address){const a=el('a','Search saved address on OpenStreetMap (opens new tab)',help);a.href='https://www.openstreetmap.org/search?query='+encodeURIComponent(addressText);a.target='_blank';a.rel='noopener noreferrer';}
     const pin=el('input',undefined,el('label','Verified map pin (latitude, longitude or OpenStreetMap share URL)',help));pin.type='text';
     if(Number.isFinite(d.location?.latitude)&&Number.isFinite(d.location?.longitude))pin.value=d.location.latitude+', '+d.location.longitude;
     const explanation=el('textarea',undefined,el('label','How did you independently verify this address and pin?',help));explanation.maxLength=500;
     const feedback=localNotice(help),choices=el('div',undefined,help);
     function readPin(){
      const raw=pin.value.trim();let a,b;
      const pair=raw.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
      if(pair){a=Number(pair[1]);b=Number(pair[2]);}
      else {try{const u=new URL(raw);if(u.protocol!=='https:'||!['www.openstreetmap.org','openstreetmap.org'].includes(u.hostname))return null;
       const m=u.hash.match(/^#map=\d+\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/);
       if(u.searchParams.has('mlat')&&u.searchParams.has('mlon')){a=Number(u.searchParams.get('mlat'));b=Number(u.searchParams.get('mlon'));}else if(m){a=Number(m[1]);b=Number(m[2]);}
      }catch{return null;}}
      return Number.isFinite(a)&&Number.isFinite(b)&&a>=-35&&a<=-22&&b>=16&&b<=33?{latitude:a,longitude:b}:null;
     }
     pin.addEventListener('input',()=>{choices.replaceChildren();feedback.textContent='';});
     button('Check Teyza directory for this pin',help,async()=>{
      const coords=readPin();if(!coords){feedback.textContent='Enter a valid South African map pin.';return;}
      choices.replaceChildren();feedback.textContent='Checking nearby Teyza businesses…';
      const result=await apiReview('review',{id:row.id,revision:row.revision,decision:'location_lookup',...coords});
      if(!current()||JSON.stringify(readPin())!==JSON.stringify(coords))return;
      if(result?.businessApproved!==false||!Array.isArray(result.candidates))throw Error('Directory check unavailable.');
      feedback.textContent='Directory check complete. Confirm the correct business before saving.';
      const selected=el('select',undefined,el('label','Directory claim',choices));
      const option=(value,label)=>{const o=el('option',label,selected);o.value=value;return o;};
      option('','Select verified business or new listing');
      if(result.claimKind==='new'&&!result.candidates.some(x=>x.suggested))option('new','No matching business — new listing');
      for(const candidate of result.candidates){if(result.claimKind==='new'||candidate.placeId===result.placeId)option(candidate.placeId,[candidate.name,candidate.address,candidate.distanceM+' m'].filter(Boolean).join(' · '));}
      if(selected.children.length===1){feedback.textContent='The recorded claim cannot be verified at this pin. Check the location or request correction.';return;}
      const confirmed=checks([['location','I independently confirmed that this pin is the actual business premises.'],['owner','If changing a new listing to an existing business, I confirmed the claim with the owner.']],choices);
      button('Save verified location for review',choices,async()=>{
       if(!selected.value||!confirmed.location.checked||explanation.value.trim().length<8){feedback.textContent='Select the claim, confirm the premises and explain the verification.';return;}
       if(JSON.stringify(readPin())!==JSON.stringify(coords)){feedback.textContent='The map pin changed. Check the directory again.';return;}
       const kind=selected.value==='new'?'new':'existing';
       if(kind==='existing'&&result.claimKind==='new'&&!confirmed.owner.checked){feedback.textContent='Confirm the existing business claim with the owner first.';return;}
       const saved=await apiReview('review',{id:row.id,revision:row.revision,decision:'location_resolve',...coords,kind,placeId:kind==='new'?null:selected.value,ownerConfirmedClaim:confirmed.owner.checked,reason:explanation.value.trim()});
       if(saved?.state!=='pending_review'||saved.locationResolved!==true||saved.businessApproved!==false||saved.revision!==row.revision+1)throw Error('Location update not confirmed.');
       if(current()){await loadRealReview(offset);resultNotice('Verified location saved. Continue independent evidence review on the same application.');}
      },feedback);
     },feedback);
     el('p','Resolve the saved address above before accepting evidence. If the premises cannot be independently located, request correction.',location);
    }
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
         const canvas=$('real-review-canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;canvas.getContext('2d').drawImage(bitmap,0,0);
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
      ...(i===4&&pendingLocation?['Location or directory verification must be completed']:[])
     ]);
    }
    el('p','All preceding checks must be completed before accepting evidence. This does not approve the business or activate membership.',decisionPanel);
    const note=reason(decisionPanel),feedback=localNotice(decisionPanel);
    guide.require(6,()=>note.value.trim().length<3?['Enter a review reason (at least 3 characters)']:[]);
    note.addEventListener('input',guide.sync);
    button('Accept verification evidence',decisionPanel,async()=>{
     const missing=guide.missing();if(missing.length||opened.size!==3||pendingLocation){feedback.textContent='Cannot accept: '+(missing.join('; ')||'Complete document and location verification.');return;}
     const r=await apiReview('review',{id:row.id,revision:row.revision,decision:'evidence_accepted',checks:values(c),reason:note.value.trim()});
     if(r?.state!=='evidence_accepted'||r.businessApproved!==false)throw Error('Evidence acceptance not confirmed.');
     if(current()){await loadRealReview(offset);resultNotice('Verification evidence accepted. The business owner may continue to membership.');}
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
    const card=reviewCard(lists[2],(row.name||'Business application')+' · '+row.state.replaceAll('_',' '));
    el('h4',row.name||'Business application',card);el('p',[row.province,row.mode,row.state].filter(Boolean).join(' · '),card);
    if(row.state!=='pending_review')continue;
    const guide=wizard(card,['Identity and contact','Verification evidence','Location and ownership','Membership','Final approval']);
    const groups=[realFinalChecks.slice(0,2),realFinalChecks.slice(2,5),realFinalChecks.slice(5,8),realFinalChecks.slice(8)],c={};
    const prior=valid(evidence)?evidence.value.items.find(x=>x.id===row.id&&x.state==='evidence_accepted'):null,d=prior?.details;
    if(d){for(const [i,lines] of [[0,[['Email',d.verifiedEmail],['Mobile ending',d.primaryLast4]]],[1,[['Evidence status','Accepted'],['Legal type',d.legalType]]],[2,[['Province',d.province],['Address',d.location?.address],['Area',d.location?.area],['City',d.location?.city],['Directory claim',d.claimKind]]]])for(const [label,value] of lines)if(value)el('p',label+': '+value,guide.panels[i]);}
    else el('p','Earlier evidence summary is not in this loaded queue. Check the accepted review before confirming evidence.',guide.panels[1]);
    el('p',row.mode==='voucher'?'Voucher membership: verify the reserved voucher and listing entitlement.':row.mode==='card'?'Card membership: verify the required completed card verification and refund.':'Verify the recorded membership selection.',guide.panels[3]);
    for(let i=0;i<groups.length;i++){
     el('p',i===1?'Confirm the accepted independent evidence review for this application.':'Confirm each requirement against the submitted application.',guide.panels[i]);
     Object.assign(c,checks(groups[i],guide.panels[i]));
     groups[i].forEach(([k])=>c[k].addEventListener('change',guide.sync));guide.require(i,()=>missingChecks(c,groups[i]));
    }
    const decision=guide.panels[4],note=reason(decision),feedback=localNotice(decision);
    guide.require(4,()=>note.value.trim().length<8?['Enter an approval reason (at least 8 characters)']:[]);note.addEventListener('input',guide.sync);
    button('Approve business',decision,async()=>{
     const missing=guide.missing();if(missing.length){feedback.textContent='Cannot approve: '+missing.join('; ');return;}
     if(!window.confirm('Approve this business application?'))return;
     const r=await apiReview('final-decide',{id:row.id,revision:row.revision,decision:'approve',checks:values(c),reason:note.value.trim()});
     if(r.businessApproved!==true)throw Error('Approval not confirmed.');
     if(current()){await loadRealReview(offset);resultNotice('Business approval confirmed by the server.');}
    },feedback);
    const resolve=el('details',undefined,card);el('summary','Request correction or reject',resolve);const correction=reason(resolve),resolution=localNotice(resolve);
    for(const [decision,label] of [['needs_correction','Request correction'],['reject','Reject application']])button(label,resolve,async()=>{
     if(correction.value.trim().length<8){resolution.textContent='Enter a review reason (at least 8 characters).';return;}
     if(!window.confirm(label+' for this application?'))return;
     await apiReview('final-decide',{id:row.id,revision:row.revision,decision,checks:{},reason:correction.value.trim()});
     if(current()){await loadRealReview(offset);resultNotice('Final application decision recorded.');}
    },resolution);
    guide.start();
   }
   $('real-review-prev').disabled=offset===0;$('real-review-next').disabled=offset+final.value.items.length>=final.value.total||!final.value.items.length;
   if(!final.value.items.length)el('p','No final applications.',lists[2]);
  }else el('p','Final approval is not enabled.',lists[2]);
  const queueData=[declarations,evidence,final],queueNames=['Document access','Evidence review','Final approval'];
  let tabs=$('real-review-queues');
  if(!tabs){tabs=el('div',undefined,$('real-business-review'));tabs.id='real-review-queues';tabs.setAttribute('aria-label','Business verification queues');lists[0].parentNode.insertBefore(tabs,lists[0].previousElementSibling);}
  tabs.replaceChildren();tabs.style.display='flex';tabs.style.flexWrap='wrap';tabs.style.gap='8px';tabs.style.margin='12px 0';
  const finalPrev=$('real-review-prev').disabled,finalNext=$('real-review-next').disabled;
  const tabButtons=queueNames.map((label,i)=>{const b=el('button',label+' ('+(valid(queueData[i])?queueData[i].value.items.filter(r=>i===0||r.state==='pending_review').length:'unavailable')+')',tabs);b.type='button';b.onclick=()=>selectQueue(i);return b;});
  function selectQueue(i){if(!current())return;clearRealViewer();realReviewQueue=i;lists.forEach((list,j)=>{list.hidden=i!==j;const heading=list.previousElementSibling;if(heading?.tagName==='H4')heading.hidden=i!==j;tabButtons[j].setAttribute('aria-pressed',String(i===j));tabButtons[j].disabled=i===j;});$('real-review-prev').hidden=$('real-review-next').hidden=i!==2;$('real-review-prev').disabled=finalPrev;$('real-review-next').disabled=finalNext;}
  if(realReviewQueue===null)realReviewQueue=valid(evidence)&&evidence.value.items.some(r=>r.state==='pending_review')?1:valid(declarations)&&declarations.value.items.length?0:2;
  selectQueue(realReviewQueue);
  notice.textContent='Review queues refreshed. Select a business and complete each step in order.';
 }catch(e){if(current()){lists.forEach(x=>x.replaceChildren());handleError(e,'real-review-status');}}
}
$('real-review-close').onclick=clearRealViewer;
$('real-review-refresh').onclick=()=>loadRealReview(realFinalOffset);
$('real-review-prev').onclick=()=>loadRealReview(Math.max(0,realFinalOffset-50));
$('real-review-next').onclick=()=>loadRealReview(realFinalOffset+50);
