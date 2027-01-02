'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createService}=require('./service');
const {createOrderPaystack}=require('./order-paystack');
const C=require('./selfie-crypto');
const P=require('./publication');
const {DAY}=require('./shop-address');

class FakeDB{
 constructor(seed={}){this.records=new Map(Object.entries(structuredClone(seed)));this.serial=0;}
 doc(path){const db=this;return {path,id:path.split('/').pop(),get:async()=>db.snapshot(path),
  set:async(value,options)=>db.records.set(path,options?.merge?{...db.records.get(path),...structuredClone(value)}:structuredClone(value)),
  update:async value=>{assert(db.records.has(path));db.records.set(path,{...db.records.get(path),...structuredClone(value)});},
  create:async value=>{assert(!db.records.has(path));db.records.set(path,structuredClone(value));},
  delete:async()=>db.records.delete(path)};}
 snapshot(path){const data=this.records.get(path);return {exists:data!==undefined,id:path.split('/').pop(),data:()=>structuredClone(data),ref:this.doc(path)};}
 collection(path){const db=this,filters=[];let sort=null,max=Infinity;const query={
  doc:(value)=>db.doc(path+'/'+(value||'generated'+(++db.serial))),
  where:(...filter)=>{filters.push(filter);return query;},orderBy:(...args)=>{sort=args;return query;},
  limit:value=>{max=value;return query;},get:async()=>{
   let rows=[...db.records].filter(([key,value])=>key.startsWith(path+'/')&&key.slice(path.length+1).indexOf('/')===-1&&
    filters.every(([field,op,wanted])=>op==='=='?value[field]===wanted:true));
   if(sort)rows.sort((a,b)=>(sort[1]==='desc'?-1:1)*(((a[1][sort[0]]||0)-(b[1][sort[0]]||0))));
   const docs=rows.slice(0,max).map(([key])=>db.snapshot(key));return {docs,size:docs.length};
  }};return query;}
 async runTransaction(fn){const writes=[],tx={get:ref=>ref.get(),
  set:(ref,value,options)=>writes.push(()=>ref.set(value,options)),
  update:(ref,value)=>writes.push(()=>ref.update(value)),
  create:(ref,value)=>writes.push(()=>ref.create(value))};
  const result=await fn(tx);for(const write of writes)await write();return result;}
}

