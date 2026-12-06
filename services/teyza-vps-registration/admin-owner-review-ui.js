// Identity intake read-only view in the permanent Business Verification page.
var ownerIntakeSequence=0,ownerIntakeOffset=0;
const ownerIntakeIntents={new_business:'New business',existing_business:'Existing business',unsure:'Unsure'};
const ownerIntakeProviders={'google.com':'Google','apple.com':'Apple','facebook.com':'Facebook'};
function resetOwnerIntake(){
 ++ownerIntakeSequence;ownerIntakeOffset=0;
 $('owner-identity-review').hidden=true;
 $('owner-intake-rows').replaceChildren();
 $('owner-intake-status').textContent='';
 $('owner-intake-prev').disabled=true;$('owner-intake-next').disabled=true;
}
async function loadOwnerIntake(offset=0){
 if(!isVerificationAdmin()||$('business-verification').hidden)return;
 const g=generation,seq=++ownerIntakeSequence;
 $('owner-identity-review').hidden=false;
 $('owner-intake-rows').replaceChildren();
 $('owner-intake-prev').disabled=true;$('owner-intake-next').disabled=true;
 $('owner-intake-status').textContent='Loading identity requests…';
 try{
  const r=await api('registrations/identity/list',{offset});
  if(g!==generation||seq!==ownerIntakeSequence||!isVerificationAdmin()||$('business-verification').hidden)return;
  if(r.scope!=='vps_provisional_identities_only'||!Array.isArray(r.items)||r.items.length>50||
     !Number.isSafeInteger(r.total)||r.total<0||r.offset!==offset)throw Error('Identity queue could not be verified.');
  ownerIntakeOffset=offset;
  for(const item of r.items){
   const tr=document.createElement('tr');
   const status=item.existing_email_collision?'Existing email — assisted review required':'Pending independent review';
   for(const value of [item.verified_email,ownerIntakeProviders[item.provider_id]||'Not confirmed',
     ownerIntakeIntents[item.declared_intent]||'Not confirmed',status,when(item.created_at)]){
    const td=document.createElement('td');td.textContent=value||'—';tr.append(td);
   }
   $('owner-intake-rows').append(tr);
  }
  $('owner-intake-status').textContent=r.total?String(offset+1)+'–'+String(offset+r.items.length)+' of '+String(r.total)+' pending identities':'No pending identity requests.';
  $('owner-intake-prev').disabled=offset===0;
  $('owner-intake-next').disabled=offset+r.items.length>=r.total||!r.items.length;
 }catch(e){
  if(g===generation&&seq===ownerIntakeSequence){$('owner-intake-rows').replaceChildren();handleError(e,'owner-intake-status');}
 }
}
$('owner-intake-refresh').onclick=()=>loadOwnerIntake(ownerIntakeOffset);
$('owner-intake-prev').onclick=()=>loadOwnerIntake(Math.max(0,ownerIntakeOffset-50));
$('owner-intake-next').onclick=()=>loadOwnerIntake(ownerIntakeOffset+50);
