'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {assess,senderWrite}=require('./enable-listing-manual-senders.cjs');
const P=require('../../services/teyza-mobile-v39/nbc-pilot-access');
const uid='syntheticNBC',scope={enforce:true,operationalTeam:{enabled:true,geographyPolicy:P.TEAM_POLICY,consultantUids:[uid]}};
const account={user:{uid,emailVerified:true,customClaims:{teyzaNbcOnboarding:true}},profile:{uid,active:true,provinces:['KwaZulu-Natal']},provision:{ownerUid:uid,requestedRole:'acquisition_admin',registrationOnly:true,requiresNbcAllocation:true}};
const entry={uid,sender:'+27820000001',active:true,updatedAt:1,updatedBy:'admin'};
test('only already approved operational sender allocations qualify',()=>{
 assert.equal(assess(scope,{enabled:false,entries:[entry]},[account]).ready,true);
 assert.equal(assess(scope,{enabled:false,entries:[]},[account]).ready,false);
 assert.equal(assess(scope,{enabled:false,entries:[entry]},[{...account,user:{...account.user,emailVerified:false}}]).ready,false);
 assert.equal(assess(scope,{enabled:false,entries:[{...entry,updatedAt:undefined}]},[account]).ready,false);
});
test('only enabled field changes, with existing update-time guard',()=>{
 const old={name:'projects/business-lift-3c19c/databases/(default)/documents/teyzaNbcControl/manualSenders',updateTime:'2026-12-03T04:00:00Z',fields:{enabled:{booleanValue:false}}};
 const w=senderWrite(old);assert.deepEqual(w.updateMask.fieldPaths,['enabled']);assert.deepEqual(w.update.fields,{enabled:{booleanValue:true}});assert.equal(w.currentDocument.updateTime,old.updateTime);
 assert.throws(()=>senderWrite({...old,fields:{enabled:{booleanValue:true}}}));
});
