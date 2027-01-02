'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createLenderMarket,quoteFor,refundFor,ACCEPTANCE_FEE_CENTS}=require('./lender-market');

class FakeDB{
  constructor(seed={}){this.records=new Map(Object.entries(seed));}
  doc(path){const db=this;return{path,get:async()=>db.snapshot(path),
    set:async value=>db.records.set(path,structuredClone(value)),
    update:async value=>{assert(db.records.has(path));db.records.set(path,{...db.records.get(path),...structuredClone(value)});}};}
  snapshot(path){const data=this.records.get(path);return{exists:data!==undefined,id:path.split('/').pop(),data:()=>structuredClone(data)};}
  collection(path){const db=this,filters=[];const query={
    where:(field,op,wanted)=>{filters.push([field,wanted]);return query;},
    limit:()=>query,
    get:async()=>({docs:[...db.records].filter(([key,value])=>key.startsWith(path+'/')&&key.slice(path.length+1).indexOf('/')===-1&&
      filters.every(([field,wanted])=>value[field]===wanted)).map(([key])=>db.snapshot(key))})
  };return query;}
}

const env={TEYZA_ID_CHECK_THRESHOLD_CENTS:'500000'};
const listing={lenderUid:'lender1',title:'Drill',dailyRateCents:10000,depositCents:20000,lateFeeCentsPerDay:1500,
  cancellationPolicy:'flexible',lenderEmail:'lender@example.test',blockedDates:[],itemValueCents:80000,acceptedRequestId:'request-1'};

function market(db){
  const calls=[];
  const api=createLenderMarket({db,env,getSecret:()=> 'sk_test_fixture',clock:()=>Date.parse('2027-01-02T08:00:00Z'),send:async(url,options={})=>{
    calls.push({url:String(url),body:options.body?JSON.parse(options.body):null});
    if(String(url).includes('/bank/resolve'))return{ok:true,json:async()=>({status:true,data:{account_name:'Amina Lender',account_number:'1234567890'}})};
    if(String(url).includes('/subaccount'))return{ok:true,json:async()=>({status:true,data:{subaccount_code:'ACCT_lender1'}})};
    if(String(url).includes('/transaction/initialize'))return{ok:true,json:async()=>({status:true,data:{authorization_url:'https://checkout.paystack.com/rental'}})};
    if(String(url).includes('/transaction/verify/')){
      const reference=decodeURIComponent(String(url).split('/').pop());
      const booking=[...db.records.values()].find(row=>row.paymentReference===reference);
      return{ok:true,json:async()=>({status:true,data:{status:'success',reference,amount:booking?.totalCents||0}})};
    }
    if(String(url).includes('/refund'))return{ok:true,json:async()=>({status:true,data:{status:'processed'}})};
    if(String(url).includes('/bank?'))return{ok:true,json:async()=>({status:true,data:[{name:'Test Bank',code:'001'}]})};
    return{ok:false,json:async()=>({status:false})};
  }});
  return{api,calls};
}
async function rejects(promise,status){await assert.rejects(promise,error=>error.status===status);}

test('quote uses the flat R15 acceptance fee and includes the lender deposit',()=>{
  const quote=quoteFor(listing,'2027-01-10','2027-01-12');
  assert.equal(ACCEPTANCE_FEE_CENTS,1500);
  assert.equal(quote.days,3);
  assert.equal(quote.rentalCents,30000);
  assert.equal(quote.serviceFeeCents,1500);
  assert.equal(quote.transactionFeeCents,3600);
  assert.equal(quote.depositCents,20000);
  assert.equal(quote.totalCents,53600);
  assert.equal(quote.lenderShareCents,28500);
  assert.equal(quote.lateFeeCentsPerDay,1500);
  assert.equal(quoteFor({...listing,lateFeeCentsPerDay:undefined},'2027-01-10','2027-01-12').lateFeeCentsPerDay,10000);
});

