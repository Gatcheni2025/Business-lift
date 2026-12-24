'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{makeCjAddressQuote}=require('./cj-address-quote.cjs'),{addressHash}=require('./cart-quote.cjs');
const now=Date.parse('2026-12-24T07:00:00Z'),clock=()=>now;
const product={provider:'cj',approved:true,vendorId:'v1',sku:'sku1',parentId:'p1',unitCostCents:420};
const address={recipient:'Fixture Buyer',phone:'+27820000000',line1:'1 Fixture Road',line2:'',city:'Durban',province:'KwaZulu-Natal',postalCode:'4001',country:'ZA'};
const policy={processingMinDays:1,processingMaxDays:3,importCostTreatmentConfirmed:true,cjIncludedTaxUsdCents:0,cjIncludedClearanceUsdCents:0,cjIncludedTariffUsdCents:0,
 logistics:{confirmed:true,warehouseId:'fixture-warehouse',stockId:'fixture-stock',originCountry:'CN',unitWeightGrams:150,parcelWeightGrams:200,parcelVolumeCm3:500,unitVolumeCm3:400,hsCode:'420222',productProperties:['COMMON'],quantity:1,trackedCarrierNames:['Fixture Tracked']}};
const valid={arrivalTime:'7-13',option:{enName:'Fixture Tracked'},optionId:'x',totalPostageFee:17.38,srcArea:{shortCode:'CN'},destArea:{shortCode:'ZA'},allRuleTips:[],error:'',message:'',dump:false};
const lookup=async(path,params)=>{
 if(path.includes('variant'))return {vid:'v1',variantSku:'sku1',pid:'p1',variantSellPrice:4.2,variantWeight:150,variantVolume:400000,inventories:[{countryCode:'CN',verifiedWarehouse:1,stock:[{stockId:'fixture-stock',inventory:10}]}]};
 assert.equal(path,'/logistic/freightCalculateTip');const req=params.body.reqDTOS[0];assert.equal(req.zip,'4001');assert.equal(req.city,'Durban');assert.equal(req.recipientAddress1,'1 Fixture Road');assert.equal(req.phone,undefined);return [valid];
};
test('full-address freight exact stock and eligible verified carrier, no buyer name/phone',async()=>{
 const q=await makeCjAddressQuote({lookup,clock})({product,address,quantity:1,policy});
 assert.equal(q.addressHash,addressHash(address));assert.equal(q.shippingCents,1738);assert.equal(q.arrivalTo,'2027-01-09');
});
test('drops unconfirmed duties, route warnings, slow transit and mismatched stock/price',async()=>{
 for(const response of [{...valid,tariff:10},{...valid,message:'Not trackable'},{...valid,arrivalTime:'7-25'},{...valid,totalPostageFee:null}]){
  await assert.rejects(makeCjAddressQuote({clock,lookup:async(path,params)=>path.includes('freight')?[response]:lookup(path,params)})({product,address,quantity:1,policy}));
 }
 await assert.rejects(makeCjAddressQuote({clock,lookup:async(path,params)=>path.includes('variant')?{...await lookup(path,params),inventories:[{countryCode:'CN',verifiedWarehouse:1,stock:[{stockId:'wrong',inventory:10}]}]}:lookup(path,params)})({product,address,quantity:1,policy}));
});
