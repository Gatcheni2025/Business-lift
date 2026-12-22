'use strict';
// Private, advisory qualification only. Never publishes, changes stock, or approves a supplier.
const fs=require('node:fs');
const M=require('./manager.cjs');
const DEFAULT=Object.freeze({minStock:10,localMaxDays:5,internationalMaxDays:21,maxShippingShareBps:7000,minContributionCents:1000,defaultMarkupBps:2500,supplierMarkup:{},categoryMarkup:{},productMarkup:{}});
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const plain=x=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
function rules(raw={}){
 if(!plain(raw)||Object.keys(raw).some(k=>!Object.hasOwn(DEFAULT,k)))throw Error('Invalid qualification policy');
 const p={...DEFAULT,...raw};
 for(const [key,min,max] of [['minStock',1,1000000],['localMaxDays',1,90],['internationalMaxDays',1,120],['maxShippingShareBps',0,10000],['minContributionCents',0,100000000],['defaultMarkupBps',0,10000]])if(!int(p[key],min,max))throw Error('Invalid qualification threshold');
 for(const k of ['supplierMarkup','categoryMarkup','productMarkup']){
  if(!plain(p[k])||Object.keys(p[k]).length>1000)throw Error('Invalid markup rules');
  for(const [name,v] of Object.entries(p[k])){
   if(!name.length||name.length>200||['__proto__','constructor','prototype'].includes(name)||!int(v,0,10000)||(k==='productMarkup'&&!/^[a-f0-9]{64}$/.test(name)))throw Error('Invalid markup override');
  }
 }
 return p;
}
function load(file){
 if(!file)return rules();
 const st=fs.lstatSync(file);
 if(!st.isFile()||st.uid!==0||(st.mode&0o022)||st.size>128000)throw Error('Unsafe qualification policy');
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const actual=fs.fstatSync(fd);if(actual.uid!==0||(actual.mode&0o022)||actual.size>128000||!actual.isFile())throw Error('Unsafe qualification policy');return rules(JSON.parse(fs.readFileSync(fd,'utf8')));}finally{fs.closeSync(fd);}
}
function markup(p,policy){
 for(const [map,key] of [[policy.productMarkup,p.key],[policy.categoryMarkup,p.category],[policy.supplierMarkup,p.provider]])if(Object.hasOwn(map,key))return map[key];
 return policy.defaultMarkupBps;
}
function benchmark(p,raw,now=Date.now()){
 if(raw===undefined||raw===null)return null;
 if(!plain(raw)||!int(raw.priceCents,1,1000000000)||typeof raw.reference!=='string'||raw.reference.trim().length<3||raw.reference.length>300||
 !/^\d{4}$/.test(raw.postalCode)||raw.postalCode!==p.shipping?.postalCode||raw.sameVariantAndDelivered===false||raw.sameVariantAndDelivered!==true||
 typeof raw.observedAt!=='string'||!M.isFresh(raw.observedAt,now))throw Error('Invalid benchmark evidence');
 return {priceCents:raw.priceCents,reference:raw.reference.trim(),postalCode:raw.postalCode,observedAt:raw.observedAt,sameVariantAndDelivered:true};
}
function evaluate(p,price,policy=rules(),now=Date.now()){
 const blockers=[],warnings=[];
 if(p.mode==='sandbox')blockers.push('sandbox_source');
 if(!M.isFresh(p.observedAt,now))blockers.push('stale_stock');
 if(!p.shipping||!M.isFresh(p.shipping.quotedAt,now)||!int(p.shipping.maximumDays,1,365))blockers.push('shipping_unconfirmed_or_stale');
 if(!int(p.stockQuantity,1,1e9))blockers.push('stock_unavailable');
 else if(p.stockQuantity<policy.minStock)warnings.push('low_stock');
 let shippingShareBps=null;
 if(p.shipping&&int(p.shipping.costCents,0,1e11)&&int(p.unitCostCents,1,1e11)){
  shippingShareBps=Math.ceil(p.shipping.costCents/(p.shipping.costCents+p.unitCostCents)*10000);
  if(shippingShareBps>policy.maxShippingShareBps)warnings.push('shipping_cost_high');
 }
 const targetDays=p.currency==='USD'?policy.internationalMaxDays:policy.localMaxDays;
 if(p.shipping?.maximumDays>targetDays)warnings.push('delivery_above_target');
 let contributionCents=null,competitive=null;
 if(!price||!M.isFresh(price.pricedAt,now)||!int(price.retailCents,1,Number.MAX_SAFE_INTEGER)||!int(price.landedCents,1,Number.MAX_SAFE_INTEGER)||!int(price.paymentFeeBps,0,9999)||!int(price.fixedFeeCents,0,Number.MAX_SAFE_INTEGER))warnings.push('confirmed_pricing_required');
 else{
  const fee=Number((BigInt(price.retailCents)*BigInt(price.paymentFeeBps)+9999n)/10000n)+price.fixedFeeCents;
  contributionCents=price.retailCents-price.landedCents-fee;
  if(contributionCents<policy.minContributionCents)warnings.push('contribution_below_target');
  if(price.markupBps!==markup(p,policy))warnings.push('markup_differs_from_suggestion');
  let b=null;try{b=benchmark(p,price.benchmark,now);}catch{/* stale or mismatched benchmark */}
  if(!b)warnings.push('comparable_market_price_required');
  else{competitive=price.retailCents<=b.priceCents;if(!competitive)warnings.push('above_comparable_market_price');}
 }
 return {state:blockers.length?'not_suitable':warnings.length?'needs_review':'recommended',blockers,warnings,suggestedMarkupBps:markup(p,policy),shippingShareBps,contributionCents,competitive,deliveryTargetDays:targetDays,publicationAllowed:false,orderable:false};
}
module.exports={rules,load,markup,evaluate,benchmark};
