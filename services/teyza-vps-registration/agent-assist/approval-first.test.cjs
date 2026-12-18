'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {activationOffer,activationRequest}=require('./approval-first.cjs');
test('Approval-first offer is exact and independent of identity approval',()=>{
 assert.equal(activationOffer({approval:'pending_review',tier:'listing'}).canActivate,false);
 assert.equal(activationOffer({approval:'approved',tier:'listing'}).cents,5900);
 assert.equal(activationOffer({approval:'approved',tier:'plus'}).cents,9900);
 assert.equal(activationOffer({approval:'approved',tier:'plus',paid:true}).state,'active');
 assert.equal(activationOffer({approval:'approved',tier:'plus',activationPending:true}).canActivate,false);
});
test('Only approved verified owner may accept exact membership price once',()=>{
 const record={approval:'approved',tier:'plus'};
 for(const props of [{verifiedOwner:false,consent:true,expectedCents:9900},{verifiedOwner:true,consent:false,expectedCents:9900},{verifiedOwner:true,consent:true,expectedCents:5900}])assert.throws(()=>activationRequest({record,...props}));
 assert.equal(activationRequest({record,verifiedOwner:true,consent:true,expectedCents:9900}).cents,9900);
});
