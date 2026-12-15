'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {getReport}=require('./finance-provider-sync.cjs');
const secret='sk_live_'+'a'.repeat(32),now=Date.parse('2026-12-07T12:00:00Z');
const row={domain:'live',status:'active',subscription_code:'SUB_fixture',amount:9900,customer:{email:'old@example.invalid'},plan:{currency:'ZAR',interval:'monthly',name:'Teyza',plan_code:'PLN_fixture'},authorization:{authorization_code:'private-fixture'}};
const tx=(ref,amount)=>({domain:'live',status:'success',reference:ref,amount,currency:'ZAR',paid_at:'2026-12-01T12:00:00Z',fees:100,authorization:{authorization_code:'private-fixture'}});
const response=data=>Response.json({status:true,data,meta:{total:data.length,page:1,pageCount:1}});
test('reports actual gross successful receipts, excludes R10, and never calls payment mutations',async()=>{
 const report=await getReport({secret,clock:()=>now,fetchImpl:async(url,init)=>{
  assert.equal(url.origin,'https://api.paystack.co');assert.equal(init.method,'GET');assert.equal(init.redirect,'error');
  return response(url.pathname==='/subscription'?[row]:[tx('a',9900),tx('TZV-fixture',1000),tx('b',2900)]);
 }});
 assert.equal(report.subscriptions.length,1);assert.equal(report.subscriptions[0].planCode,'PLN_fixture');assert.equal(report.receipts.allTimeGrossCents,12800);assert.equal(report.receipts.monthGrossCents,12800);
 assert.equal(report.receipts.r99GrossCents,9900);assert.equal(report.receipts.excludedVerificationCents,1000);assert(!JSON.stringify(report).includes('private-fixture'));
});
test('rejects test-mode data, incomplete pagination and repeated records',async()=>{
 for(const payload of [{status:true,data:[{...row,domain:'test'}],meta:{total:1,page:1,pageCount:1}},
 {status:true,data:[],meta:{total:2,page:1,pageCount:1}},
 {status:true,data:[row,row],meta:{total:2,page:1,pageCount:1}}])
 await assert.rejects(()=>getReport({secret,fetchImpl:async()=>Response.json(payload)}));
});

test('follows Paystack transaction cursors to the end and totals each receipt once',async()=>{
 let calls=0;
 const report=await getReport({secret,clock:()=>now,fetchImpl:async(url,init)=>{
  assert.equal(init.method,'GET');assert.equal(url.origin,'https://api.paystack.co');
  if(url.pathname==='/subscription'){assert.equal(url.searchParams.get('page'),'1');return response([row]);}
  assert.equal(url.searchParams.get('use_cursor'),'true');assert.equal(url.searchParams.get('page'),null);
  assert.equal(url.searchParams.get('status'),'success');assert.equal(url.searchParams.get('to'),new Date(now).toISOString());
  calls++;
  const first=calls===1;
  assert.equal(url.searchParams.get('next'),first?null:'fixture+next/=');
  return Response.json({status:true,data:first?[tx('a',9900)]:[tx('b',2900),tx('TZV-fixture',1000)],meta:{next:first?'fixture+next/=':null,previous:first?null:'fixture-prev',perPage:50}});
 }});
 assert.equal(calls,2);assert.equal(report.receipts.allTimeGrossCents,12800);
 assert.equal(report.receipts.successfulCount,2);assert.equal(report.receipts.excludedVerificationCents,1000);
});
test('rejects cursor loops, duplicates and a non-200 API response without exposing data',async()=>{
 for(const kind of ['loop','duplicate','http']){
  let n=0;
  await assert.rejects(()=>getReport({secret,fetchImpl:async url=>{
   if(url.pathname==='/subscription')return response([row]);
   n++;
   if(kind==='http')return Response.json({message:'private-fixture'}, {status:403});
   return Response.json({status:true,data:[tx(kind==='duplicate'?'same':String(n),9900)],meta:{next:kind==='loop'?'repeat':n===1?'next':null,previous:null,perPage:50}});
  }}),e=>e.stage==='transaction'&&e.reason===({loop:'pagination_cursor',duplicate:'duplicate_record',http:'http_403'})[kind]&&!e.message.includes('private-fixture'));
 }
});
test('handles offset transaction responses when returned and rejects a change of pagination mode',async()=>{
 for(const mixed of [false,true]){
  let calls=0;
  const p=getReport({secret,clock:()=>now,fetchImpl:async url=>{
   if(url.pathname==='/subscription')return response([row]);
   calls++;
   if(calls===1)return Response.json({status:true,data:[tx('a',9900)],meta:{total:2,page:1,pageCount:2}});
   assert.equal(url.searchParams.get('page'),'2');
   assert.equal(url.searchParams.get('use_cursor'),null);
   return Response.json({status:true,data:[tx('b',9900)],meta:mixed?{next:null,previous:'cursor'}:{total:2,page:2,pageCount:2}});
  }});
  if(mixed)await assert.rejects(()=>p,e=>e.reason==='pagination_shape');else assert.equal((await p).receipts.r99GrossCents,19800);
 }
});
