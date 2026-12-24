'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{initialPolicy}=require('./prepare-manual-policy.cjs');
const now=Date.parse('2026-12-24T09:00:00Z'),expiresAt=new Date(now+86400000).toISOString(),key='a'.repeat(64),fp='b'.repeat(64);
const grant={enabled:true,entries:[{key,fingerprint:fp,expiresAt}]};
const row={key,vendorId:'v',sku:'sku',parentId:'p',currentVerifiedStock:[{stockId:'abc',storageId:'abc',directStock:16}],shipping:{carrier:'CJPacket Ordinary',costCents:99999}};
const p={provider:'cj',mode:'live',vendorId:'v',sku:'sku',stockQuantity:16,currency:'USD',unitCostCents:530,title:'Blouse',category:'Fashion'};
test('manual policy retains approved identities only, never historic freight or current price',()=>{
 const q=initialPolicy({records:[row],estimate:grant,preview:grant,lookup:()=>({fingerprint:fp,review:'pending',data:JSON.stringify(p)}),now}).policy;
 assert.equal(q.offers.length,1);assert.equal(q.automaticSupplierDebits,false);assert.equal(q.offers[0].shipping,undefined);assert.equal(q.offers[0].unitCostCents,undefined);
 for (const title of ['PHOFAY Eyebrow Pencil 1PCS 01',"Children's aquarium"]){
  const r=initialPolicy({records:[row],estimate:grant,preview:grant,lookup:()=>({fingerprint:fp,review:'pending',data:JSON.stringify({...p,title})}),now});assert.equal(r.policy.offers.length,0);
 }
});
