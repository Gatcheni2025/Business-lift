'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createGrowthCheckout,PURPOSE}=require('./growth-checkout.cjs');
const owner={firebaseUid:'owner',providerId:'google.com',providerSubject:'subject',email:'owner@example.invalid',emailVerified:true};
const now=Date.parse('2026-12-08T12:00:00Z'),reg='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
function fixture({environment='test',enabled=true,liveAccepted=false,denied=false,initError=false,transactionPatch={}}={}){
 let row=null,providerCalls=[],dbCalls=[],paidWrites=0;
 const db={query:async(sql,args)=>{
  dbCalls.push(sql);
  let response;
  if(sql.includes('growth_claim')){
   if(denied)response={status:403};
   else if(row)response={status:200,result:{...row,created:false}};
   else {const id=args[6];row={paymentId:id,registrationId:reg,service:args[4],environment,reference:'TZG-'+id.replaceAll('-',''),email:owner.email,
    draftRevision:args[5],blocks:1,amountCents:args[4]==='sell'?9900:2900,claimedAt:now,state:'initializing',authorizationUrl:null,created:true};
    response={status:200,result:row};}
  }else if(sql.includes('save_checkout')){row={...row,state:'pending',authorizationUrl:args[2],created:false};response=true;}
  else if(sql.includes('growth_lookup'))response=args[0]===owner.firebaseUid&&args[4]===row?.reference?{status:200,result:{...row,created:false}}:{status:404};
  else if(sql.includes('record_paid')){paidWrites++;row={...row,state:environment==='test'?'test_paid':'paid',authorizationUrl:null,created:false};response={status:200,result:row};}
  else throw Error('Unexpected SQL');
  return {rows:[{response}]};
 }};
 const fetchImpl=async(path,opt)=>{
  providerCalls.push({path,opt});
  if(path.endsWith('/initialize')){
   if(initError)throw Error('network timeout');
   const req=JSON.parse(opt.body);return {ok:true,json:async()=>({status:true,data:{reference:req.reference,authorization_url:'https://checkout.paystack.com/abc'}})};
  }
  return {ok:true,json:async()=>({status:true,data:{reference:row.reference,domain:environment,status:'success',amount:row.amountCents,currency:'ZAR',
   channel:'card',customer:{email:owner.email},id:123,paid_at:new Date(now).toISOString(),
   metadata:{purpose:PURPOSE,paymentId:row.paymentId,registrationId:reg,service:row.service,draftRevision:row.draftRevision,blocks:row.blocks},...transactionPatch}})};
 };
 const svc=createGrowthCheckout({db,secret:'sk_'+environment+'_'+'x'.repeat(32),environment,enabled,liveAccepted,fetchImpl,clock:()=>now});
 return {svc,providerCalls,dbCalls,paidWrites:()=>paidWrites};
}
test('test-mode selling costs R99, advertising R29 and neither promises renewal',async()=>{
 for(const [service,amount] of [['sell',9900],['advertise',2900]]){
  const f=fixture(),p=await f.svc.start(owner,{service,revision:1,confirm:true});
  assert.equal(p.amountCents,amount);assert.equal(p.automaticRenewal,false);assert.equal(p.state,'pending');
  const body=JSON.parse(f.providerCalls[0].opt.body);assert.equal(body.amount,String(amount));assert.equal(body.currency,'ZAR');assert.equal(JSON.parse(body.metadata).service,service);
  assert.equal((await f.svc.verify(owner,p.reference)).state,'test_paid');assert.equal(f.paidWrites(),1);
  assert.equal((await f.svc.verify(owner,p.reference)).state,'test_paid');assert.equal(f.paidWrites(),1);
 }
});
test('no calls when disabled, unverified, unapproved or live selling is not ready',async()=>{
 for(const [options,identity,service,status] of [
  [{enabled:false},owner,'advertise',503],[{}, {...owner,emailVerified:false},'advertise',401],
  [{denied:true},owner,'advertise',403],[{environment:'live',liveAccepted:true},owner,'sell',503],
  [{environment:'live'},owner,'advertise',503]]){
  const f=fixture(options);await assert.rejects(f.svc.start(identity,{service,revision:1,confirm:true}),{status});
  assert.equal(f.providerCalls.length,0);
 }
});
test('retries reuse checkout; uncertain initialization never calls Paystack twice',async()=>{
 const f=fixture(),p=await f.svc.start(owner,{service:'advertise',revision:1,confirm:true});
 assert.equal((await f.svc.start(owner,{service:'advertise',revision:1,confirm:true})).reference,p.reference);
 assert.equal(f.providerCalls.length,1);
 const g=fixture({initError:true});await assert.rejects(g.svc.start(owner,{service:'advertise',revision:1,confirm:true}),/network timeout/);
 assert.equal((await g.svc.start(owner,{service:'advertise',revision:1,confirm:true})).state,'initializing');assert.equal(g.providerCalls.length,1);
});
test('wrong amount, currency, provider environment, identity or metadata cannot activate',async()=>{
 for(const patch of [{amount:9900},{currency:'USD'},{domain:'live'},{customer:{email:'other@example.invalid'}},{metadata:{}},{reference:'wrong'},{channel:'bank'},{paid_at:'2025-01-01'}]){
  const f=fixture({transactionPatch:patch});const p=await f.svc.start(owner,{service:'advertise',revision:1,confirm:true});
  await assert.rejects(f.svc.verify(owner,p.reference),{status:409});assert.equal(f.paidWrites(),0);
 }
});
test('another owner cannot verify a reference',async()=>{
 const f=fixture(),p=await f.svc.start(owner,{service:'advertise',revision:1,confirm:true});
 await assert.rejects(f.svc.verify({...owner,firebaseUid:'other'},p.reference),{status:404});assert.equal(f.providerCalls.length,1);
});
