'use strict';
const fs=require('node:fs'),M=require('./manager.cjs'),Q=require('./qualification.cjs'),C=require('./commercial.cjs'),S=require('./service-providers.cjs');
const int=n=>Number.isSafeInteger(n)&&n>=0;
const keys=['verified_orders','verified_gross_cents','merchandise_cents','delivery_cents','locked_platform_cents','recorded_refunded_cents','unchecked_orders','stale_reconciliations','settlement_verified_orders','refund_related_orders'];
function normalize(a,now=Date.now()){
 if(a?.schema!==1||a.source!=='existing_live_order_ledger_read_only'||a.livePolicyChanged!==false||a.payoutsEnabledByProjection!==false||typeof a.observedAt!=='string'||!Number.isFinite(Date.parse(a.observedAt))||Date.parse(a.observedAt)>now+30000||now-Date.parse(a.observedAt)>20*60000||!Array.isArray(a.policy)||a.policy.length>1||!Array.isArray(a.sellerRates)||a.sellerRates.length>10000||!a.orders||keys.some(k=>!int(a.orders[k])))return null;
 const rate=(x,k)=>x&&int(x[k])&&x[k]<10000&&['account','subaccount'].includes(x[k==='commissionBps'?'feeBearer':'fee_bearer']);
 if(a.policy.some(x=>!rate(x,'commissionBps'))||a.sellerRates.some(x=>!rate(x,'commission_bps')||!int(x.consented)||!int(x.ready)||x.ready>x.consented))return null;
 const o=a.orders;if(o.merchandise_cents+o.delivery_cents!==o.verified_gross_cents||o.recorded_refunded_cents>o.verified_gross_cents||o.locked_platform_cents>o.verified_gross_cents||['unchecked_orders','stale_reconciliations','settlement_verified_orders','refund_related_orders'].some(k=>o[k]>o.verified_orders))return null;
 return {state:'available',observedAt:a.observedAt,policy:a.policy.map(x=>({commissionBps:x.commissionBps,feeBearer:x.feeBearer})),sellerRates:a.sellerRates.map(x=>({commissionBps:x.commission_bps,feeBearer:x.fee_bearer,consented:x.consented,ready:x.ready})),orders:Object.fromEntries(keys.map(k=>[k,o[k]]))};
}
function read(path='/var/lib/teyza-finance-projection-150/finance.json'){
 try{const fd=fs.openSync(path,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{const s=fs.fstatSync(fd);if(!s.isFile()||s.uid!==0||(s.mode&0o027)!==0||s.size>1048576)return null;return normalize(JSON.parse(fs.readFileSync(fd,'utf8')));}finally{fs.closeSync(fd);}}catch{return null;}
}
function report(db,existing,finance=read(),provider=S.read()){
 const current=C.current(db,existing),policy=C.qualification(db,existing);
 const count={total:0,prepared:0,qualified:0,stale:0};for(const r of db.prepare('SELECT data,review,price FROM products').iterate()){
  const p=JSON.parse(r.data);if(p.mode==='sandbox')continue;count.total++;if(!M.isFresh(p.observedAt))count.stale++;
  if(r.review==='prepared'){count.prepared++;if(Q.evaluate(p,r.price?JSON.parse(r.price):null,policy).state==='recommended')count.qualified++;}
 }
 return {publicationAllowed:false,orderable:false,liveCollectionEnabled:false,products:count,
 services:{state:provider?'available':'unavailable',eligible:provider?.entries.length??null,privateDrafts:db.prepare('SELECT count(*) n FROM service_offer_drafts').get().n},
 finance:finance??{state:'unavailable'},proposal:{revision:current.revision,sellerCommissionBps:current.policy.sellerCommissionBps,serviceCommissionBps:current.policy.serviceCommissionBps,matchingActiveSellerPolicy:finance?.policy.some(p=>p.commissionBps===current.policy.sellerCommissionBps&&p.feeBearer==='account')??null},
 blockers:['supplier_resale_and_image_rights','verified_address_specific_fulfilment','public_checkout_and_return_flow','service_owner_consent_and_booking','seller_terms_and_provider_configuration','merchant_center_eligible_page_and_feed']};
}
module.exports={normalize,read,report};