test('Borrower books, pays in Paystack test mode, seller is notified and sees the booking',async()=>{
 const now=1000000,secret=Buffer.alloc(32,7).toString('base64'),sub='ACCT_seller12345';
 const db=new FakeDB({
  'teyzaSellerAccounts/seller1':{uid:'seller1',category:'spaza',shopName:'Corner Shop',approvalStatus:'approved',
   listingStatus:'active',listingPlan:'basic',ownerEmail:'seller@example.test'},
  'teyzaPublicShops/seller1':{sellerUid:'seller1',status:'active',name:'Corner Shop',pickupEnabled:true,deliveryEnabled:true,
   deliveryFeeCents:1500,catalogueEnabled:true,latitude:-29.7402,longitude:30.992,
   products:[{id:'bread1',name:'Bread',priceCents:1800,stock:5}]},
  'teyzaShopSettings/seller1':{deliveryEnabled:true,pickupEnabled:true,deliveryFeeCents:1500,deliveryRadiusKm:5,
   onlineOrdersEnabled:true,onlinePaymentsEnabled:true,cardPayments:false},
  'teyzaBilling/seller1':{ownerUid:'seller1',status:'paid',paymentProvider:'paystack',paymentEnvironment:'live',
   monthlyCents:9900,paidUntil:now+31*DAY,latestPeriod:P.period(now),
   adminComplimentaryStatus:'active',adminComplimentaryUntil:now+31*DAY,adminComplimentaryBy:'admin1',
   adminComplimentaryReason:'Verified QA shop, seven day complimentary test access'},
  'teyzaSellerPayouts/seller1':{ownerUid:'seller1',code:sub,enabled:true,mode:'test',verifiedWithPaystack:true},
  'teyzaShopperProfiles/buyer1':{ownerUid:'buyer1',displayName:'Amina Shopper',phone:'0712345678',
   address:'12 Main Road, Durban',latitude:-29.7402,longitude:30.992,contactEmail:'amina@example.test',email:'buyer@example.test'}
 });
 const service=createService({db,bucket:{name:'test',file:()=>({save:async()=>{},download:async()=>[Buffer.alloc(0)]})},
  clock:()=>now,sanitizeImage:async bytes=>bytes,encryptSelfie:bytes=>C.encrypt(bytes,secret),decryptSelfie:bytes=>C.decrypt(bytes,secret),
  getPaystackSecret:()=> 'sk_test_teyza',getPlacesKey:()=>'',getAddressSigningKey:()=>secret});
 const buyer={uid:'buyer1',email_verified:true,email:'buyer@example.test',name:'Amina Shopper'};
 const owner={uid:'seller1',email_verified:true,email:'seller@example.test'};
 const request={shopId:'seller1',mode:'delivery',paymentMethod:'card_online',neededOn:'2027-01-03',
  items:[{id:'bread1',quantity:2}]};
 const quote=(await service.execute(buyer,'order_quote',request)).quote;
 assert.equal(quote.deliveryFeeCents,1500);assert.equal(quote.totalCents,5100);assert(quote.distanceKm<1);
 const placed=await service.execute(buyer,'order_request',{...request,requestId:'booking1',phone:'0712345678',
  address:'12 Main Road, Durban',expectedQuoteId:quote.quoteId});
 let order=db.records.get('teyzaMobileOrders/'+placed.id);
 assert.equal(order.paymentStatus,'unpaid');assert.equal(order.bookingStatus,'unpaid');
 assert.equal(order.neededOn,'2027-01-03');assert.equal(order.shopperName,'Amina Shopper');

 let lastInit;
 const paystack=createOrderPaystack({db,clock:()=>now,getSecret:()=> 'sk_test_teyza',rate:async()=>{},
  send:async(url,options)=>{
   if(url.includes('/subaccount/'))return {ok:true,json:async()=>({status:true,data:{subaccount_code:sub,active:true,currency:'ZAR',domain:'test',is_verified:true}})};
   if(url.includes('/transaction/initialize')){
    lastInit=JSON.parse(options.body);
    return {ok:true,json:async()=>({status:true,data:{authorization_url:'https://checkout.paystack.com/teyza-test',reference:lastInit.reference}})};
   }
   if(url.includes('/transaction/verify/')){
    const ref=decodeURIComponent(url.split('/').at(-1)),row=db.records.get('teyzaOrderPayments/'+ref);
    return {ok:true,json:async()=>({status:true,data:{id:44,reference:ref,status:'success',currency:'ZAR',domain:'test',
     amount:row.amountCents,customer:{email:row.customerEmail},subaccount:{subaccount_code:sub}}})};
   }
   throw Error('Unexpected Paystack path');
  }});
 const checkout=await paystack.execute(buyer,'order_paystack_checkout',{orderId:placed.id});
 assert.equal(checkout.amountCents,5100);assert.equal(checkout.paymentEnvironment,'test');
 assert.equal(lastInit.amount,5100);assert.equal(JSON.parse(lastInit.metadata).merchant,'Teyza');
 order=db.records.get('teyzaMobileOrders/'+placed.id);
 assert.equal(order.paymentStatus,'checkout_pending');assert.notEqual(order.bookingStatus,'paid');
 const verified=await paystack.execute(buyer,'order_paystack_verify',{reference:checkout.reference});
 assert.equal(verified.status,'test_paid');
 order=db.records.get('teyzaMobileOrders/'+placed.id);
 assert.equal(order.paymentStatus,'test_paid');assert.equal(order.bookingStatus,'paid');
 assert.equal(order.paymentReference,checkout.reference);
 const notes=[...db.records.entries()].filter(([path])=>path.startsWith('teyzaSellerNotifications/seller1/items/'));
 assert.equal(notes.length,1);assert.match(notes[0][1].title,/payment received/i);
 const emails=[...db.records.entries()].filter(([path])=>path.startsWith('teyzaBookingOutboundEmail/')).map(([,row])=>row);
 assert.equal(emails.length,2);
 assert.deepEqual(emails.map(row=>row.kind).sort(),['borrower_invoice','seller_invoice']);
 assert(emails.every(row=>row.status==='queued'));
 assert(emails.some(row=>row.recipient==='seller@example.test'));
 assert(emails.some(row=>row.recipient==='amina@example.test'));
 assert.match(order.invoiceNumber,/^TZ-INV-/);
 const invoice=(await service.execute(buyer,'order_invoice',{orderId:placed.id})).invoice;
 assert.equal(invoice.invoiceNumber,order.invoiceNumber);
 assert.equal(invoice.totalCents,5100);assert.equal(invoice.currency,'ZAR');
 assert.equal(invoice.fulfilment,'Delivery');assert.equal(invoice.deliveryFeeCents,1500);
 assert.equal(invoice.paystackReference,checkout.reference);assert.match(invoice.paidStatus,/Paid/);
 assert.equal(invoice.lenderRegistrationNumber,'');
 assert.equal(invoice.text.includes('Lender company registration'),false);
 assert.equal(/VAT/i.test(invoice.text+invoice.html),false);
 assert.equal(invoice.text.includes('Tax invoice'),false);
 assert.equal(Buffer.from(invoice.pdfBase64,'base64').subarray(0,5).toString(),'%PDF-');
 const lenderInvoice=(await service.execute(owner,'order_invoice',{orderId:placed.id})).invoice;
 assert.equal(lenderInvoice.invoiceNumber,invoice.invoiceNumber);
 await assert.rejects(service.execute({uid:'other',email_verified:true,email:'other@example.test'},'order_invoice',{orderId:placed.id}),error=>error.status===403);
 const listed=(await service.execute(owner,'order_list',{asOwner:true})).orders[0];
 assert.equal(listed.shopperName,'Amina Shopper');assert.equal(listed.shopperPhone,'0712345678');
 assert.equal(listed.items[0].name,'Bread');assert.equal(listed.neededOn,'2027-01-03');
 assert.equal(listed.mode,'delivery');assert.equal(listed.address,'12 Main Road, Durban');
 assert.equal(listed.deliveryFeeCents,1500);assert(listed.distanceKm<10);
 assert.equal(listed.totalCents,5100);assert.equal(listed.paymentReference,checkout.reference);
 assert.equal(listed.paymentStatus,'test_paid');
 const borrower=(await service.execute(buyer,'order_list')).orders[0];
 assert.equal(borrower.id,placed.id);assert.equal(borrower.paymentStatus,'test_paid');
 assert.equal(borrower.deliveryFeeCents,1500);assert.equal(borrower.neededOn,'2027-01-03');
 await service.execute(owner,'order_update',{orderId:placed.id,status:'confirmed'});
 await service.execute(owner,'order_update',{orderId:placed.id,status:'preparing'});
 await service.execute(owner,'order_update',{orderId:placed.id,status:'out_for_delivery'});
 await service.execute(owner,'order_update',{orderId:placed.id,status:'completed'});
 assert.equal(db.records.get('teyzaMobileOrders/'+placed.id).status,'completed');
});
test('A Zoho email failure does not undo a verified Teyza payment',async()=>{
 const {createBookingMailWorker}=require('./booking-mail-worker');
 const db=new FakeDB({
  'teyzaSellerAccounts/seller1':{uid:'seller1',ownerEmail:'seller@example.test',shopName:'Corner Shop'},
  'teyzaMobileOrders/order-mail':{ownerUid:'seller1',shopperUid:'buyer1',shopperEmail:'amina@example.test',
   paymentStatus:'test_paid',paymentReference:'TZO-'+'a'.repeat(26),totalCents:5100,subtotalCents:5100,
   shopName:'Corner Shop',shopperName:'Amina',items:[{name:'Bread',quantity:1}],mode:'collection',neededOn:'2027-01-03'}
 });
 db.runTransaction=async fn=>{
  const writes=[],tx={get:ref=>ref.get(),update:(ref,value)=>writes.push(()=>ref.update(value)),set:(ref,value,options)=>writes.push(()=>ref.set(value,options))};
  const result=await fn(tx);for(const write of writes)await write();return result;
 };
 const {createOrderPaymentNotify}=require('./order-payment-notify');
 const notify=createOrderPaymentNotify({db,clock:()=>1});
 const order=db.records.get('teyzaMobileOrders/order-mail');
 const result=await notify.notify('order-mail',order);
 assert.equal(result.notified,true);assert.equal(result.email.seller_invoice,'queued');
 assert.match(result.invoiceNumber,/^TZ-INV-/);
 const worker=createBookingMailWorker({db,clock:()=>2,send:async()=>{throw Object.assign(new Error('zoho down'),{code:'zoho_token_failed'});}});
 const job=[...db.records.entries()].find(([path])=>path.startsWith('teyzaBookingOutboundEmail/'));
 assert.equal((await worker.process(job[0].split('/').pop())).status,'failed');
 assert.equal(db.records.get('teyzaMobileOrders/order-mail').paymentStatus,'test_paid');
 assert.equal(db.records.get(job[0]).status,'failed');
});
test('Invoice shows a business registration number and omits VAT and an unset Teyza number',()=>{
 const {buildInvoice}=require('./booking-invoice');
 const order={ownerUid:'seller1',shopperUid:'buyer1',shopName:'Local Trading',shopperName:'Amina',
  paymentReference:'TZO-'+'b'.repeat(26),paymentStatus:'paid',items:[{name:'Drill',quantity:1}],
  neededOn:'2027-01-04',mode:'collection',subtotalCents:2000,totalCents:2000};
 const company=buildInvoice({orderId:'order-co',order,issuedAt:Date.parse('2027-01-02T00:00:00Z'),
  lender:{shopName:'Local Trading',registrationNumber:'2026/123456/07',ownerEmail:'owner@example.test'},
  companyRegNo:'2026/826905/07'});
 assert.equal(company.lenderRegistrationNumber,'2026/123456/07');
 assert.match(company.text,/Lender company registration: 2026\/123456\/07/);
 assert.match(company.text,/Teyza company registration: 2026\/826905\/07/);
 assert.equal(/VAT/i.test(company.text+company.html),false);
 const individual=buildInvoice({orderId:'order-ind',order,issuedAt:Date.parse('2027-01-02T00:00:00Z'),
  lender:{shopName:'Corner Shop',registrationNumber:''},companyRegNo:''});
 assert.equal(individual.text.includes('Lender company registration'),false);
 assert.equal(individual.text.includes('Teyza company registration'),false);
 assert.equal(individual.html.includes('VAT'),false);
});
test('The existing Zoho sender can deliver a queued booking invoice as-is',async()=>{
 const {zohoSender}=require('./business-communication-providers');
 const calls=[];
 const send=zohoSender({region:'eu',accountId:'12345',clientId:'synthetic',clientSecret:'synthetic',refreshToken:'synthetic'},{fetchImpl:async(url,opt)=>{
  calls.push({url,body:opt.body});
  return {ok:true,json:async()=>calls.length===1?{access_token:'synthetic-token'}:{status:{code:200},data:{messageId:'987'}}};
 }});
 const id=await send({recipient:'amina@example.test',subject:'Teyza invoice TZ-INV-20270102-ABCD1234',body:'TEYZA SA (PTY) LTD\nTotal: R51.00 ZAR'});
 assert.equal(id,'987');
 assert.equal(calls[1].url,'https://mail.zoho.eu/api/accounts/12345/messages');
 assert.equal(JSON.parse(calls[1].body).mailFormat,'plaintext');
 assert.equal(JSON.parse(calls[1].body).fromAddress,'support@teyza.co.za');
});
