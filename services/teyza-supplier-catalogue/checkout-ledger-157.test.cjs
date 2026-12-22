'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite'),{randomUUID}=require('node:crypto');
const {SupplierCheckoutLedger}=require('./checkout-ledger-157.cjs');
const buyer='b'.repeat(64),other='c'.repeat(64),fp='a'.repeat(64),address='d'.repeat(64);
function setup(){let time=100000;const db=new DatabaseSync(':memory:'),ledger=new SupplierCheckoutLedger(db,{now:()=>time});const q={offerFingerprint:fp,addressHash:address,variantId:'CJ1',amountCents:39900,maxSupplierLandedCents:25000,currency:'ZAR',quantity:1,expiresAt:time+60000};return {ledger,q,advance:()=>{time+=61000},close:()=>db.close()};}
function opened(s){const r=s.ledger.create(buyer,randomUUID(),s.q),p=s.ledger.claimInitialize(r.id,buyer);s.ledger.recordInitialize(r.id,{reference:p.reference,authorization_url:'https://checkout.paystack.com/abc'});return {...r,p};}
const proof=(r,over={})=>({id:'123',reference:r.reference,status:'success',amount:39900,currency:'ZAR',domain:'test',...over});
const recheck=(s,over={})=>({variantId:'CJ1',offerFingerprint:fp,addressHash:address,quantity:1,stock:4,supplierLandedCents:24000,currency:'ZAR',expiresAt:s.q.expiresAt,...over});
test('Quote binding, duplicate request, ownership, and one initialization claim',()=>{
 const s=setup();try{const id=randomUUID(),r=s.ledger.create(buyer,id,s.q);assert.equal(s.ledger.create(buyer,id,s.q).id,r.id);assert.throws(()=>s.ledger.create(buyer,id,{...s.q,amountCents:40100}));assert.throws(()=>s.ledger.claimInitialize(r.id,other));assert.equal(s.ledger.claimInitialize(r.id,buyer).amount,39900);assert.throws(()=>s.ledger.claimInitialize(r.id,buyer));assert.throws(()=>s.ledger.recordInitialize(r.id,{reference:r.reference,authorization_url:'https://evil.invalid/abc'}));}finally{s.close();}
});
test('Wrong amount, currency, environment, status or reference cannot fulfil; duplicate verified payment is idempotent',()=>{
 const s=setup();try{const r=opened(s);for(const x of [{amount:1},{currency:'USD'},{domain:'live'},{status:'pending'},{reference:'other'}])assert.throws(()=>s.ledger.recordVerifiedPayment(r.id,proof(r,x)));assert.equal(s.ledger.recordVerifiedPayment(r.id,proof(r)).state,'paid');assert.equal(s.ledger.recordVerifiedPayment(r.id,proof(r)).state,'paid');assert.throws(()=>s.ledger.recordVerifiedPayment(r.id,proof(r,{id:'456'})));const second=opened(s);assert.throws(()=>s.ledger.recordVerifiedPayment(second.id,proof(second)));}finally{s.close();}
});
test('Fresh exact recheck claims supplier fulfilment once, duplicate provider notification cannot reset state',()=>{
 const s=setup();try{const r=opened(s);s.ledger.recordVerifiedPayment(r.id,proof(r));assert.equal(s.ledger.claimFulfilment(r.id,recheck(s)).claimed,true);assert.throws(()=>s.ledger.claimFulfilment(r.id,recheck(s)));assert.equal(s.ledger.recordSupplierOrder(r.id,'CJ-ORDER-1').state,'supplier_order_created');assert.equal(s.ledger.recordVerifiedPayment(r.id,proof(r)).state,'supplier_order_created');}finally{s.close();}
});
test('Late payment or changed supplier price holds for manual review',()=>{
 const s=setup();try{const r=opened(s);s.advance();assert.equal(s.ledger.recordVerifiedPayment(r.id,proof(r)).state,'paid_review');assert.throws(()=>s.ledger.claimFulfilment(r.id,recheck(s)));}finally{s.close();}
 const t=setup();try{const r=opened(t);t.ledger.recordVerifiedPayment(r.id,proof(r));assert.equal(t.ledger.claimFulfilment(r.id,recheck(t,{supplierLandedCents:30000})).claimed,false);assert.equal(t.ledger.get(r.id).state,'paid_review');}finally{t.close();}
});
test('Uncertain responses require reconciliation, never blind retries',()=>{
 const s=setup();try{const r=s.ledger.create(buyer,randomUUID(),s.q);s.ledger.claimInitialize(r.id,buyer);s.ledger.initializeUncertain(r.id);assert.throws(()=>s.ledger.claimInitialize(r.id,buyer));s.ledger.recordVerifiedPayment(r.id,proof(r));s.ledger.claimFulfilment(r.id,recheck(s));s.ledger.fulfilmentUncertain(r.id);assert.throws(()=>s.ledger.claimFulfilment(r.id,recheck(s)));assert.equal(s.ledger.get(r.id).state,'fulfilment_unknown');}finally{s.close();}
});