test('cancellation refunds follow the listing policy and checkout splits the lender share',async()=>{
  assert.deepEqual(refundFor('flexible','2027-01-10','2027-01-08',30000,3000),
    {rentalRefundCents:30000,feeRefundCents:3000,depositRefundCents:null,refundCents:33000});
  assert.equal(refundFor('strict','2027-01-10','2027-01-08',30000,3000).refundCents,0);
  const db=new FakeDB({'teyzaLenderListings/listing-drill-1':listing,'teyzaSellerPayouts/lender1':{code:'ACCT_lender1',enabled:true}});
  const{api,calls}=market(db);
  await rejects(api.execute({uid:'borrower1',email:'borrower@example.test'},'lender_checkout',
    {listingId:'listing-drill-1',requestId:'other',startDate:'2027-01-10',endDate:'2027-01-12'}),409);
  const checkout=await api.execute({uid:'borrower1',email:'borrower@example.test'},'lender_checkout',
    {listingId:'listing-drill-1',requestId:'request-1',startDate:'2027-01-10',endDate:'2027-01-12'});
  const init=calls.find(call=>call.url.includes('/transaction/initialize'));
  assert.equal(init.body.amount,53600);
  assert.equal(init.body.subaccount,'ACCT_lender1');
  assert.equal(init.body.transaction_charge,25100);
  const verified=await api.execute({uid:'borrower1',email:'borrower@example.test'},'lender_market_verify',{reference:checkout.reference});
  assert.equal(verified.invoice.serviceFeeCents,1500);
  assert.equal(verified.invoice.transactionFeeCents,3600);
  assert.equal(verified.invoice.depositCents,20000);
  await rejects(api.execute({uid:'borrower2',email:'other@example.test'},'lender_checkout',
    {listingId:'listing-drill-1',requestId:'request-1',startDate:'2027-01-11',endDate:'2027-01-11'}),409);
  const cancelled=await api.execute({uid:'borrower1'},'lender_cancel',{bookingId:verified.bookingId});
  assert.equal(cancelled.refundCents,53600);
  assert.equal(calls.some(call=>call.url.includes('/refund')&&call.body.amount===53600),true);
});

test('a booking can be longer than 60 days and a blocked range stays unavailable',async()=>{
  const long=quoteFor(listing,'2027-01-01','2027-04-15');
  assert.equal(long.days,105);
  assert.equal(long.rentalCents,105*10000);
  const db=new FakeDB({'teyzaLenderListings/listing-drill-1':listing});
  const{api}=market(db);
  await api.execute({uid:'lender1'},'lender_calendar_block',{listingId:'listing-drill-1',startDate:'2027-02-01',endDate:'2027-02-03'});
  await rejects(api.execute({uid:'borrower1'},'lender_quote',{listingId:'listing-drill-1',startDate:'2027-02-02',endDate:'2027-02-04'}),409);
  const open=await api.execute({uid:'borrower1'},'lender_quote',{listingId:'listing-drill-1',startDate:'2027-02-04',endDate:'2027-02-06'});
  assert.equal(open.days,3);
});

test('a successful return refunds the held deposit and records the late fee',async()=>{
  const db=new FakeDB({'teyzaLenderBookings/booking1':{
    borrowerUid:'borrower1',lenderUid:'lender1',listingTitle:'Drill',paymentStatus:'test_paid',status:'active',
    paymentReference:'TLR-booking1',depositCents:20000,depositStatus:'held',endDate:'2027-01-01',lateFeeCentsPerDay:1500
  }});
  const{api,calls}=market(db);
  await api.execute({uid:'borrower1'},'lender_return',{bookingId:'booking1',photoNote:'photo-1',conditionNote:'Good'});
  const done=await api.execute({uid:'lender1'},'lender_return',{bookingId:'booking1',photoNote:'photo-2',conditionNote:'Good'});
  assert.equal(done.depositStatus,'refunded');
  assert.equal(done.lateFeeCents,1500);
  assert.equal(calls.some(call=>call.url.includes('/refund')&&call.body.amount===20000),true);
});
