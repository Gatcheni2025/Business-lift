'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHmac}=require('node:crypto');
const {createSellingCheckout,TERMS,nextDate}=require('./selling-checkout.cjs');
const now=Date.parse('2026-12-08T12:00:00Z'),secret='sk_test_'+'a'.repeat(32),planCode='PLN_selling',listingPlanCode='PLN_listing',reg='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const owner={firebaseUid:'fixture',providerId:'google.com',providerSubject:'subject',email:'owner@example.invalid',emailVerified:true};
const consent={revision:1,confirm:true,recurringConsent:true,termsVersion:TERMS};
function setup({planPatch={},already=false,ambiguous=false,environment='test',liveAccepted=false,enabled=true,wrongTx={},samePlan=false,nativeEnabled=false,nativeDenied=false}={}){
 let row,meta,creating=0,initializing=0,renewals=0,stamp=now;const calls=[];
 const out=(response)=>({rows:[{response}]});
 const snapshot=(created=false)=>({status:200,result:{...row,created}});
 const db={query:async(sql,args)=>{
  if(sql.includes('selling_claim')){
   const native=sql.includes('native_selling_claim');
   if(native){assert.equal(args[0],'a'.repeat(64));assert.deepEqual(args.slice(4),[TERMS,true,true]);if(nativeDenied)return out({status:403});}
   if(row)return out(snapshot());
   const id=native?args[1]:args[5];row={paymentId:id,registrationId:reg,reference:'TZG-'+id.replaceAll('-',''),email:owner.email,environment,
    planCode,service:'sell',amountCents:9900,blocks:1,draftRevision:1,claimedAt:now,state:'initializing',renewalState:'awaiting_payment',authorizationUrl:null,paidUntil:null,nextBillingAt:null,subscriptionCode:null,customerCode:null};
   return out(snapshot(true));
  }
  if(sql.includes('save_checkout')){row.state='pending';row.authorizationUrl=args[2];return out(true);}
  if(sql.includes('native_selling_read'))return out(args[0]==='a'.repeat(64)&&args[1]===row?.reference?snapshot():{status:404});
  if(sql.includes('selling_read'))return out(args[0]===owner.firebaseUid&&args[4]===row?.reference?snapshot():{status:404});
  if(sql.includes('selling_by_provider'))return out(row&&((args[1]===row.reference)||(args[2]&&args[2]===row.subscriptionCode))?snapshot():{status:404});
  if(sql.includes('selling_first_paid')){row.state=environment==='test'?'test_paid':'paid';row.renewalState='setup_required';row.authorizationUrl=null;row.customerCode=args[4];row.paidUntil=Date.parse(args[7]);return out(snapshot());}
  if(sql.includes('reserve_setup')){if(row.renewalState!=='setup_required')return out(false);row.renewalState='creating';return out(true);}
  if(sql.includes('finish_setup')){row.renewalState=args[2]?'scheduled':'action_required';row.subscriptionCode=args[2];row.nextBillingAt=args[3]?Date.parse(args[3]):null;return out(true);}
  if(sql.includes('selling_renew')){renewals++;row.nextBillingAt=Date.parse(args[6]);row.paidUntil=row.nextBillingAt;return out(snapshot());}
  if(sql.includes('selling_status')){row.renewalState=args[2];return out(true);}
  if(sql.includes('trial_eligible'))return out(false);
  if(sql.includes('trial_read'))return out({status:404});
  throw Error('Unexpected SQL');
 }};
 const wrap=(data,other={})=>({ok:true,json:async()=>({status:true,data,...other})});
 const send=async(url,opt)=>{
  calls.push({url,method:opt.method,body:opt.body?JSON.parse(opt.body):null});
  const path=new URL(url).pathname;
  if(path==='/plan/'+planCode)return wrap({plan_code:planCode,domain:environment,amount:9900,currency:'ZAR',interval:'monthly',id:25,...planPatch});
  if(path==='/transaction/initialize'){initializing++;const p=JSON.parse(opt.body);meta=JSON.parse(p.metadata);return wrap({reference:p.reference,authorization_url:'https://checkout.paystack.com/example'});}
  if(path.startsWith('/transaction/verify/'))return wrap({id:path.endsWith('/renewal-123')?124:123,reference:path.endsWith('/renewal-123')?'renewal-123':row.reference,
   domain:environment,status:'success',amount:9900,currency:'ZAR',channel:'card',paid_at:new Date(stamp).toISOString(),metadata:meta,
   customer:{id:7,customer_code:'CUS_owner',email:owner.email},authorization:{authorization_code:'AUTH_new',reusable:true},...wrongTx});
  if(path==='/subscription'&&opt.method==='GET')return wrap(already?[{status:'active'}]:[],{meta:{total:already?1:0,pageCount:1}});
  if(path==='/subscription'&&opt.method==='POST'){creating++;if(ambiguous)throw Error('timeout');return wrap({subscription_code:'SUB_selling',domain:environment,amount:9900});}
  if(path==='/subscription/SUB_selling')return wrap({subscription_code:'SUB_selling',domain:environment,amount:9900,status:'active',
   customer:{customer_code:'CUS_owner'},plan:{plan_code:planCode,currency:'ZAR',interval:'monthly',amount:9900},
   next_payment_date:new Date(stamp===now?nextDate(now):nextDate(stamp)).toISOString()});
  if(path==='/subscription/SUB_selling/manage/link')return wrap({link:'https://paystack.com/manage/subscriptions/fixture'});
  throw Error('Unexpected provider path');
 };
 const svc=createSellingCheckout({db,secret:'sk_'+environment+'_'+'a'.repeat(32),planCode,listingPlanCode:samePlan?planCode:listingPlanCode,
 environment,enabled,liveAccepted,nativeEnabled,fetchImpl:send,clock:()=>stamp});
 return {svc,calls,creating:()=>creating,initializing:()=>initializing,renewals:()=>renewals,setTime:t=>stamp=t,row:()=>row};
}
test('R99 checkout verifies distinct monthly plan and saves consent; schedules exactly one future debit',async()=>{
 const f=setup();const first=await f.svc.start(owner,consent);
 assert.equal(first.amountCents,9900);assert.equal(first.automaticRenewal,false);
 const init=f.calls.find(x=>x.url.endsWith('/transaction/initialize')).body;
 assert.equal(init.amount,'9900');assert.equal(init.plan,undefined);assert.match(init.callback_url,/business=aaaaaaaa/);
 assert.equal((await f.svc.start(owner,consent)).reference,first.reference);assert.equal(f.initializing(),1);
 const result=await f.svc.verify(owner,first.reference);assert.equal(result.state,'test_paid');assert.equal(result.renewalState,'scheduled');
 assert.equal(f.creating(),1);assert.equal(result.nextBillingAt,nextDate(now));
 const create=f.calls.find(x=>x.url.endsWith('/subscription')&&x.method==='POST').body;
 assert.equal(create.plan,planCode);assert.equal(create.authorization,'AUTH_new');assert.equal(Date.parse(create.start_date),nextDate(now));
 await f.svc.verify(owner,first.reference);assert.equal(f.creating(),1);
 assert.match((await f.svc.manage(owner,first.reference)).manageUrl,/^https:\/\/paystack\.com\//);
 await assert.rejects(f.svc.manage({...owner,firebaseUid:'wrong'},first.reference),{status:404});
});
test('wrong plan, missing consent, wrong provider amount and live lock reject before subscription',async()=>{
 assert.throws(()=>setup({samePlan:true}),{status:503});
 for(const options of [{planPatch:{amount:2900}},{planPatch:{interval:'weekly'}},{environment:'live'},{enabled:false}]){
  const f=setup(options);await assert.rejects(f.svc.start(owner,consent),{status:503});assert.equal(f.initializing(),0);
 }
 const f=setup();await assert.rejects(f.svc.start(owner,{...consent,recurringConsent:false}),{status:400});assert.equal(f.calls.length,0);
 const g=setup({wrongTx:{amount:100}}),p=await g.svc.start(owner,consent);
 await assert.rejects(g.svc.verify(owner,p.reference),{status:409});assert.equal(g.creating(),0);
});
test('prior subscription or ambiguous create is manual reconciliation, not a second recurring charge',async()=>{
 for(const options of [{already:true},{ambiguous:true}]){
  const f=setup(options),p=await f.svc.start(owner,consent);
  assert.equal((await f.svc.verify(owner,p.reference)).renewalState,'action_required');
  await f.svc.verify(owner,p.reference);assert.equal(f.creating(),options.ambiguous?1:0);
 }
});
test('renewal uses signed invoice, independent transaction and subscription verification',async()=>{
 const f=setup(),p=await f.svc.start(owner,consent);await f.svc.verify(owner,p.reference);
 f.setTime(nextDate(now));
 const raw=Buffer.from(JSON.stringify({event:'invoice.update',data:{domain:'test',invoice_code:'INV_renewal',status:'success',paid:true,amount:9900,
 subscription:{subscription_code:'SUB_selling'},customer:{customer_code:'CUS_owner'},transaction:{reference:'renewal-123',amount:9900,currency:'ZAR',status:'success'}}}));
 await assert.rejects(f.svc.webhook(raw,'0'.repeat(128)),{status:401});assert.equal(f.renewals(),0);
 const signature=createHmac('sha512',secret).update(raw).digest('hex');assert.deepEqual(await f.svc.webhook(raw,signature),{accepted:true});assert.equal(f.renewals(),1);
});
test('dates use monthly anniversary with Paystack 28th cap',()=>{
 assert.equal(new Date(nextDate(Date.parse('2026-12-31T12:00:00Z'))).toISOString(),'2027-01-28T00:00:00.000Z');
});


test('native R99 reservation uses password session digest and server consent, then existing verified payment lifecycle',async()=>{
 const hash='a'.repeat(64),nativeConsent={confirm:true,recurringConsent:true,termsVersion:TERMS},f=setup({nativeEnabled:true});
 const p=await f.svc.startNative(hash,nativeConsent);
 assert.equal(p.amountCents,9900);assert.equal(p.state,'pending');assert.equal(p.automaticRenewal,false);
 const init=f.calls.find(x=>x.url.endsWith('/transaction/initialize')).body;
 assert.equal(init.callback_url,'https://teyza.co.za/agent-native-owner.html?selling=return');
 assert.equal(JSON.parse(init.metadata).cancel_action,'https://teyza.co.za/agent-native-owner.html?selling=cancel');
 assert.equal((await f.svc.startNative(hash,nativeConsent)).reference,p.reference);assert.equal(f.initializing(),1);
 assert.equal((await f.svc.verifyNative(hash,p.reference)).renewalState,'scheduled');assert.equal(f.creating(),1);
 assert.equal((await f.svc.statusNative(hash,p.reference)).amountCents,9900);
 await assert.rejects(f.svc.manageNative('b'.repeat(64),p.reference),{status:404});
 assert.match((await f.svc.manageNative(hash,p.reference)).manageUrl,/^https:\/\/paystack\.com\//);
});
test('native checkout remains closed by default and refuses caller price, missing consent and unapproved session',async()=>{
 const hash='a'.repeat(64),c={confirm:true,recurringConsent:true,termsVersion:TERMS},f=setup();
 await assert.rejects(f.svc.startNative(hash,c),{status:503});assert.equal(f.calls.length,0);
 const g=setup({nativeEnabled:true,nativeDenied:true});
 await assert.rejects(g.svc.startNative(hash,{...c,amountCents:5900}),{status:400});
 await assert.rejects(g.svc.startNative(hash,{...c,recurringConsent:false}),{status:400});
 await assert.rejects(g.svc.startNative('invalid',c),{status:401});
 await assert.rejects(g.svc.startNative(hash,c),{status:403});assert.equal(g.initializing(),0);
});
