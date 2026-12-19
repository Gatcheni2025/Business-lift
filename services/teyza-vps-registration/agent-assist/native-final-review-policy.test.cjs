'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {reviewChecksForMode,assertNativeHistory}=require('./native-final-review-policy.cjs');
const base=['ownerIdentity','phone','selfie','shopFront','legalDocument','location','claimOwnership','noDuplicateBusiness','billing'];
const id='00000000-0000-4000-8000-000000000001',uid='teyza-vps-phone-'+id;
const ctx={id,revision:1,mode:'agent_free',provider:'teyza.phone',firebaseUid:uid,providerSubject:uid,verifiedEmail:null,snapshotHash:'a'.repeat(64)};
const tokenHash=Buffer.alloc(32,1),note="Independent historical evidence reviewed and no match identified.";
const result={complete:true,hasRegistration:false,identityConflict:false,snapshotHash:ctx.snapshotHash,intakeId:id,revision:1};
test('free checklist replaces billing without changing the social modes',()=>{
 assert.deepEqual(reviewChecksForMode('agent_free',base),[...base.slice(0,-1),'freeListing']);
 assert.deepEqual(reviewChecksForMode('card',base),base);assert.deepEqual(reviewChecksForMode('voucher',base),base);
 assert.throws(()=>reviewChecksForMode('other',base),{status:409});
});
test('native history is closed without trusted integration',async()=>{
 await assert.rejects(assertNativeHistory({ctx,tokenHash,note}),{status:409});
 for(const c of [{...ctx,verifiedEmail:'someone@example.invalid'},{...ctx,provider:'google.com'},{...ctx,providerSubject:'different'}])
  await assert.rejects(assertNativeHistory({ctx:c,tokenHash,note,checkNativeHistory:async()=>result}),{status:409});
});
test('native history must be complete, unconflicted, absent and snapshot-bound',async()=>{
 for(const h of [{...result,complete:false},{...result,hasRegistration:true},{...result,identityConflict:true},{...result,snapshotHash:'b'.repeat(64)},{...result,revision:2}])
  await assert.rejects(assertNativeHistory({ctx,tokenHash,note,checkNativeHistory:async()=>h}),{status:409});
 assert.deepEqual(await assertNativeHistory({ctx,tokenHash,note,checkNativeHistory:async x=>{assert.deepEqual(x,{tokenHash,intakeId:id,revision:1,snapshotHash:ctx.snapshotHash,note,confirm:true});return result;}}),result);
});
