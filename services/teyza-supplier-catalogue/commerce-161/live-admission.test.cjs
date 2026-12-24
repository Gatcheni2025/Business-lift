'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{admitted}=require('./live-admission.cjs');
const now=Date.parse('2026-12-24T08:00:00Z');
const receipt={schema:1,enabled:true,operatorPaidOrdersApproved:true,paidResaleAndPhotosConfirmed:true,importCostAndReturnsConfirmed:true,actualPaystackTestAccepted:true,actualCjSandboxAccepted:true,controlledLiveFulfilmentAccepted:true,operatorApprovalEvidence:'signed operator decision',paymentTestEvidence:'actual gateway verified test report',supplierSandboxEvidence:'actual sandbox verified report',controlledLiveFulfilmentEvidence:'actual verified controlled paid shipment',expiresAt:'2026-12-25T08:00:00Z'};
const beat={workerReady:true,allowLiveCreate:true,allowLiveBalancePayment:true,checkedAt:'2026-12-24T07:59:00Z'};
test('requires actual verified operator/evidence, test AND live acceptance and fresh worker heartbeat',()=>{
 assert.equal(admitted(receipt,beat,now),true);
 for(const flag of ['operatorPaidOrdersApproved','paidResaleAndPhotosConfirmed','importCostAndReturnsConfirmed','actualPaystackTestAccepted','actualCjSandboxAccepted','controlledLiveFulfilmentAccepted'])assert.equal(admitted({...receipt,[flag]:false},beat,now),false);
 assert.equal(admitted(receipt,{...beat,checkedAt:'2026-12-24T07:50:00Z'},now),false);
 assert.equal(admitted(receipt,{...beat,allowLiveBalancePayment:false},now),false);
 assert.equal(admitted({...receipt,paymentTestEvidence:'fixture'},beat,now),false);
});
