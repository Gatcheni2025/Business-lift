'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createLenderChat}=require('./lender-chat');

class FakeDB{
  constructor(){this.records=new Map();}
  doc(path){const db=this;return{path,id:path.split('/').pop(),
    get:async()=>db.snapshot(path),
    set:async value=>db.records.set(path,structuredClone(value)),
    update:async value=>{assert(db.records.has(path));db.records.set(path,{...db.records.get(path),...structuredClone(value)});},
    collection:name=>db.collection(path+'/'+name)};}
  snapshot(path){const data=this.records.get(path);return{exists:data!==undefined,id:path.split('/').pop(),data:()=>structuredClone(data)};}
  collection(path){const db=this,filters=[];const query={
    doc:value=>db.doc(path+'/'+value),
    where:(field,op,wanted)=>{filters.push([field,op,wanted]);return query;},
    limit:()=>query,
    orderBy:()=>query,
    get:async()=>{
      const docs=[...db.records].filter(([key,value])=>key.startsWith(path+'/')&&key.slice(path.length+1).indexOf('/')===-1&&
        filters.every(([field,op,wanted])=>op==='=='?value[field]===wanted:true))
        .map(([key])=>db.snapshot(key));
      return{docs};
    }};
    return query;}
  async runTransaction(fn){
    const tx={get:ref=>ref.get(),set:(ref,value)=>ref.set(value),update:(ref,value)=>ref.update(value)};
    return fn(tx);
  }
}

const borrower={uid:'borrower1'},lender={uid:'lender1'},stranger={uid:'other1'};
function api(paystackStatus='success'){
  const db=new FakeDB();
  let extensionAmount=6720;
  const chat=createLenderChat({db,getSecret:()=> 'sk_test_fixture',send:async(url,options={})=>{
    if(String(url).includes('/transaction/initialize')){
      const body=JSON.parse(options.body);
      extensionAmount=body.amount;
      return{ok:true,json:async()=>({status:true,data:{authorization_url:'https://checkout.paystack.com/extension',reference:body.reference}})};
    }
    const reference=decodeURIComponent(String(url).split('/').pop());
    const amount=reference.startsWith('TLX-')?extensionAmount:9000;
    return{ok:true,json:async()=>({status:true,data:{status:paystackStatus,reference,amount}})};
  }});
  db.records.set('teyzaSellerPayouts/lender1',{code:'ACCT_lender1',enabled:true});
  return{db,chat};
}
async function rejects(promise,status){
  await assert.rejects(promise,error=>error.status===status||error.statusCode===status);
}

test('lender chat stays closed until Paystack verifies the booking, then stays tied to it',async()=>{
  const{chat}=api();
  await chat.execute(lender,'lender_listing_save',{listingId:'listing-drill-1',title:'Cordless drill'});
  const locked=await chat.execute(borrower,'lender_chat_access',{listingId:'listing-drill-1'});
  assert.equal(locked.unlocked,false);
  assert.match(locked.hint,/booking & payment/);
  await rejects(chat.execute(borrower,'lender_chat_open',{bookingId:'missing1'}),403);
  const paid=await chat.execute(borrower,'lender_booking_verify',{listingId:'listing-drill-1',reference:'BOOKREF1'});
  assert.equal(paid.paymentStatus,'test_paid');
  const open=await chat.execute(borrower,'lender_chat_access',{listingId:'listing-drill-1'});
  assert.equal(open.unlocked,true);
  const thread=await chat.execute(borrower,'lender_chat_open',{bookingId:open.bookingId});
  assert.equal(thread.bookingId,open.bookingId);
  await chat.execute(borrower,'lender_chat_send',{threadId:thread.threadId,messageId:'msg-hello-1',message:'Is Saturday collection OK?'});
  const read=await chat.execute(lender,'lender_chat_read',{threadId:thread.threadId});
  assert.equal(read.messages[0].text,'Is Saturday collection OK?');
  await rejects(chat.execute(stranger,'lender_chat_read',{threadId:thread.threadId}),403);
  await rejects(chat.execute(stranger,'lender_chat_send',{threadId:thread.threadId,messageId:'msg-nope-1',message:'Hello'}),403);
});

test('an unpaid Paystack result cannot open lender chat',async()=>{
  const{chat}=api('failed');
  await chat.execute(lender,'lender_listing_save',{listingId:'listing-drill-1',title:'Cordless drill'});
  await rejects(chat.execute(borrower,'lender_booking_verify',{listingId:'listing-drill-1',reference:'BOOKREF1'}),409);
  const locked=await chat.execute(borrower,'lender_chat_access',{listingId:'listing-drill-1'});
  assert.equal(locked.unlocked,false);
});

