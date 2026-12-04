// Shared, side-effect-free rules for the business account website.
// The authenticated mobile API remains authoritative for every entitlement.
export const categories=Object.freeze({"spaza":["spaza_shop","tuck_shop","mini_market","general_dealer","small_grocery","fruit_vegetables","butchery","bakery","takeaway","restaurant","cafe","clothing_shop","hardware_store","cellphone_shop","furniture_store","electronics_shop","beauty_products_shop","household_goods_shop","sporting_goods_shop","stationery_shop","agricultural_products_shop","automotive_parts_shop","building_supplies_shop","food_products_shop","other_product_seller"],"retail":["manufacturing_food","manufacturing_clothing","manufacturing_furniture","manufacturing_building_materials","manufacturing_metal","manufacturing_packaging","manufacturing_household","manufacturing_other","salon","barber","beauty_nails","tailoring","laundry","upholstery","car_wash","mechanic","tyre_repair","phone_repair","printing","cleaning","plumber","electrician","building","photography","catering","professional_services","financial_services","tech_services","logistics","education_training","health_wellness","agriculture","events","accommodation","other_services"],"wholesale":["wholesale_supplier"]});
export const accountNames=Object.freeze({spaza:'Spaza shop / product seller',retail:'Local business / service provider',wholesale:'Wholesaler'});
export const stepNames=Object.freeze({photo:'Business photograph',selfie:'Owner selfie',phone:'Mobile OTP',identity:'Identity or company document',location:'Business address'});
export const money=cents=>Number.isSafeInteger(cents)&&cents>=0?'R'+(cents/100).toFixed(2):'Not available';
export const dateLabel=t=>Number.isFinite(t)&&t>0?new Intl.DateTimeFormat('en-ZA',{day:'numeric',month:'short',year:'numeric',timeZone:'Africa/Johannesburg'}).format(new Date(t)):'Not available';
export const human=v=>typeof v==='string'&&v? v.replaceAll('_',' ').replace(/^./,c=>c.toUpperCase()):'Not available';
export function normalizePhone(v){
 let p=String(v||'').replace(/[\s()-]/g,'');if(/^0\d{9}$/.test(p))p='+27'+p.slice(1);
 if(!/^\+[1-9]\d{8,14}$/.test(p))throw Error('Enter a valid mobile number, including its country code.');
 return p;
}
export function claimReference(v){
 const text=String(v||'').trim();if(!text)return '';
 if(/^[A-Za-z0-9_-]{22}$/.test(text))return text;
 try{const u=new URL(text);if(u.origin==='https://teyza.co.za'&&u.pathname==='/claim.html'&&!u.search&&/^[A-Za-z0-9_-]{22}$/.test(u.hash.slice(1)))return u.hash.slice(1);}catch{}
 throw Error('Enter your original 22-character invitation reference or Teyza claim link.');
}
export function accountDirectory(result,uid){
 if(result?.schema!==1||result.uid!==uid||!Object.hasOwn(result,'sellerAccount')||result.staffRole)throw Error('Use your personal business owner account, not a staff session.');
 if(result.sellerAccount===null&&result.canApplySeller===true)return {account:null,canRegister:true};
 const a=result.sellerAccount;
 if(!a||a.uid!==uid||!Object.hasOwn(categories,a.category)||result.sellerUsable!==true)throw Error('Your existing business record needs Teyza support. A second business will not be created.');
 return {account:a,canRegister:false};
}
export function registrationPayload(v,selected,claim){
 if(!categories[v.category]?.includes(v.businessType))throw Error('Choose a valid business type.');
 if(!['individual','company'].includes(v.legalType))throw Error('Choose your legal account type.');
 const shopName=String(v.shopName||'').trim(),companyName=String(v.companyName||'').trim(),registrationNumber=String(v.registrationNumber||'').trim(),unit=String(v.unit||'').trim();
 if(shopName.length<2||shopName.length>120)throw Error('Enter your exact business name.');
 if(v.legalType==='company'&&(!companyName||companyName.length>160||!registrationNumber||registrationNumber.length>50))throw Error('Enter your company name and registration number.');
 if(!selected?.ownerAddressReceipt||!selected.address||selected.countryCode!=='ZA'||selected.source!=='owner_submitted_gps'||selected.locationVerified!==false||selected.reviewRequired!==true)throw Error('Capture your full business address and GPS location for review.');
 if(unit.length>80||unit.length+selected.address.length+(unit?2:0)>250)throw Error('The full business address is too long.');
 if(v.consent!==true||v.locationConsent!==true)throw Error('Confirm that this is your business and agree to publication of its address.');
 if(v.listedOnDirectory!=='yes'&&v.listedOnDirectory!=='no')throw Error('Confirm whether your business is already on the Teyza directory.');
 if(v.listedOnDirectory==='yes'&&(!claim?.claimSelection||claim.provider!=='overture_maps'||v.authorized!==true||v.canProvideEvidence!==true||v.canVerifyContact!==true))throw Error('Select the Google business and confirm all three ownership checks.');
 return {category:v.category,businessType:v.businessType,legalType:v.legalType,shopName,phone:normalizePhone(v.phone),companyName:v.legalType==='company'?companyName:'',registrationNumber:v.legalType==='company'?registrationNumber:'',unit,ownerAddressReceipt:selected.ownerAddressReceipt,consent:true,locationConsent:true,whatsappConsent:v.whatsappConsent===true,...(v.listedOnDirectory==='yes'?{directoryClaimSelection:claim.claimSelection,directoryClaimAnswers:{authorized:true,canProvideEvidence:true,canVerifyContact:true}}:{})};
}
export function registrationView(account,onboarding){
 if(!account||!onboarding?.registrationProgress||!Array.isArray(onboarding.registrationProgress.steps))return null;
 const p=onboarding.registrationProgress,ids=Object.keys(stepNames);
 if(p.steps.length!==ids.length||new Set(p.steps.map(x=>x.id)).size!==ids.length||!ids.every(id=>p.steps.some(x=>x.id===id&&typeof x.complete==='boolean')))return null;
 const complete=p.steps.filter(x=>x.complete).length;
 const approved=account.approvalStatus==='approved',submitted=p.submitted===true;
 return {complete,total:ids.length,steps:ids.map(id=>({id,label:stepNames[id],complete:p.steps.find(s=>s.id===id).complete})),status:approved?'approved':String(p.status||'in_progress'),editable:!approved&&!submitted,canSubmit:!approved&&!submitted&&complete===ids.length&&p.readyToSubmit===true&&p.status==='in_progress'};
}
export function planView(uid,account,billing,listing){
 const b=billing?.sellerUid===uid?billing:null,l=listing?.sellerUid===uid&&listing.termsVersion==='enhanced-listing-card-verification-v1-20261203'&&listing.verificationCents===1000&&listing.monthlyCents===9900&&listing.currency==='ZAR'?listing:null;
 const paid=b?.paymentVerified===true,credit=l?.credit||null,listingActive=l?.activePaidListing?.active===true;
 return {selling:b?{label:paid?'Paid selling membership':b.accessActive===true?'Temporary selling access':'Basic listing',status:b.status,renewal:b.renewalStatus,paidThrough:paid?b.paidThrough:null,nextBillingAt:b.nextBillingAt||null,nextBillAmountCents:b.nextBillAmountCents,amountDueCents:b.amountDueCents,initialCents:b.paymentRequiredCents,upgrade:account?.approvalStatus==='approved'&&!paid&&b.paymentRequiredCents!==null&&Number.isSafeInteger(b.paymentRequiredCents)&&!['active','scheduled'].includes(b.renewalStatus),manage:paid||['active','scheduled','payment_failed','action_required','cancelled'].includes(b.renewalStatus)}:null,
 listing:l?{label:credit?.active===true?'Complimentary enhanced listing':credit?'Voucher '+human(credit.status):listingActive?'Paid enhanced listing':'Basic listing',credit,paid:listingActive,endsAt:listingActive?l.activePaidListing.endsAt:credit?.endsAt||null,status:l.billing?.status||null,refundStatus:l.billing?.refundStatus||null,reviewRequired:l.billing?.reviewRequired===true,automaticRenewal:l.billing?.automaticRenewal===true,upgrade:!credit&&(l.checkoutAvailable===true||l.canResumeCheckout===true),resume:l.canResumeCheckout===true,cancel:l.canCancel===true}:null};
}
export function invoiceRecords(uid,statement,billing){
 const invoices=statement?.seller?.sellerUid===uid&&Array.isArray(statement.entries)?statement.entries.filter(e=>e.ownerUid===uid&&e.kind==='subscription_invoice'&&typeof e.id==='string'&&Number.isSafeInteger(e.debitCents)&&e.debitCents>=0).map(e=>({type:'invoice',reference:e.id,date:e.createdAt,period:e.period||'',description:typeof e.description==='string'?e.description:'Subscription invoice',amountCents:e.debitCents,paidCents:Number.isSafeInteger(e.paidCents)&&e.paidCents>=0?e.paidCents:null})):null;
 const receipts=billing?.sellerUid===uid&&Array.isArray(billing.transactions)?billing.transactions.filter(t=>t.paymentVerified===true&&t.environment==='live'&&t.currency==='ZAR'&&t.status==='paid'&&typeof t.reference==='string'&&t.reference&&Number.isSafeInteger(t.amountCents)&&t.amountCents>0).map(t=>({type:'receipt',reference:t.reference,date:t.date,description:t.kind==='renewal'?'Selling membership renewal':'Selling membership payment',amountCents:t.amountCents})):null;
 return {invoices,receipts,truncated:billing?.historyTruncated===true||billing?.hasMoreTransactions===true};
}
export function managementUrl(v){
 try{const u=new URL(v);if(u.protocol==='https:'&&u.hostname==='paystack.com'&&!u.username&&!u.password&&!u.port)return u.href;}catch{}
 throw Error('Paystack returned an invalid management link.');
}
