// Candidate final journey. All vouchers, membership and decisions are test-only.
const states=['location_required','choose_membership','waiting_for_test_voucher','ready_for_test_submission','pending_test_review','test_accepted','test_needs_correction','test_rejected'];
export function checkedCompletion(x){
 if(!x||x.syntheticOnly!==true||x.registrationCreated!==false||x.paymentCollected!==false||x.membershipActivated!==false||
  !states.includes(x.state)||!Number.isSafeInteger(x.revision)||x.revision<0||
  (x.mode!==undefined&&!['voucher','card','request_voucher'].includes(x.mode)))throw Error('Test registration status unavailable.');
 return x;
}
export async function mountCompletion(container,{api,onStage=()=>{}}){
 const doc=container.ownerDocument;
 const el=(tag,text,parent=container)=>{const n=doc.createElement(tag);if(text!==undefined)n.textContent=text;parent.append(n);return n;};
 let state=checkedCompletion(await api.completionStatus()),busy=false;
 function render(){
  if(!container.isConnected)return;
  container.replaceChildren();
  if(state.state==='location_required')return;
  onStage(6);
  el('h3','Membership and voucher redemption');
  el('p','Private test only. No actual voucher will be consumed, no card details are collected and no membership is activated.').className='help';
  el('p','Business listing: R99 per month. Eligible vouchers: R1,188 listing credit for 12 months. Selling and advertising are separate services.');
  const notice=el('p','');notice.setAttribute('role','status');
  const run=async(fn)=>{if(busy)return;busy=true;const controls=[...container.querySelectorAll('button,input,select')];controls.forEach(n=>n.disabled=true);
   try{state=checkedCompletion(await fn());render();}catch{notice.textContent='Unable to complete the test. Refresh saved progress and try again.';}
   finally{busy=false;controls.forEach(n=>{if(n.isConnected)n.disabled=false;});}};
  const button=(text,fn)=>{const b=el('button',text);b.type='button';b.className='primary block';b.addEventListener('click',fn);return b;};
  const labels={waiting_for_test_voucher:'Test voucher request recorded — not submitted; no message sent',ready_for_test_submission:'Test membership ready',pending_test_review:'Waiting for independent Admin test review',test_accepted:'Admin test review accepted — not a real business approval',test_needs_correction:'Admin requested a test correction',test_rejected:'Admin test review rejected'};
  if(labels[state.state])el('p',labels[state.state]);
  if(['pending_test_review','test_accepted','test_rejected'].includes(state.state)){
   onStage(7);
   button('Refresh Admin test status',()=>void run(()=>api.completionStatus()));
   return;
  }
  const label=el('label','Choose test membership path'),select=el('select',undefined,label);
  for(const [value,name] of [['voucher','Redeem test voucher — 12 months free listing'],['request_voucher','Request a test voucher'],['card','R99/month — simulate R10 refundable card verification']]){
   const o=el('option',name,select);o.value=value;
  }
  if(state.mode)select.value=state.mode;
  const consentLabel=el('label','I understand this is a synthetic test and no payment or actual voucher redemption takes place.');
  const check=el('input',undefined,consentLabel);check.type='checkbox';
  button('Save test membership',()=>{
   if(!check.checked){notice.textContent='Confirm the test-only consent.';return;}
   void run(()=>api.completionMembership({mode:select.value,code:select.value==='voucher'?'TEYZA-TEST-1188':null,testOnly:true,revision:state.revision}));
  });
  if(state.state==='ready_for_test_submission'){
   el('h3','Submit for secure Admin test verification');
   el('p','The three sample images, fixed-location claim and test membership will be bound to this submission. The reviewer cannot activate your business.');
   button('Submit test registration',()=>{if(!check.checked){notice.textContent='Confirm the test-only consent.';return;}void run(()=>api.completionSubmit({testOnly:true,revision:state.revision}));});
  }
 }
 render();
}