test('a borrower can rate a lender only after the paid booking is completed',async()=>{
  const{chat}=api();
  await chat.execute(lender,'lender_listing_save',{listingId:'listing-drill-1',title:'Cordless drill'});
  const paid=await chat.execute(borrower,'lender_booking_verify',{listingId:'listing-drill-1',reference:'BOOKREF1'});
  await rejects(chat.execute(borrower,'lender_rate',{bookingId:paid.bookingId,stars:5}),409);
  await chat.execute(lender,'lender_booking_complete',{bookingId:paid.bookingId});
  const thread=await chat.execute(borrower,'lender_chat_open',{bookingId:paid.bookingId});
  await chat.execute(borrower,'lender_chat_send',{threadId:thread.threadId,messageId:'msg-return-1',message:'Thanks, item returned.'});
  const rated=await chat.execute(borrower,'lender_rate',{bookingId:paid.bookingId,stars:5,review:'Clear handover'});
  assert.equal(rated.ratingCount,1);
  assert.equal(rated.rating,5);
});

test('extension updates the end date only after lender approval and verified payment',async()=>{
  const{db,chat}=api();
  await chat.execute({...lender,email:'lender@example.test'},'lender_listing_save',{listingId:'listing-drill-1',title:'Cordless drill',dailyRateCents:3000});
  const paid=await chat.execute({...borrower,email:'borrower@example.test'},'lender_booking_verify',{listingId:'listing-drill-1',reference:'BOOKREF1',startDate:'2027-01-02',endDate:'2027-01-04'});
  const quote=await chat.execute(borrower,'lender_extension_quote',{bookingId:paid.bookingId,newEndDate:'2027-01-06'});
  assert.equal(quote.extraDays,2);
  assert.equal(quote.extraRentalCents,6000);
  assert.equal(quote.transactionFeeCents,720);
  assert.equal(quote.acceptanceFeeCents,0);
  assert.equal(quote.extraCents,6720);
  assert.equal(quote.deliveryFeeCents,0);
  const listing=db.records.get('teyzaLenderListings/listing-drill-1');
  assert.equal(listing.lateFeeCentsPerDay,3000);
  const requested=await chat.execute(borrower,'lender_extension_request',{bookingId:paid.bookingId,newEndDate:'2027-01-06'});
  assert.equal(requested.extension.status,'pending');
  assert.equal([...db.records.keys()].some(key=>key.startsWith('teyzaLenderOutboundEmail/')),true);
  assert.equal([...db.records.keys()].some(key=>key.startsWith('teyzaSellerNotifications/lender1/')),true);
  await rejects(chat.execute(borrower,'lender_extension_checkout',{bookingId:paid.bookingId,extensionId:requested.extension.id}),409);
  await chat.execute(lender,'lender_extension_decide',{bookingId:paid.bookingId,extensionId:requested.extension.id,decision:'approve'});
  const checkout=await chat.execute({...borrower,email:'borrower@example.test'},'lender_extension_checkout',{bookingId:paid.bookingId,extensionId:requested.extension.id});
  assert.match(checkout.checkoutUrl,/checkout\.paystack\.com/);
  const before=await chat.execute(borrower,'lender_booking_list',{});
  assert.equal(before.bookings[0].endDate,'2027-01-04');
  const verified=await chat.execute(borrower,'lender_extension_verify',{bookingId:paid.bookingId,extensionId:requested.extension.id});
  assert.equal(verified.endDate,'2027-01-06');
  assert.equal(verified.invoice.kind,'extension');
  const after=await chat.execute(lender,'lender_booking_list',{asLender:true});
  assert.equal(after.bookings[0].endDate,'2027-01-06');
  assert.equal(after.bookings[0].extensions[0].status,'paid');
});

test('an extension is refused when the lender marked an extra day unavailable',async()=>{
  const{chat}=api();
  await chat.execute(lender,'lender_listing_save',{listingId:'listing-drill-1',title:'Cordless drill',dailyRateCents:3000});
  const paid=await chat.execute(borrower,'lender_booking_verify',{listingId:'listing-drill-1',reference:'BOOKREF1',startDate:'2027-01-02',endDate:'2027-01-04'});
  await chat.execute(lender,'lender_calendar_block',{listingId:'listing-drill-1',date:'2027-01-05'});
  await rejects(chat.execute(borrower,'lender_extension_quote',{bookingId:paid.bookingId,newEndDate:'2027-01-06'}),409);
});

test('an extension is refused when the new dates overlap another paid booking',async()=>{
  const{chat}=api();
  await chat.execute(lender,'lender_listing_save',{listingId:'listing-drill-1',title:'Cordless drill',dailyRateCents:3000});
  const first=await chat.execute(borrower,'lender_booking_verify',{listingId:'listing-drill-1',reference:'BOOKREF1',startDate:'2027-01-02',endDate:'2027-01-04'});
  await chat.execute({uid:'borrower2'},'lender_booking_verify',{listingId:'listing-drill-1',reference:'BOOKREF2',startDate:'2027-01-06',endDate:'2027-01-08'});
  await rejects(chat.execute(borrower,'lender_extension_quote',{bookingId:first.bookingId,newEndDate:'2027-01-07'}),409);
});
