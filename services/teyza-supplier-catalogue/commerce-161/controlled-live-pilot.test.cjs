'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{validateApproved}=require('./controlled-live-pilot.cjs');
const p={schema:1,pilotId:'12345678-1234-4123-8123-aabbccddeeff',sku:'fixture',productId:'a'.repeat(64),fingerprint:'b'.repeat(64),vendorId:'v1',parentId:'p1',warehouseStorageId:'wh1',postalCode:'4001',quantity:1,carrier:'CJPacket Ordinary',approvedSupplierCapUsdCents:1500,supplierUnitUsdCents:530,supplierPayableUsdCents:1319,proposedPilotCustomerChargeCents:42000,quoteExpiresAt:new Date(Date.now()+600000).toISOString(),actualSupplierOrderCreated:false,livePaymentInitialized:false,finalChargeApproved:false};
const buyer={email:'operator@example.invalid',operatorApproved:true,consentToActualDelivery:true,address:{recipient:'Fixture',phone:'+27110000000',line1:'Fixture only',line2:'',city:'Durban',province:'KwaZulu-Natal',postalCode:'4001',country:'ZA'}};
test('only exact approved amount, same SKU and fresh postage under supplier cap permitted',()=>{
 assert.equal(validateApproved(p,p,buyer,42000).postalCode,'4001');
 for(const current of [{...p,supplierPayableUsdCents:1501},{...p,proposedPilotCustomerChargeCents:42500},{...p,sku:'other'},{...p,quoteExpiresAt:'2020-01-01'},{...p,livePaymentInitialized:true}]){
  assert.throws(()=>validateApproved(p,current,buyer,42000),/invalid/);
 }
 assert.throws(()=>validateApproved(p,p,{...buyer,operatorApproved:false},42000),/invalid/);
 assert.throws(()=>validateApproved(p,p,{...buyer,consentToActualDelivery:false},42000),/invalid/);
 assert.throws(()=>validateApproved(p,p,buyer,41900),/invalid/);
});
