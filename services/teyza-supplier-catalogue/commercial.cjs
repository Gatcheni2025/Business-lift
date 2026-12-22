'use strict';
// Private policy revisions and settlement estimates. Not a payment ledger or provider adapter.
const Q=require('./qualification.cjs');
const int=(x,min=0,max=1000000000)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const fail=()=>{throw Error('Invalid commercial policy or stale revision');};
const defaults=Object.freeze({defaultMarkupBps:2500,sellerCommissionBps:1000,serviceCommissionBps:800,paymentFeeBps:334,fixedFeeCents:115,supplierMarkup:{},categoryMarkup:{},productMarkup:{}});
const keys=Object.keys(defaults);
function validate(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==keys.length||keys.some(k=>!Object.hasOwn(raw,k)))fail();
 for(const k of ['defaultMarkupBps','sellerCommissionBps','serviceCommissionBps','paymentFeeBps','fixedFeeCents']){
  const max=k==='defaultMarkupBps'?10000:k==='fixedFeeCents'?100000: k==='paymentFeeBps'?9999:5000;if(!int(raw[k],0,max))fail();
 }
 const qualified=Q.rules({defaultMarkupBps:raw.defaultMarkupBps,supplierMarkup:raw.supplierMarkup,categoryMarkup:raw.categoryMarkup,productMarkup:raw.productMarkup});
 return {...Object.fromEntries(keys.slice(0,5).map(k=>[k,raw[k]])),supplierMarkup:qualified.supplierMarkup,categoryMarkup:qualified.categoryMarkup,productMarkup:qualified.productMarkup};
}
function init(db){db.exec(`CREATE TABLE IF NOT EXISTS commercial_policy_revisions (revision INTEGER PRIMARY KEY, saved_at TEXT NOT NULL, actor TEXT NOT NULL, data TEXT NOT NULL, reason TEXT NOT NULL)`);}
function current(db,existing=Q.rules()){
 const row=db.prepare('SELECT revision,saved_at,data FROM commercial_policy_revisions ORDER BY revision DESC LIMIT 1').get();
 if(row)return {revision:row.revision,savedAt:row.saved_at,policy:validate(JSON.parse(row.data)),liveCollectionEnabled:false};
 const policy=validate({...defaults,defaultMarkupBps:existing.defaultMarkupBps,supplierMarkup:existing.supplierMarkup,categoryMarkup:existing.categoryMarkup,productMarkup:existing.productMarkup});
 return {revision:0,savedAt:null,policy,liveCollectionEnabled:false};
}
function save(db,actor,input,existing){
 if(!/^[a-f0-9]{64}$/.test(actor)||!int(input?.expectedRevision)||input.confirm!==true||typeof input.reason!=='string'||input.reason.trim().length<3||input.reason.length>300)fail();
 const policy=validate(input.policy);
 db.exec('BEGIN IMMEDIATE');
 try{const old=current(db,existing);if(old.revision!==input.expectedRevision)fail();
  db.prepare('INSERT INTO commercial_policy_revisions VALUES(?,?,?,?,?)').run(old.revision+1,new Date().toISOString(),actor,JSON.stringify(policy),input.reason.trim());
  db.exec('COMMIT');return current(db,existing);
 }catch(e){db.exec('ROLLBACK');throw e;}
}
function qualification(db,existing){const {policy}=current(db,existing);return Q.rules({...existing,defaultMarkupBps:policy.defaultMarkupBps,supplierMarkup:policy.supplierMarkup,categoryMarkup:policy.categoryMarkup,productMarkup:policy.productMarkup});}
function history(db){return db.prepare('SELECT revision,saved_at,reason,data FROM commercial_policy_revisions ORDER BY revision DESC LIMIT 20').all().map(r=>({revision:r.revision,savedAt:r.saved_at,reason:r.reason,policy:validate(JSON.parse(r.data))}));}
const ceil=(a,b)=>Number((BigInt(a)*BigInt(b)+9999n)/10000n);
const floor=(a,b)=>Number(BigInt(a)*BigInt(b)/10000n);
function estimate(state,input){
 const p=state.policy;
 // Separate product and delivery; cash/unknown payment is not accepted as a settled transaction.
 if(!['direct','seller','service'].includes(input?.kind)||!int(input.amountCents,1)||!int(input.deliveryCents)||!int(input.refundedCents)||input.refundedCents>input.amountCents||!int(input.deliveryRefundedCents)||input.deliveryRefundedCents>input.deliveryCents)fail();
 const amount=input.amountCents,delivery=input.deliveryCents;
 if(input.kind==='direct'){
  if(input.deliveryRefundedCents||input.refundedCents)fail();
  const rate=Q.markup({key:input.productKey,category:input.category,provider:input.supplier},p);
  const markup=ceil(amount,rate),landed=amount+delivery,base=landed+ceil(landed,rate);
  // amount is landed product cost before delivery; both included in markup.
  const customer=Number((BigInt(base+p.fixedFeeCents)*10000n+BigInt(9999-p.paymentFeeBps))/BigInt(10000-p.paymentFeeBps));
  const fee=ceil(customer,p.paymentFeeBps)+p.fixedFeeCents;
  return {kind:'direct',revision:state.revision,rateBps:rate,landedCents:landed,markupCents:base-landed,customerCents:customer,paymentFeeEstimateCents:fee,contributionEstimateCents:customer-landed-fee,liveCollectionEnabled:false};
 }
 const rate=input.kind==='seller'?p.sellerCommissionBps:p.serviceCommissionBps;
 const originalCommission=floor(amount,rate),remaining=amount-input.refundedCents,commission=floor(remaining,rate),deliveryRemaining=delivery-input.deliveryRefundedCents;
 const fee=ceil(amount+delivery,p.paymentFeeBps)+p.fixedFeeCents;
 // Retain original fee estimate on refunds; actual processor reconciliation required.
 return {kind:input.kind,revision:state.revision,rateBps:rate,customerCents:amount+delivery,refundedCents:input.refundedCents+input.deliveryRefundedCents,commissionCents:commission,commissionReversalCents:originalCommission-commission,sellerSettlementEstimateCents:remaining-commission+deliveryRemaining,paymentFeeEstimateCents:fee,contributionEstimateCents:commission-fee,liveCollectionEnabled:false};
}
module.exports={defaults,init,current,save,validate,qualification,history,estimate};
