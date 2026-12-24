'use strict';
// The connection uses the restricted supplier role, never a general commerce
// role. SQL function names are fixed here, all user data is bound parameters.
function createPgLedger(db){
 if(typeof db?.query!=='function')throw Error('Database connection required');
 const result=async(sql,args)=>((await db.query(sql,args)).rows[0]||{}).result;
 return {
  readSettings:async()=>{
   const r=(await db.query('SELECT checkout_enabled,live_payments_enabled,fulfilment_enabled FROM teyza_supplier_commerce.settings WHERE id=1')).rows[0];
   return {checkoutEnabled:r?.checkout_enabled===true,livePaymentsEnabled:r?.live_payments_enabled===true,fulfilmentEnabled:r?.fulfilment_enabled===true};
  },
  save:q=>result('SELECT teyza_supplier_commerce.save_cart_quote($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12) AS result',
   [q.quoteId,q.shopperUid,q.postalCode,q.addressHash,JSON.stringify(q.items),q.subtotalCents,q.shippingCents,q.importCents,q.totalCents,q.estimatedArrivalFrom,q.estimatedArrivalTo,q.expiresAt]),
  claim:p=>result('SELECT teyza_supplier_commerce.claim_order_payment($1,$2,$3,$4,$5::jsonb,$6,$7) AS result',[p.uid,p.quoteId,p.requestId,p.addressHash,JSON.stringify(p.address),p.email,p.mode]),
  state:(uid,ref,mode)=>result('SELECT teyza_supplier_commerce.payment_state($1,$2,$3) AS result',[uid,ref,mode]),
  recordCheckout:(ref,mode,url)=>result('SELECT teyza_supplier_commerce.record_checkout($1,$2,$3) AS result',[ref,mode,url]),
  recordVerified:p=>result('SELECT teyza_supplier_commerce.record_verified_payment($1,$2,$3,$4,$5) AS result',[p.reference,p.domain,p.amount,p.currency,p.id]),
  queueEvent:e=>result('SELECT teyza_supplier_commerce.queue_payment_event($1,$2,$3,$4) AS result',[e.dedupeKey,e.reference,e.mode,e.transactionId]),
  completeEvent:e=>result('SELECT teyza_supplier_commerce.complete_payment_event($1,$2,$3,$4) AS result',[e.dedupeKey,e.reference,e.mode,e.transactionId]),
 };
}
module.exports={createPgLedger};
