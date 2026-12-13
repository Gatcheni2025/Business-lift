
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
