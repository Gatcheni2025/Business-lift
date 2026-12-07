// Full Admin only; no images in persistent storage, no HTML injection.
var realReviewSeq=0,realViewerSeq=0,realFinalOffset=0;
function clearRealViewer(){
 ++realViewerSeq;const c=$('real-review-canvas');c.width=1;c.height=1;$('real-review-viewer').hidden=true;
}
function resetRealReview(){
 ++realReviewSeq;realFinalOffset=0;clearRealViewer();$('real-business-review').hidden=true;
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
 const button=(label,parent,fn)=>{const b=el('button',label,parent);b.type='button';b.onclick=async()=>{if(!current()||b.disabled)return;b.disabled=true;try{await fn();}catch(e){if(current())handleError(e,'real-review-status');}finally{if(current())b.disabled=false;}};return b;};
 const checks=(items,parent)=>Object.fromEntries(items.map(([k,label])=>{const l=el('label',label,parent),c=document.createElement('input');c.type='checkbox';l.prepend(c);return [k,c];}));
 const all=c=>Object.values(c).every(x=>x.checked);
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
    const d=row.details||{},card=el('section',undefined,lists[1]);card.className='panel';
    el('h4',d.name,card);el('p',[d.province,d.businessType,d.legalType,row.state].filter(Boolean).join(' · '),card);
    for(const [label,v] of [['Email',d.verifiedEmail],['Mobile ending',d.primaryLast4],['Registered company',d.companyName],['Registration number',d.registrationNumber],['Address',d.location?.address],['Area',d.location?.area],['City',d.location?.city],['Coordinates',[d.location?.latitude,d.location?.longitude].join(', ')],['Directory claim',d.claimKind],['Directory ID',d.placeId]])if(v)el('p',label+': '+v,card);
    if(d.declaredProvince&&d.declaredProvince!==d.province)el('p','Original declaration province: '+d.declaredProvince+'; owner correction requires confirmation.',card);
    if(d.location?.locationSource==='manual')el('p','Owner-entered location, not GPS. Independently check the map pin and address.',card);
    const pendingLocation=d.location?.directorySearchPending===true||d.location?.latitude==null||d.location?.longitude==null;
    if(pendingLocation)el('p','Location or directory check pending. Request correction before accepting evidence.',card);
    if(row.state!=='pending_review')continue;
    const opened=new Set();
    if(!Array.isArray(d.assets)||d.assets.length!==3){el('p','Evidence set incomplete.',card);continue;}
    for(const asset of d.assets)button('View private '+asset.kind,card,async()=>{
     clearRealViewer();const viewer=realViewerSeq;
     const r=await apiReview('view',{id:row.id,revision:row.revision,assetId:asset.assetId});
     if(!current()||viewer!==realViewerSeq)return;
     if(r?.mime!=='image/jpeg'||typeof r.base64!=='string'||r.base64.length>13981016)throw Error('Document unavailable.');
     const bytes=Uint8Array.from(atob(r.base64),c=>c.charCodeAt(0));let bitmap;
     try{
      bitmap=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
      if(!current()||viewer!==realViewerSeq)return;
      if(bitmap.width<1||bitmap.height<1||bitmap.width*bitmap.height>24000000)throw Error('Unexpected image dimensions.');
      const canvas=$('real-review-canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;canvas.getContext('2d').drawImage(bitmap,0,0);
      $('real-review-viewer-title').textContent='Private '+asset.kind;$('real-review-viewer').hidden=false;opened.add(asset.assetId);
     }finally{bytes.fill(0);bitmap?.close();}
    });
    const c=checks(realEvidenceChecks,card),note=reason(card);
    for(const [decision,label] of [['evidence_accepted','Accept verification evidence'],['needs_correction','Request evidence correction'],['rejected','Reject verification evidence']])button(label,card,async()=>{
     if(note.value.trim().length<3||(decision==='evidence_accepted'&&(!all(c)||opened.size!==3||pendingLocation))){notice.textContent=pendingLocation?'Location or directory check pending. Request correction with a reason.':'For acceptance, complete all checks and inspect every document. Enter a review reason.';return;}
     await apiReview('review',{id:row.id,revision:row.revision,decision,checks:values(c),reason:note.value.trim()});
     if(current())await loadRealReview(offset);
    });
   }
   if(!evidence.value.items.length)el('p','No current evidence reviews.',lists[1]);
  }else el('p','Private evidence review unavailable.',lists[1]);
  if(valid(final)&&Number.isSafeInteger(final.value.total)&&final.value.offset===offset){
   realFinalOffset=offset;
   for(const row of final.value.items){
    const card=el('section',undefined,lists[2]);card.className='panel';
    el('h4',row.name||'Business application',card);el('p',[row.province,row.mode,row.state].filter(Boolean).join(' · '),card);
    if(row.state!=='pending_review')continue;
    const c=checks(realFinalChecks,card),note=reason(card);
    for(const [decision,label] of [['approve','Approve business'],['needs_correction','Request correction'],['reject','Reject application']])button(label,card,async()=>{
     if(note.value.trim().length<8||(decision==='approve'&&!all(c))){notice.textContent='Enter a review reason and complete all checks for approval.';return;}
     if(!window.confirm(label+' for this application?'))return;
     const r=await apiReview('final-decide',{id:row.id,revision:row.revision,decision,checks:decision==='approve'?values(c):{},reason:note.value.trim()});
     if(decision==='approve'&&r.businessApproved!==true)throw Error('Approval not confirmed.');
     if(current())await loadRealReview(offset);
    });
   }
   $('real-review-prev').disabled=offset===0;$('real-review-next').disabled=offset+final.value.items.length>=final.value.total||!final.value.items.length;
   if(!final.value.items.length)el('p','No final applications.',lists[2]);
  }else el('p','Final approval is not enabled.',lists[2]);
  notice.textContent='Review queues refreshed. Only server-confirmed decisions change an application.';
 }catch(e){if(current()){lists.forEach(x=>x.replaceChildren());handleError(e,'real-review-status');}}
}
$('real-review-close').onclick=clearRealViewer;
$('real-review-refresh').onclick=()=>loadRealReview(realFinalOffset);
$('real-review-prev').onclick=()=>loadRealReview(Math.max(0,realFinalOffset-50));
$('real-review-next').onclick=()=>loadRealReview(realFinalOffset+50);
