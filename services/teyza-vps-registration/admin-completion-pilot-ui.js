// Candidate addition to the existing full-Admin Business Verification view.
var completionSeq=0;
function resetCompletionPilot(){++completionSeq;$('completion-pilot').hidden=true;$('completion-pilot-items').replaceChildren();}
async function loadCompletionPilot(){
 if(!isVerificationAdmin()||$('business-verification').hidden)return;
 const g=generation,seq=++completionSeq,p=$('completion-pilot'),items=$('completion-pilot-items'),notice=$('completion-pilot-status');
 p.hidden=false;items.replaceChildren();notice.textContent='Loading synthetic registration reviews…';
 const current=()=>g===generation&&seq===completionSeq&&isVerificationAdmin()&&!$('business-verification').hidden;
 try{
  const r=await api('registrations/synthetic/list',{});
  if(!current())return;
  if(r.scope!=='synthetic_registration_reviews_only'||r.syntheticOnly!==true||!Array.isArray(r.items)||r.items.length>50)throw Error('Test queue unavailable.');
  notice.textContent=r.items.length?r.items.length+' synthetic test review(s)':'No current synthetic test submissions.';
  for(const row of r.items){
   if(row.syntheticOnly!==true)throw Error('Non-test record refused.');
   const card=document.createElement('section');card.className='panel';
   const add=(tag,value,parent=card)=>{const e=document.createElement(tag);e.textContent=String(value);parent.append(e);return e;};
   add('h3',row.businessName+' — SYNTHETIC TEST');
   add('p',row.province+' · '+row.claimKind+' · '+row.mode+' · '+row.state);
   if(row.placeId)add('p','Test directory reference: '+row.placeId);
   add('p','Three sample slots: '+row.sampleSlots.join(', ')+'. No actual ownership or membership proof.');
   if(row.state==='pending_test_review'){
    const checks={};
    for(const [key,label] of [['evidence','Checked sample evidence metadata'],['claim','Checked test claim / duplicate review'],['membership','Checked test membership path'],['syntheticOnly','Confirmed no real business approval']]){
     const l=add('label',label),input=document.createElement('input');input.type='checkbox';l.prepend(input);checks[key]=input;
    }
    const controls=[];
    for(const [decision,label] of [['test_accepted','Accept test review'],['test_needs_correction','Request test correction'],['test_rejected','Reject test review']]){
     const b=add('button',label);b.type='button';controls.push(b);
     b.onclick=async()=>{
      if(!current())return;
      if(Object.values(checks).some(x=>!x.checked)){notice.textContent='Complete the four test-review checks.';return;}
      controls.forEach(x=>x.disabled=true);
      try{
       const result=await api('registrations/synthetic/review',{id:row.id,revision:row.revision,decision,checks:Object.fromEntries(Object.keys(checks).map(k=>[k,true]))});
       if(!current())return;
       if(result.syntheticOnly!==true||result.businessApproved!==false||result.membershipActivated!==false)throw Error('Unexpected test decision.');
       await loadCompletionPilot();
      }catch(e){if(current()){controls.forEach(x=>x.disabled=false);handleError(e,'completion-pilot-status');}}
     };
    }
   }
   items.append(card);
  }
 }catch(e){if(current()){items.replaceChildren();handleError(e,'completion-pilot-status');}}
}
$('completion-pilot-refresh').onclick=loadCompletionPilot;
