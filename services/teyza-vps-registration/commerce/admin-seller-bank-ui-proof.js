
function teyzaResetSellerBankReview(){document.getElementById('teyza-bank-review-content')?.remove();}
async function teyzaLoadSellerBankReview(){
 if(!isVerificationAdmin())return;
 const root=$('seller-bank-review');if(!root||root.hidden)return;
 teyzaResetSellerBankReview();
 const g=generation,p=document.createElement('section');p.id='teyza-bank-review-content';p.className='card';root.append(p);
 const live=()=>g===generation&&isVerificationAdmin()&&!root.hidden&&document.getElementById(p.id)===p;
 const el=(tag,txt,parent=p)=>{const x=document.createElement(tag);if(txt!==null)x.textContent=txt;parent.append(x);return x;};
 const request=d=>api('crm/list',{sellerBankReview:d});
 const status=el('p','Loading seller banking applications...');status.setAttribute('role','status');
 const reload=el('button','Refresh banking applications');reload.type='button';reload.onclick=()=>void teyzaLoadSellerBankReview();
 try{
  const response=await request({action:'list'});if(!live())return;
  if(!Array.isArray(response.rows))throw Error();
  const summary=await api('crm/list',{shopperCommerceOverview:true});if(!live())return;
  if(summary&&summary.orders&&summary.payments){
   el('h3','Commercial overview');
   el('p','Verified settlement accounts: '+summary.verifiedSettlementAccounts+' | Eligible card sellers: '+summary.eligibleCardSellers);
   el('p','Orders: '+summary.orders.total+' | Paid card orders: '+summary.payments.paid+' | Refund review: '+summary.payments.refundReview);
  }
  el('h3','Seller banking review queue');
  el('p','Card payment activation requests');
  el('p','Cash is the default payment choice for eligible selling businesses. Review submitted banking details and proof before enabling card payments.');
  el('p',response.providerWritesEnabled?'Provider operations require separate confirmation for each seller.':'Provider creation and paid validation are disabled.');
  if(!response.rows.length)el('p','No banking applications awaiting review.');
  for(const x of response.rows){
   const box=el('details',null);box.className='card';
   el('summary',(x.business||'Business')+' | '+x.review_state,box);
   el('p','Request: '+x.request_id+' | Bank code: '+x.bank_code+' | Account ending '+x.bank_last4,box);
   el('p','Selling membership: '+(x.selling_active?'Active':'Not active'),box);
   if(x.commission_bps!=null)el('p','Accepted commission: '+(Number(x.commission_bps)/100).toFixed(2)+'%; processing fees: '+(x.fee_bearer==='subaccount'?'seller':'Teyza'),box);
   if(x.provider_code)el('p','Paystack subaccount: '+x.provider_code,box);
   if(!x.can_review){el('p','Independent Admin required.',box);continue;}
   const state=x.review_state;
   if(['validation_claimed','subaccount_claimed','review_required'].includes(state)){
    el('p','External operation already claimed. Reconcile with Paystack before any retry. No second charge or subaccount creation will be attempted automatically.',box);continue;
   }
   const controls=el('div',null,box);
   let proofApproved=false,proofHash=null,proofUrl=null;
   const proofStatus=el('p','Proof of account must be checked before bank validation.',controls);
   const proofImage=el('img',null,controls);proofImage.alt='Private proof of bank account';proofImage.hidden=true;proofImage.style.maxWidth='100%';proofImage.style.maxHeight='700px';
   const proofRead=el('button','View proof of account',controls);proofRead.type='button';
   const proofApprove=el('button','Approve proof of account',controls);proofApprove.type='button';proofApprove.disabled=true;
   const proofClose=el('button','Close private document',controls);proofClose.type='button';proofClose.hidden=true;
   const closeProof=()=>{if(proofUrl)URL.revokeObjectURL(proofUrl);proofUrl=null;proofImage.removeAttribute('src');proofImage.hidden=true;proofClose.hidden=true;proofApprove.disabled=true;proofHash=null;};
   proofClose.onclick=closeProof;
   box.addEventListener('toggle',()=>{if(!box.open)closeProof();});
   proofRead.onclick=async()=>{closeProof();proofRead.disabled=true;try{const r=await request({action:'proof_read',id:x.request_id});if(!live())return;
     if(r.state!=='proof_available'||typeof r.imageBase64!=='string'||r.imageBase64.length>327680||!/^[a-f0-9]{64}$/.test(r.proofFingerprint))throw Error();
     const bytes=Uint8Array.from(atob(r.imageBase64),c=>c.charCodeAt(0));proofUrl=URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'}));bytes.fill(0);proofImage.src=proofUrl;proofImage.hidden=false;proofClose.hidden=false;proofHash=r.proofFingerprint;proofApproved=r.approved===true;proofApprove.disabled=proofApproved;proofStatus.textContent=proofApproved?'Proof already approved.':'Check account holder and account number against this business and its submitted bank details.';
   }catch{if(live())proofStatus.textContent='No reviewable proof found. Ask the owner to submit a readable bank confirmation.';}finally{if(live())proofRead.disabled=false;}};
   proofApprove.onclick=async()=>{if(!proofHash||!window.confirm('Confirm that this bank proof matches the business owner and submitted account details?'))return;proofApprove.disabled=true;
    try{const r=await request({action:'proof_approve',id:x.request_id,proofFingerprint:proofHash,confirm:true});if(!live())return;if(r.state!=='proof_approved')throw Error();proofApproved=true;proofStatus.textContent='Proof of account independently approved.';closeProof();}
    catch{if(live())proofStatus.textContent='Proof approval not confirmed. Reopen and review the document.';}};
   const observer=new MutationObserver(()=>{if(!live()){closeProof();observer.disconnect();}});observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['hidden']});

   let docType=null,docNumber=null,fee=null;
   if(state==='pending_review'&&x.selling_active&&x.commission_bps!=null&&response.providerWritesEnabled){
    const label=el('label','Document type from independently verified registration evidence',controls);
    docType=el('select',null,label);
    for(const [v,t] of [['','Choose document type'],['identityNumber','South African ID'],['passportNumber','Passport'],['businessRegistrationNumber','Company registration']]){
     const option=el('option',t,docType);option.value=v;
    }
    const l=el('label','Verified document number (not retained in the review ledger)',controls);
    docNumber=el('input',null,l);docNumber.type='password';docNumber.maxLength=40;docNumber.autocomplete='off';docNumber.spellcheck=false;
    const fl=el('label',null,controls);fee=el('input',null,fl);fee.type='checkbox';
    fl.append(document.createTextNode(' Authorise the Paystack validation request, which may cost Teyza R3 even if validation fails.'));
   }
   const cl=el('label',null,controls),confirm=el('input',null,cl);confirm.type='checkbox';
   cl.append(document.createTextNode(' I am the independent reviewer and have checked the business owner, verified registration evidence, owner consent and the relevant decision.'));
   const buttons=el('div',null,controls);
   function button(action,label){
    const btn=el('button',label,buttons);btn.type='button';btn.onclick=async()=>{
     if(!confirm.checked){status.textContent='Confirm your independent review first.';return;}
     const d={action,id:x.request_id,confirm:true};
     if(action==='validate'){
      if(!proofApproved){status.textContent='View and approve the proof of account first.';return;}
      if(!fee?.checked||!docType?.value||!docNumber?.value.trim()){status.textContent='Enter the verified document details and confirm the provider cost.';return;}
      Object.assign(d,{documentType:docType.value,documentNumber:docNumber.value.trim(),feeAuthorized:true});
     }
     if(!window.confirm('Record '+label+' for '+(x.business||'this business')+'?'))return;
     for(const b of buttons.querySelectorAll('button'))b.disabled=true;
     status.textContent='Processing the selected review action...';
     try{
      const r=await request(d);if(!live())return;if(typeof r.state!=='string')throw Error();
      status.textContent='Recorded: '+r.state;await teyzaLoadSellerBankReview();
     }catch{if(live()){status.textContent='Review action was not confirmed. Refresh the queue before attempting any further action.';reload.disabled=false;}}
     finally{if(docNumber)docNumber.value='';delete d.documentNumber;}
    };
   }
   if(state==='pending_review'){
    if(docType)button('validate','Validate bank account');
    button('reject','Reject bank submission');
   }else if(state==='validation_passed'&&response.providerWritesEnabled)button('create','Create Paystack subaccount');
   else if(state==='provider_review_required')button('link','Verify and link settlement account');
  }
  status.textContent='Live seller banking records. Full account numbers are not displayed.';
 }catch{if(live())status.textContent='Seller banking review is unavailable. Refresh to retry.';}
}
