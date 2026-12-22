'use strict';
// Isolated supplier order state machine. NOT an HTTP endpoint, payment adapter,
// supplier API caller or live activation. Only trusted server-side callers may
// supply verified quotes, provider responses and fulfilment revalidation.
const {randomUUID,createHash}=require('node:crypto');
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
const text=(x,n=200)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=n&&!/[\x00-\x1f\x7f]/.test(x);
const cents=x=>Number.isSafeInteger(x)&&x>0&&x<=100000000;
const paidStates=new Set(['paid','paid_review','fulfilment_claimed','supplier_order_created','fulfilment_unknown']);
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function normalizeQuote(q,now){
 if(!q||!hex(q.offerFingerprint)||!hex(q.addressHash)||!text(q.variantId)||!cents(q.amountCents)||!cents(q.maxSupplierLandedCents)||q.maxSupplierLandedCents>=q.amountCents||q.currency!=='ZAR'||q.quantity!==1||
 !Number.isSafeInteger(q.expiresAt)||q.expiresAt<=now||q.expiresAt>now+15*60*1000)throw Error('invalid_final_quote');
 return {offerFingerprint:q.offerFingerprint,addressHash:q.addressHash,variantId:q.variantId,amountCents:q.amountCents,maxSupplierLandedCents:q.maxSupplierLandedCents,currency:'ZAR',quantity:1,expiresAt:q.expiresAt};
}
function providerId(x){if(Number.isSafeInteger(x)&&x>0)x=String(x);if(typeof x!=='string'||!/^\d{1,24}$/.test(x))throw Error('invalid_provider_transaction_id');return x;}
function hostedUrl(x){let u;try{u=new URL(x);}catch{throw Error('invalid_checkout_url');}if(u.origin!=='https://checkout.paystack.com'||u.username||u.password||u.hash||!/^\/[A-Za-z0-9_-]+$/.test(u.pathname)||u.search)throw Error('invalid_checkout_url');return u.href;}
class SupplierCheckoutLedger {
 constructor(db,{mode='test',now=Date.now}={}){
   if(!['test','live'].includes(mode)||typeof now!=='function')throw Error('invalid_environment');
   this.db=db;this.mode=mode;this.now=now;
   db.exec(`PRAGMA busy_timeout=5000;
     CREATE TABLE IF NOT EXISTS supplier_checkout_157 (
       id TEXT PRIMARY KEY,buyer_hash TEXT NOT NULL,request_id TEXT NOT NULL,
       quote_hash TEXT NOT NULL,quote TEXT NOT NULL,mode TEXT NOT NULL,
       reference TEXT NOT NULL UNIQUE,state TEXT NOT NULL,
       checkout_url TEXT,paystack_tx TEXT UNIQUE,supplier_order TEXT UNIQUE,
       created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
       UNIQUE(buyer_hash,request_id)
     );
   `);
 }
 atomic(fn){this.db.exec('BEGIN IMMEDIATE');try{const out=fn();this.db.exec('COMMIT');return out;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 get(id){if(!uuid(id))throw Error('invalid_order_id');const r=this.db.prepare('SELECT * FROM supplier_checkout_157 WHERE id=? AND mode=?').get(id,this.mode);if(!r)throw Error('unknown_order');return r;}
 owned(id,buyerHash){const r=this.get(id);if(!hex(buyerHash)||r.buyer_hash!==buyerHash)throw Error('unknown_order');return r;}
 create(buyerHash,requestId,finalQuote){
   if(!hex(buyerHash)||!uuid(requestId))throw Error('invalid_request_identity');
   const now=this.now(),q=normalizeQuote(finalQuote,now),h=sha(q);
   return this.atomic(()=>{
     const old=this.db.prepare('SELECT * FROM supplier_checkout_157 WHERE buyer_hash=? AND request_id=?').get(buyerHash,requestId);
     if(old){if(old.quote_hash!==h||old.mode!==this.mode)throw Error('idempotency_conflict');return old;}
     const id=randomUUID(),ref='teyza-supplier-'+id;
     this.db.prepare('INSERT INTO supplier_checkout_157(id,buyer_hash,request_id,quote_hash,quote,mode,reference,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,buyerHash,requestId,h,JSON.stringify(q),this.mode,ref,'awaiting_payment',now,now);
     return this.get(id);
   });
 }
 // Call external initialize exactly once after successfully claiming this transition.
 claimInitialize(id,buyerHash){
   return this.atomic(()=>{
     const r=this.owned(id,buyerHash),q=JSON.parse(r.quote);
     if(r.state!=='awaiting_payment'||this.now()>=q.expiresAt)throw Error('initialization_not_allowed');
     this.db.prepare("UPDATE supplier_checkout_157 SET state='initializing',updated_at=? WHERE id=?").run(this.now(),id);
     return {reference:r.reference,amount:q.amountCents,currency:'ZAR',mode:this.mode};
   });
 }
 recordInitialize(id,reply){
   return this.atomic(()=>{
     const r=this.get(id);if(r.state!=='initializing'||reply?.reference!==r.reference)throw Error('unexpected_initialization');
     const url=hostedUrl(reply.authorization_url);
     this.db.prepare("UPDATE supplier_checkout_157 SET state='checkout_open',checkout_url=?,updated_at=? WHERE id=?").run(url,this.now(),id);
     return this.get(id);
   });
 }
 initializeUncertain(id){
   return this.atomic(()=>{const r=this.get(id);if(r.state!=='initializing')throw Error('unexpected_attempt');this.db.prepare("UPDATE supplier_checkout_157 SET state='payment_unknown',updated_at=? WHERE id=?").run(this.now(),id);return this.get(id);});
 }
 // The caller must fetch this object from Paystack's authenticated Verify API,
 // not accept it from a client or unverified webhook.
 recordVerifiedPayment(id,verified){
   return this.atomic(()=>{
     const r=this.get(id),q=JSON.parse(r.quote);
     if(!verified||verified.status!=='success'||verified.reference!==r.reference||verified.currency!=='ZAR'||verified.amount!==q.amountCents||verified.domain!==this.mode)throw Error('payment_not_verified_for_order');
     const tx=providerId(verified.id);
     if(paidStates.has(r.state)){if(r.paystack_tx!==tx)throw Error('transaction_conflict');return r;}
     if(!['initializing','checkout_open','payment_unknown'].includes(r.state))throw Error('unexpected_payment_state');
     const state=this.now()<q.expiresAt?'paid':'paid_review';
     this.db.prepare('UPDATE supplier_checkout_157 SET state=?,paystack_tx=?,updated_at=? WHERE id=?').run(state,tx,this.now(),id);
     return this.get(id);
   });
 }
 // Explicit trusted fresh stock/freight and landed-cost recheck. A paid order
 // with expired/mismatched/unviable evidence is held for refund/manual review.
 claimFulfilment(id,recheck){
   return this.atomic(()=>{
     const r=this.get(id),q=JSON.parse(r.quote),now=this.now();
     if(r.state!=='paid')throw Error('fulfilment_not_allowed');
     const valid=recheck&&recheck.variantId===q.variantId&&recheck.offerFingerprint===q.offerFingerprint&&recheck.addressHash===q.addressHash&&recheck.quantity===1&&Number.isSafeInteger(recheck.stock)&&recheck.stock>=1&&cents(recheck.supplierLandedCents)&&recheck.supplierLandedCents<=q.maxSupplierLandedCents&&recheck.currency==='ZAR'&&Number.isSafeInteger(recheck.expiresAt)&&now<recheck.expiresAt&&recheck.expiresAt<=now+15*60*1000&&now<q.expiresAt;
     this.db.prepare('UPDATE supplier_checkout_157 SET state=?,updated_at=? WHERE id=?').run(valid?'fulfilment_claimed':'paid_review',now,id);
     return {claimed:!!valid,orderId:id};
   });
 }
 recordSupplierOrder(id,providerOrderId){
   return this.atomic(()=>{
     const r=this.get(id);if(r.state!=='fulfilment_claimed'||!text(providerOrderId,128))throw Error('unexpected_supplier_order');
     this.db.prepare("UPDATE supplier_checkout_157 SET state='supplier_order_created',supplier_order=?,updated_at=? WHERE id=?").run(providerOrderId,this.now(),id);
     return this.get(id);
   });
 }
 // Never retry order creation or balance payment blindly after an ambiguous
 // timeout. Reconcile from the provider using order references first.
 fulfilmentUncertain(id){
   return this.atomic(()=>{const r=this.get(id);if(r.state!=='fulfilment_claimed')throw Error('unexpected_attempt');this.db.prepare("UPDATE supplier_checkout_157 SET state='fulfilment_unknown',updated_at=? WHERE id=?").run(this.now(),id);return this.get(id);});
 }
}
module.exports={SupplierCheckoutLedger,normalizeQuote};
