'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{inspect,matchedStocks}=require('./checkout-logistics-report.cjs');
const stock={inventories:[{countryCode:'CN',verifiedWarehouse:1,stock:[{stockId:'{ab-cd}',inventory:12},{stockId:'not-found',inventory:99}]},{countryCode:'CN',verifiedWarehouse:2,stock:[{stockId:'{ab-cd}',inventory:99}]}]};
const w=[{countryCode:'CN',storageId:'abcd',name:'Fixture warehouse'}];
test('only verified CN warehouse ID matched to positive direct stock',()=>assert.deepEqual(matchedStocks(stock,w),[{stockId:'{ab-cd}',storageId:'abcd',warehouseName:'Fixture warehouse',directStock:12}]));
test('returns physical and customs evidence without declaring importer duty paid',async()=>{
 const p={vendorId:'v1',sku:'s1',title:'Fixture case',parentId:'p1'};
 const r=await inspect([p],async(route)=>route.includes('warehouse')?{list:w}:route.includes('variant')?{...stock,vid:'v1',variantSku:'s1',pid:'p1',variantWeight:150,variantVolume:400000,variantSellPrice:4.2}: {pid:'p1',entryCode:'42022200',packingWeight:'200.0',productProEnSet:['COMMON']});
 assert.equal(r.exactWarehouseAndStock,1);assert.equal(r.rows[0].parentPackingWeightGrams,200);assert.equal(r.rows[0].cjCustomsCode,'42022200');assert.equal(r.rows[0].customsDutyAndVATConfirmed,false);assert.equal(r.liveCheckoutEnabled,false);
});
