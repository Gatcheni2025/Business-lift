'use strict';
// Private read-only decision report; a candidate is not a publication grant.
// One independently verified CJ parent per counted product. No live writes.
const {quotePrice}=require('./pricing.cjs');
const {convertUSD}=require('./checkout-quote.cjs');
const {retailCategory}=require('../catalogue.cjs');
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const str=(s,max=300)=>typeof s==='string'&&s.trim().length>0&&s.length<=max;
const fresh=(s,now)=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&Date.parse(s)<=now&&now-Date.parse(s)<86400000;
const bound=(x,p)=>x?.vendorId===p.vendorId&&x?.fingerprint===p.fingerprint;
const evidenceRef=s=>str(s,300)&&!/^test|^dummy|^placeholder|^example/i.test(s.trim());

function assess(p,e,now=Date.now()){
 const rejected=reason=>({eligible:false,reason});
 if(!p||p.provider!=='cj'||p.mode!=='live'||p.currency!=='USD'||!str(p.vendorId,200)||
   !str(p.title)||!str(p.category,500)||!retailCategory(p.category+' '+p.title)||
   !/^[a-f0-9]{64}$/.test(p.fingerprint||'')||!int(p.unitCostCents,1,100000000)||
   /\b(dummy|test product|example listing|mockup)\b/i.test(p.title))return rejected('invalid_or_excluded_product');
 if(!fresh(p.observedAt,now)||!int(p.stockQuantity,10,1000000000))return rejected('fresh_stock_below_threshold_or_unknown');
 const s=p.shipping;
 if(!s||s.currency!=='USD'||s.country!=='ZA'||s.quantity!==1||
   !/^\d{4}$/.test(s.postalCode)||!fresh(s.quotedAt,now)||
   !int(s.costCents,0,100000000)||!int(s.maximumDays,1,21))return rejected('fresh_scoped_shipping_required');
 if(!bound(e,p)||!str(e.parentId,200)||e.parentVerified!==true||
   !fresh(e.parentObservedAt,now)||!evidenceRef(e.parentEvidence))return rejected('exact_parent_identity_required');
 if(!evidenceRef(e.resaleEvidence)||!evidenceRef(e.imageRightsEvidence)||
   !evidenceRef(e.returnsEvidence)||!evidenceRef(e.importCostEvidence))return rejected('rights_returns_or_import_evidence_required');
 if(e.policyConfirmed!==true||!fresh(e.costsObservedAt,now)||
   !int(e.fxCents,1,100000)||!int(e.importCents,0,100000000)||
   !int(e.paymentFeeBps,0,1000)||!int(e.fixedFeeCents,0,10000)||
   !int(e.processingMinDays,0,20)||!int(e.processingMaxDays,e.processingMinDays,20))return rejected('confirmed_landed_cost_and_processing_required');
 if(s.maximumDays+e.processingMaxDays>21)return rejected('delivery_exceeds_21_days');
 const b=e.benchmark;
 if(!b||b.sameVariantAndDelivered!==true||b.postalCode!==s.postalCode||
   !fresh(b.observedAt,now)||!int(b.priceCents,1,10000000)||
   !evidenceRef(b.reference))return rejected('comparable_sa_delivered_price_required');
 let price;
 try{price=quotePrice({unitCostCents:convertUSD(p.unitCostCents,e.fxCents),quantity:1,
   shippingCents:convertUSD(s.costCents,e.fxCents),importCents:e.importCents,marginBps:2500,
   paymentFeeBps:e.paymentFeeBps,fixedFeeCents:e.fixedFeeCents});}catch{return rejected('invalid_landed_price');}
 if(price.totalCents>10000000||price.totalCents>b.priceCents)return rejected('above_comparable_sa_total');
 if(price.marginBps<2500)return rejected('margin_below_25_percent');
 // High freight share alone is not a blocker; compare the actual delivered total.
 return {eligible:true,parentId:e.parentId,vendorId:p.vendorId,title:p.title,category:p.category,
   fingerprint:p.fingerprint,postalCode:s.postalCode,stock:p.stockQuantity,
   totalCents:price.totalCents,landedCents:price.landedCents,contributionCents:price.contributionCents,
   marginBps:price.marginBps,benchmarkCents:b.priceCents,deliveryMaximumDays:s.maximumDays+e.processingMaxDays,
   savingCents:b.priceCents-price.totalCents};
}
function shortlist(products,evidence,{now=Date.now(),target=50}={}){
 if(!Array.isArray(products)||products.length>20000||!Array.isArray(evidence)||
   evidence.length>20000||!int(target,1,50))throw Error('Invalid shortlist input');
 const refs=new Map();
 for(const e of evidence){if(!str(e?.vendorId,200)||refs.has(e.vendorId))throw Error('Duplicate or invalid evidence');refs.set(e.vendorId,e);}
 const variants=new Set(),counts={},passed=[];
 for(const p of products){
  if(!str(p?.vendorId,200)||variants.has(p.vendorId))throw Error('Duplicate or invalid candidate');
  variants.add(p.vendorId);const result=assess(p,refs.get(p.vendorId),now);
  if(result.eligible)passed.push(result); else counts[result.reason]=(counts[result.reason]||0)+1;
 }
 passed.sort((a,b)=>b.savingCents-a.savingCents||b.contributionCents-a.contributionCents||
   a.deliveryMaximumDays-b.deliveryMaximumDays||b.stock-a.stock||a.vendorId.localeCompare(b.vendorId));
 const parents=new Set(),unique=[];
 for(const row of passed){if(parents.has(row.parentId))continue;parents.add(row.parentId);unique.push(row);}
 return {candidateVariants:products.length,qualifiedVariants:passed.length,qualifiedDistinctParents:unique.length,
  target,shortfall:Math.max(0,target-unique.length),rejectionCounts:counts,selected:unique.slice(0,target),
  publicationAllowed:false,orderable:false};
}
module.exports={assess,shortlist};
