'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createTrial181,terms,duration}=require('./trial-181.cjs');
const {createOwnerReviewRoute}=require('./native-owner-review-route.cjs');
const {draft}=require('./case-contract.cjs');
const details={name:'Fixture',role:'business',category:'Salon',about:'Test hair salon',address:'1 Test street',area:'Durban',city:'Durban',province:'KwaZulu-Natal',legalType:'individual',tier:'listing',consent:true,ownerPhone:'0710000001',location:{source:'remote'}};
test('remote capture is native only and never imports coordinates',()=>{
 assert.throws(()=>draft(details));
 assert.deepEqual(draft(details,Date.now(),true).details.location,{source:'remote',onSiteDeclared:false,locationReviewRequired:true});
 for(const location of [null,{source:'remote',latitude:1},{source:'remote',verified:true},{latitude:-29,longitude:31,accuracyM:2,capturedAt:0}])
  assert.throws(()=>draft({...details,location},Date.now(),true));
});
function fixture(){
 const record={},proof={},report={},payment={},p={id:'intake',agentUid:'agent',uid:'owner',contextHash:'a'.repeat(64),details:{legalType:'individual'},assets:[],evidenceRevision:'a'.repeat(32)};
 let t=1800000000000,lock=Promise.resolve();
 const store={transaction:(_,fn)=>{const next=lock.then(()=>fn(record));lock=next.catch(()=>{});return next;}};
 const cards={domain:'test',begin:async data=>{Object.assign(proof,data,{verifiedEmail:true,verified:true,active:true,reusable:true,at:t,domain:'test'});return 'https://teyza.co.za/membership/trial-test#'+'a'.repeat(64);},read:async()=>proof,payment:async()=>payment};
 const trial=createTrial181({store,snapshot:async()=>p,cards,verify:async()=>report,now:()=>t});
 const route=createOwnerReviewRoute({pool:{query:async()=>assert.fail()},sessions:{verify:async()=>({kind:'owner',credentialVersion:1,proofId:null,uid:p.uid})},ready:()=>true,trial181:trial});
 const call=async(action,body={})=>route({action,body,bearer:'vps1.'+'a'.repeat(43)});
 const begin={contextHash:p.contextHash,termsVersion:terms,consent:true};
 const submit={termsVersion:terms,contextHash:p.contextHash,category:'retail',businessType:'salon',whatsapp:'none',serviceConsent:false,genuine:true,publicationConsent:true,ownerAuthority:true};
 const upload=()=>p.assets=[{slot:'legal',kind:'passport'},{slot:'selfie',kind:'selfie'},{slot:'frontage',kind:'shop_front'}];
 const approve=()=>Object.assign(report,{contextHash:p.contextHash,evidenceRevision:p.evidenceRevision,validUntil:t+duration*3,phoneVerified:true,identityVerified:true,addressVerified:true,ownerAuthority:true,businessVerified:true,duplicateClear:true,riskClear:true});
 const status=async()=> (await call('owner_review_context')).result.trialState;
 async function start(){
  assert.equal((await call('owner_trial_begin',begin)).status,200);
  assert.equal(await status(),'documents');upload();approve();
  assert.equal((await call('owner_trial_submit',submit)).result.trialState,'trial');
 }
 return {call,begin,submit,status,record,proof,report,p,payment,trial,approve,upload,start,advance:ms=>t+=ms};
}
test('no fee before approval + 72 hours, one reservation, verified payment credits the originating agent once',async()=>{
 const f=fixture();
 assert.equal(await f.status(),'card_required');
 assert.equal((await f.call('owner_trial_begin',{...f.begin,consent:false})).status,400);
 assert.equal((await f.call('owner_trial_submit',f.submit)).status,409);
 await f.call('owner_trial_begin',f.begin);
 assert.equal(f.proof.amount,0);assert.equal(await f.status(),'documents');
 assert.equal((await f.call('owner_trial_submit',f.submit)).status,409);
 f.upload();
 assert.equal((await f.call('owner_trial_submit',{...f.submit,approved:true})).status,400);
 assert.equal((await f.call('owner_trial_submit',f.submit)).result.trialState,'review');
 f.advance(duration*2);assert.equal(await f.trial.reserve('intake'),null);
 f.approve();assert.equal(await f.status(),'trial');
 const end=f.record.endsAt;f.advance(duration-1);assert.equal(await f.trial.reserve('intake'),null);
 assert.equal(await f.status(),'trial');assert.equal(f.record.endsAt,end);
 f.advance(1);
 const [attempt,retry]=await Promise.all([f.trial.reserve('intake'),f.trial.reserve('intake')]);
 assert.equal(attempt.amount,9900);assert.equal(retry,null);
 Object.assign(f.payment,attempt,{verified:true,at:end,setup:f.proof.setup,intake:'intake',status:'success',amount:1});
 assert.equal(await f.trial.reconcile('intake'),false);assert.equal(f.record.sale,undefined);
 f.payment.amount=9900;assert.equal(await f.trial.reconcile('intake'),true);
 assert.equal(await f.trial.reconcile('intake'),false);assert.equal(f.record.sale.agentUid,'agent');
 assert.equal(f.record.renewalCents,9900);
});
test('no fallback to free approval, cancellation blocks collection and re-enrolment',async()=>{
 const f=fixture();await f.start();
 assert.equal((await f.call('owner_free_final_submit')).status,403);
 assert.equal((await f.call('owner_trial_cancel',{confirm:true})).result.trialState,'cancelled');
 f.advance(duration);assert.equal(await f.trial.reserve('intake'),null);
 assert.equal((await f.call('owner_trial_begin',f.begin)).status,409);
});
test('no automatic verification from uploads alone, ambiguous identity or stale location',async()=>{
 for(const k of ['identityVerified','addressVerified','ownerAuthority','duplicateClear','riskClear','businessVerified','phoneVerified']){
  const f=fixture();await f.call('owner_trial_begin',f.begin);f.upload();f.approve();f.report[k]=false;
  assert.equal((await f.call('owner_trial_submit',f.submit)).result.trialState,'review');assert.equal(f.record.endsAt,undefined);
 }
});
test('invalid card, altered evidence, failed debit and revoked verification never count as a sale',async()=>{
 for(const change of [f=>f.proof.active=false,f=>f.proof.domain='live',f=>f.proof.uid='another',f=>f.p.evidenceRevision='b'.repeat(32),f=>f.report.riskClear=false]){
  const f=fixture();await f.start();change(f);f.advance(duration);assert.equal(await f.trial.reserve('intake'),null);
 }
 const f=fixture();await f.start();f.advance(duration);
 Object.assign(f.payment,await f.trial.reserve('intake'),{status:'failed',verified:true,intake:'intake',setup:f.proof.setup,at:f.record.endsAt});
 assert.equal(await f.trial.reconcile('intake'),false);assert.equal(f.record.sale,undefined);
 assert.equal(await f.status(),'payment_failed');
});
