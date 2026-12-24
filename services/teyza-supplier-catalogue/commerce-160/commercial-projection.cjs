'use strict';
// A separate explicitly evidence-bound priced catalogue. This function never
// writes approvals, charges a shopper, submits a supplier order, or enables
// actual checkout. Existing previews may be merged by the authorised publisher.
const {assess,shortlist}=require('../commerce-159/commercial-shortlist.cjs');
const {quotePrice}=require('../commerce-159/pricing.cjs');
const {convertUSD}=require('../commerce-159/checkout-quote.cjs');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const image=v=>typeof v==='string'&&/^[a-f0-9]{64}\.(jpg|jpeg|png|webp)$/.test(v);
const date=(now,days)=>{const a=new Date(now);a.setUTCDate(a.getUTCDate()+days);return a.toISOString().slice(0,10);};
function validExpiry(p,e,now){
 const expires=Date.parse(e?.expiresAt),times=[p.observedAt,p.shipping?.quotedAt,e?.parentObservedAt,e?.costsObservedAt,e?.benchmark?.observedAt].map(s=>Date.parse(s));
 if(!hex(p.key)||!image(e?.imageFile)||!Number.isFinite(expires)||expires<=now||times.some(t=>!Number.isFinite(t)||t>now||now-t>=86400000))return null;
 return Math.min(expires,...times.map(t=>t+86400000),now+900000);
}
function project({products,evidence,enabled=false,imageExists,now=Date.now(),target=50}){
 const result={schema:1,scope:'public_supplier_catalogue',generatedAt:new Date(now).toISOString(),publicationAllowed:false,orderable:false,entries:[]};
 if(!enabled)return result;
 if(typeof imageExists!=='function'||!Array.isArray(evidence)||!Array.isArray(products))throw Error('Trusted commercial publication data required');
 const grants=new Map();for(const e of evidence){if(grants.has(e?.vendorId)||!e?.vendorId)throw Error('Invalid duplicate evidence');grants.set(e.vendorId,e);}
 // First exclude expired grants, missing approved image files and held/rejected
 // rows; otherwise a rejected variant could crowd out another valid parent.
 const eligible=products.filter(p=>!['hold','rejected'].includes(p.review)&&validExpiry(p,grants.get(p.vendorId),now)&&imageExists(grants.get(p.vendorId).imageFile));
 const ranked=shortlist(eligible,evidence,{now,target});
 const byVariant=new Map(eligible.map(p=>[p.vendorId,p]));
 for(const row of ranked.selected){
  const p=byVariant.get(row.vendorId),e=grants.get(row.vendorId),s=p.shipping;
  const transit=typeof s.estimatedDays==='string'&&s.estimatedDays.match(/^(\d{1,3})(?:\s*-\s*(\d{1,3}))?$/);
  if(!transit)continue;
  const min=+transit[1]+e.processingMinDays,max=+(transit[2]??transit[1])+e.processingMaxDays;
  if(min<1||min>max||max!==row.deliveryMaximumDays||max>21)continue;
  const q=quotePrice({unitCostCents:convertUSD(p.unitCostCents,e.fxCents),quantity:1,
    shippingCents:convertUSD(s.costCents,e.fxCents),importCents:e.importCents,marginBps:2500,
    paymentFeeBps:e.paymentFeeBps,fixedFeeCents:e.fixedFeeCents});
  if(q.totalCents!==row.totalCents)continue;
  result.entries.push({id:p.key,title:p.title,category:p.category,source:'approved_supplier',
    imageUrl:'https://teyza.co.za/supplier-catalogue-images/'+e.imageFile,
    currency:'ZAR',priceCents:q.subtotalCents,deliveryCents:q.shippingCents+q.importCents,totalCents:q.totalCents,
    postalCode:s.postalCode,estimatedDays:min===max?String(min):min+'-'+max,
    estimatedArrivalFrom:date(now,min),estimatedArrivalTo:date(now,max),
    validUntil:new Date(validExpiry(p,e,now)).toISOString(),quantity:1,published:true,orderable:false});
 }
 result.publicationAllowed=result.entries.length>0;return result;
}
function makeOfferResolver({readProducts,readEvidence,imageExists,clock=Date.now}){
 if(typeof readProducts!=='function'||typeof readEvidence!=='function'||typeof imageExists!=='function')throw Error('Trusted catalogue dependencies required');
 return async(id,address,quantity)=>{
  // Initial approved offer is scoped to one variant/one unit/postcode.
  // Reject larger quantities until matching delivered-price/import-cost
  // evidence and packaging specs exist; never generalize the benchmark.
  if(quantity!==1)return null;
  const products=await readProducts(),policy=await readEvidence(),now=clock();
  const projection=project({products,evidence:policy.offers,enabled:policy.enabled===true,imageExists,now});
  const published=projection.entries.find(x=>x.id===id&&x.postalCode===address.postalCode);
  if(!published)return null;
  const p=products.find(x=>x.key===id),e=policy.offers.find(x=>x.vendorId===p.vendorId);
  if(!assess(p,e,now).eligible||!e.logistics||e.logistics.confirmed!==true)return null;
  return {product:{id:p.key,provider:'cj',approved:true,vendorId:p.vendorId,sku:p.sku,parentId:e.parentId,currency:p.currency,unitCostCents:p.unitCostCents,title:p.title},
   fingerprint:p.fingerprint,validUntil:Date.parse(published.validUntil),competitiveTotalCeilingCents:e.benchmark.priceCents,
   policy:{confirmed:e.policyConfirmed,fxCents:e.fxCents,importCents:e.importCents,paymentFeeBps:e.paymentFeeBps,fixedFeeCents:e.fixedFeeCents,
     processingMinDays:e.processingMinDays,processingMaxDays:e.processingMaxDays,logistics:e.logistics,importCostTreatmentConfirmed:e.importCostTreatmentConfirmed,
     cjIncludedTaxUsdCents:e.cjIncludedTaxUsdCents,cjIncludedClearanceUsdCents:e.cjIncludedClearanceUsdCents,cjIncludedTariffUsdCents:e.cjIncludedTariffUsdCents,
     paidResaleConfirmed:e.paidResaleConfirmed===true,importAndReturnsConfirmed:e.importAndReturnsConfirmed===true,supplierBalanceApproved:e.supplierBalanceApproved===true,maxSupplierCnyCents:e.maxSupplierCnyCents,usdToCnyMicros:e.usdToCnyMicros}};
 };
}
module.exports={project,makeOfferResolver};
