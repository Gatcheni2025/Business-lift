'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..'),publicDir=path.join(root,'web/app-first/public');
const core=()=>import('../../web/app-first/public/js/business-account-core.mjs');
const uid='synthetic-owner',account={uid,category:'spaza',shopName:'Example Market',approvalStatus:'pending'};
const form={category:'spaza',businessType:'spaza_shop',legalType:'individual',shopName:'Example Market',phone:'071 234 5678',unit:'2',listedOnDirectory:'no',consent:true,locationConsent:true,whatsappConsent:false};
const address={countryCode:'ZA',source:'owner_submitted_gps',locationVerified:false,reviewRequired:true,address:'1 Test Road, Example, South Africa',ownerAddressReceipt:'signed-receipt'};
test('Business account uses the existing exact category taxonomy and never treats account lookup failure or a staff role as a new owner',async()=>{
 const c=await core(),types=require('../../services/teyza-mobile-v39/business-types');
 assert.deepEqual(c.categories,types.categories);
 assert.deepEqual(c.accountDirectory({schema:1,uid,sellerAccount:null,canApplySeller:true},uid),{account:null,canRegister:true});
 for(const result of [{schema:1,uid,canApplySeller:true},{schema:1,uid,sellerAccount:null,canApplySeller:false},{schema:1,uid,staffRole:'nbc',sellerAccount:null,canApplySeller:true},{schema:1,uid:'other',sellerAccount:null,canApplySeller:true},{schema:1,uid,sellerAccount:{...account,category:'unknown'},sellerUsable:false}])assert.throws(()=>c.accountDirectory(result,uid));
 assert.equal(c.accountDirectory({schema:1,uid,sellerAccount:account,sellerUsable:true},uid).account,account);
});
test('Registration requires signed address, exact business type and separate ownership and marketing permission; no billing field',async()=>{
 const c=await core(),data=c.registrationPayload(form,address);
 assert.equal(data.phone,'+27712345678');assert.equal(data.ownerAddressReceipt,address.ownerAddressReceipt);assert.equal(data.whatsappConsent,false);
 assert(!Object.keys(data).some(k=>/paid|payment|billing|plan|uid|approval|voucher/i.test(k)));
 for(const patch of [{category:'retail'},{consent:false},{locationConsent:false},{listedOnDirectory:'yes'},{phone:'bad'},{legalType:'company'}])assert.throws(()=>c.registrationPayload({...form,...patch},address));
 assert.throws(()=>c.registrationPayload(form,null));assert.throws(()=>c.registrationPayload(form,{...address,countryCode:'GB'}));
 const claimed=c.registrationPayload({...form,listedOnDirectory:'yes',authorized:true,canProvideEvidence:true,canVerifyContact:true},address,{claimSelection:'signed-claim',provider:'overture_maps'});
 assert.deepEqual(claimed.directoryClaimAnswers,{authorized:true,canProvideEvidence:true,canVerifyContact:true});
});
test('Only server-confirmed progress enables submission; approved owners cannot accidentally resubmit private evidence',async()=>{
 const c=await core(),steps=Object.keys(c.stepNames).map(id=>({id,complete:true}));
 const progress={registrationProgress:{steps,readyToSubmit:true,status:'in_progress',submitted:false}};
 assert.equal(c.registrationView(account,progress).canSubmit,true);
 assert.equal(c.registrationView({...account,approvalStatus:'approved'},progress).editable,false);
 for(const patch of [{readyToSubmit:false},{submitted:true},{status:'needs_correction'},{steps:steps.map((s,i)=>({...s,complete:i!==0}))}])assert.equal(c.registrationView(account,{registrationProgress:{...progress.registrationProgress,...patch}}).canSubmit,false);
 assert.equal(c.registrationView(account,{registrationProgress:{steps:[steps[0],steps[0]]}}),null);
});
test('Independent paid plans and voucher are gated by the verified owner status; upcoming billing is not an invoice',async()=>{
 const c=await core(),a={...account,approvalStatus:'approved'};
 const billing={sellerUid:uid,paymentVerified:false,paymentRequiredCents:4290,status:'not_subscribed',renewalStatus:'not_started',transactions:[]};
 const listing={sellerUid:uid,termsVersion:'enhanced-listing-card-verification-v1-20261203',verificationCents:1000,monthlyCents:9900,currency:'ZAR',checkoutAvailable:false,canCancel:false};
 assert.equal(c.planView(uid,a,billing,listing).selling.upgrade,true);
 assert.equal(c.planView(uid,a,billing,listing).listing.upgrade,false);
 assert.equal(c.planView(uid,a,{...billing,sellerUid:'other'},listing).selling,null);
 assert.equal(c.planView(uid,a,billing,{...listing,verificationCents:0,checkoutAvailable:true}).listing,null);
 assert.equal(c.planView(uid,a,billing,{...listing,checkoutAvailable:true,credit:{status:'active',active:true}}).listing.upgrade,false);
 assert.equal(c.planView(uid,a,billing,{...listing,checkoutAvailable:true}).listing.upgrade,true);
 assert.equal(c.planView(uid,a,{...billing,paymentVerified:true,renewalStatus:'active',paidThrough:Date.now()+86400000},listing).selling.upgrade,false);
 const rows=c.invoiceRecords(uid,{seller:{sellerUid:uid},entries:[{id:'invoice-real',ownerUid:uid,kind:'subscription_invoice',debitCents:9900,paidCents:0},{id:'other',ownerUid:'other',kind:'subscription_invoice',debitCents:9900}]},{...billing,transactions:[{reference:'live',status:'paid',paymentVerified:true,environment:'live',currency:'ZAR',amountCents:9900},{reference:'test',status:'paid',paymentVerified:true,environment:'test',currency:'ZAR',amountCents:9900},{reference:'pending',status:'pending',paymentVerified:false,environment:'live',currency:'ZAR',amountCents:9900}]});
 assert.deepEqual(rows.invoices.map(r=>r.reference),['invoice-real']);assert.deepEqual(rows.receipts.map(r=>r.reference),['live']);
 assert.equal(c.invoiceRecords(uid,{seller:{sellerUid:'other'},entries:[]},null).invoices,null);
});
test('Voucher fragments and management links are exact; portal has no checkout creation, shopper commerce or document persistence',async()=>{
 const c=await core(),code='Abcdefghijklmnopqrstuv';
 assert.equal(c.claimReference('https://teyza.co.za/claim.html#'+code),code);
 for(const value of ['https://evil.test/claim.html#'+code,'https://teyza.co.za/claim.html?x=1#'+code,'bad'])assert.throws(()=>c.claimReference(value));
 assert.equal(c.managementUrl('https://paystack.com/manage/test'),'https://paystack.com/manage/test');
 for(const value of ['https://paystack.com.evil.test/','http://paystack.com/','https://a@paystack.com/'])assert.throws(()=>c.managementUrl(value));
 const html=fs.readFileSync(path.join(publicDir,'business-register.html'),'utf8'),js=fs.readFileSync(path.join(publicDir,'js/business-account.mjs'),'utf8');
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);assert.equal(new Set(ids).size,ids.length);
 for(const name of [...js.matchAll(/\$\('([^']+)'\)/g)].map(x=>x[1]))assert(ids.includes(name),'Missing DOM id: '+name);
 assert(html.includes('noindex,nofollow')&&html.includes('no-referrer'));
 for(const marker of ['billing_checkout','enhanced_listing_checkout','order_request','chat_send','catalogue_add','localStorage','indexedDB','signInWithCredential('])assert(!js.includes(marker),marker);
 assert(js.includes('linkWithCredential(user,credential)')&&js.includes('updatePhoneNumber(user,credential)'));
 assert(js.includes('getUserMedia')&&js.includes('getIdToken(true)')&&js.includes('accountDirectory(await api'));
 assert(js.includes('enhanced_listing_cancel')&&js.includes('seller_billing_statement'));
 assert(!html.includes('checkout.paystack.com'));
});

test('Account centre no longer requests legacy Places address and claim actions',()=>{const js=fs.readFileSync(path.join(publicDir,'js/business-account.mjs'),'utf8');for(const action of ['seller_address_suggest','seller_address_select','seller_address_match','seller_claim_suggest','seller_claim_select'])assert(!js.includes(action),action);assert(js.includes('navigator.geolocation.getCurrentPosition'));assert(js.includes('seller_owner_address_preview'));assert(js.includes('seller_directory_claim_by_id'));});
