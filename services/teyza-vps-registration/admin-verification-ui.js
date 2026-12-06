
// New VPS applications are intentionally independent of the legacy App feed.
var verifySeq=0,verifyDetailSeq=0,verifyOffset=0;
const verifyLabels={pending_review:'Waiting for approval',needs_correction:'Needs correction',approved:'Approved',rejected:'Rejected'};
function clearVerificationDetail(){verifyDetailSeq=(verifyDetailSeq||0)+1;$('verify-detail').hidden=true;$('verify-facts').replaceChildren();$('verify-detail-status').textContent='';}
function resetVerification(){
 verifySeq=(verifySeq||0)+1;verifyOffset=0;
 for(const id of ['verify-total','verify-pending','verify-approved','verify-correction'])$(id).textContent='—';
 $('verify-rows').replaceChildren();$('verify-filter').value='all';$('verify-status').textContent='';
 $('verify-prev').disabled=true;$('verify-next').disabled=true;clearVerificationDetail();
}
function isVerificationAdmin(){return !!token&&identity?.role==='admin'&&identity.scope==='full';}
async function loadVerification(offset=0){
 if(!isVerificationAdmin())return;
 const g=generation,seq=++verifySeq,filter=$('verify-filter').value;
 clearVerificationDetail();
 $('verify-rows').replaceChildren();$('verify-prev').disabled=true;$('verify-next').disabled=true;
 for(const id of ['verify-total','verify-pending','verify-approved','verify-correction'])$(id).textContent='—';
 $('verify-status').textContent='Loading submitted applications…';
 try{
  const r=await api('registrations/verification/list',{filter,offset});
  if(g!==generation||seq!==verifySeq||!isVerificationAdmin()||$('business-verification').hidden)return;
  if(r.scope!=='vps_submitted_applications_only'||!Array.isArray(r.items)||!Number.isSafeInteger(r.total)||r.total<0||r.offset!==offset)throw Error('Unexpected verification queue response.');
  for(const [id,key] of [['verify-total','total'],['verify-pending','pending'],['verify-approved','approved'],['verify-correction','needsCorrection']]){
   const v=r.counts?.[key];if(!Number.isSafeInteger(v)||v<0)throw Error('Verification totals could not be checked.');$(id).textContent=v.toLocaleString('en-ZA');
  }
  verifyOffset=offset;
  for(const item of r.items){
   const tr=document.createElement('tr');
   for(const value of [item.business_name,[item.area,item.province].filter(Boolean).join(' · '),registrationSourceLabels[item.source]||'Source not confirmed',verifyLabels[item.status]||'Status not confirmed',when(item.submitted_at)]){
    const td=document.createElement('td');td.textContent=value||'—';tr.append(td);
   }
   const cell=document.createElement('td'),b=document.createElement('button');b.type='button';b.textContent='Open application';
   b.onclick=()=>openVerification(item.registration_id);cell.append(b);tr.append(cell);$('verify-rows').append(tr);
  }
  $('verify-status').textContent=r.total?String(r.offset+1)+'–'+String(r.offset+r.items.length)+' of '+String(r.total)+' submitted applications':'No submitted applications in the new VPS database.';
  $('verify-prev').disabled=offset===0;$('verify-next').disabled=offset+r.items.length>=r.total||!r.items.length;
 }catch(e){if(g===generation&&seq===verifySeq){$('verify-rows').replaceChildren();for(const id of ['verify-total','verify-pending','verify-approved','verify-correction'])$(id).textContent='—';handleError(e,'verify-status');}}
}
async function openVerification(id){
 if(!isVerificationAdmin())return;
 clearVerificationDetail();const g=generation,seq=verifyDetailSeq;
 $('verify-detail').hidden=false;$('verify-detail-status').textContent='Loading application…';
 try{
  const r=await api('registrations/verification/detail',{id});
  if(g!==generation||seq!==verifyDetailSeq||!isVerificationAdmin()||$('business-verification').hidden)return;
  if(r.registrationId!==id||r.reviewEnabled!==false||!Array.isArray(r.evidence))throw Error('Application details could not be verified.');
  const fields=[['Business',r.businessName],['Business type',r.businessType],['Legal type',r.legalType],['Address',r.address],['Province',r.province],['Status',verifyLabels[r.status]],['Sign-in provider',r.provider],['SMS verification evidence',r.phoneEvidenceRecorded?'Recorded — inspect before approval':'Not recorded'],['WhatsApp',r.whatsappChoice],['Location evidence',r.locationEvidenceRecorded?'Recorded — inspect before approval':'Not recorded'],['Directory match',r.claimType],['Listing activation path',r.billingPath],['Submitted',when(r.submittedAt)],...r.evidence.map(e=>['Evidence: '+String(e.kind),'Scan state: '+String(e.scanState)])];
  for(const [label,value] of fields){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value||'—';$('verify-facts').append(dt,dd);}
  $('verify-detail-status').textContent='Metadata only. The original evidence viewer is not connected.';
 }catch(e){if(g===generation&&seq===verifyDetailSeq)handleError(e,'verify-detail-status');}
}
$('verify-refresh').onclick=()=>loadVerification(verifyOffset);
$('verify-filter').onchange=()=>loadVerification(0);
$('verify-prev').onclick=()=>loadVerification(Math.max(0,verifyOffset-50));
$('verify-next').onclick=()=>loadVerification(verifyOffset+50);
$('verify-close').onclick=clearVerificationDetail;
