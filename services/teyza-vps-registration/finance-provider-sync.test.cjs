'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {getReport}=require('./finance-provider-sync.cjs');
const secret='sk_live_'+'a'.repeat(32),now=Date.parse('2026-12-07T12:00:00Z');
const row={domain:'live',status:'active',subscription_code:'SUB_fixture',amount:9900,customer:{email:'old@example.invalid'},plan:{currency:'ZAR',interval:'monthly',name:'Teyza'},authorization:{authorization_code:'private-fixture'}};
const tx=(ref,amount)=>({domain:'live',status:'success',reference:ref,amount,currency:'ZAR',paid_at:'2026-12-01T12:00:00Z',fees:100,authorization:{authorization_code:'private-fixture'}});
const response=data=>Response.json({status:true,data,meta:{total:data.length,page:1,pageCount:1}});
test('reports actual gross successful receipts, excludes R10, and never calls payment mutations',async()=>{
 const report=await getReport({secret,clock:()=>now,fetchImpl:async(url,init)=>{
  assert.equal(url.origin,'https://api.paystack.co');assert.equal(init.method,'GET');assert.equal(init.redirect,'error');
  return response(url.pathname==='/subscription'?[row]:[tx('a',9900),tx('TZV-fixture',1000),tx('b',2900)]);
 }});
 assert.equal(report.subscriptions.length,1);assert.equal(report.receipts.allTimeGrossCents,12800);assert.equal(report.receipts.monthGrossCents,12800);
 assert.equal(report.receipts.r99GrossCents,9900);assert.equal(report.receipts.excludedVerificationCents,1000);assert(!JSON.stringify(report).includes('private-fixture'));
});
test('rejects test-mode data, incomplete pagination and repeated records',async()=>{
 for(const payload of [{status:true,data:[{...row,domain:'test'}],meta:{total:1,page:1,pageCount:1}},
 {status:true,data:[],meta:{total:2,page:1,pageCount:1}},
 {status:true,data:[row,row],meta:{total:2,page:1,pageCount:1}}])
 await assert.rejects(()=>getReport({secret,fetchImpl:async()=>Response.json(payload)}));
});
