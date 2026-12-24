'use strict';
// Own-store product estimates only. Never publish/reuse a cached CJ shipping
// calculation: customer freight must be obtained live for the delivery address.
const {validateGrant}=require('../commerce-160/indicative-estimates.cjs');
const {quotePrice}=require('../commerce-159/pricing.cjs');
const convertUSD=(cents,fxCents)=>Number((BigInt(cents)*BigInt(fxCents)+99n)/100n);
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
// Four visibly branded/marked listings from the reviewed catalogue. Keep
// unpublished until SKU-specific authorisation; do not mutate supplier source.
function needsBrandReview(title){
 return typeof title==='string'&&(/\bphofay\b/i.test(title)||/^Women's Bag, Backpack, Computer Bag For Business Trip Black$/i.test(title)||/^Pet Sleeping Bag Winter Warm Soft Plush Semi Enclosed Cat Nest Sleeping Bag Home Cat And Dog Comfortable Bed Accessories Brown L$/i.test(title)||/^Dental-Implant Stapler Creative Prank Gag Stationery Denture Stapler$/i.test(title));
}
function projectMerchandise(baseline,g,rows,now=Date.now(),manualPolicy=null){
 const grants=validateGrant(g);
 if(!baseline||baseline.schema!==1||baseline.scope!=='public_supplier_catalogue'||baseline.orderable!==false||!Array.isArray(baseline.entries)||!Array.isArray(rows))throw Error('Invalid catalogue baseline');
 const candidates=new Map();
 if(manualPolicy?.schema===1&&manualPolicy.enabled===true&&manualPolicy.mode==='manual_live'&&manualPolicy.resaleAndImageRights===true&&manualPolicy.teyzaCoversImportOverageAndReturns===true&&manualPolicy.automaticSupplierDebits===false&&Date.parse(manualPolicy.expiresAt)>now&&Array.isArray(manualPolicy.offers)){
  for(const m of manualPolicy.offers)if(m.approved===true&&Date.parse(m.expiresAt)>now)candidates.set(m.id,m);
 }
 const previews=(baseline.previewPublicationAllowed===true&&Array.isArray(baseline.previews)?baseline.previews:[]).filter(p=>!needsBrandReview(p.title));
 const byId=new Map(previews.map(p=>[p.id,p])),priced=new Set(baseline.entries.map(p=>p.id)),out=[];
 if(g.enabled)for(const r of rows){
  const e=grants.get(r.key),prev=byId.get(r.key),p=r.data;
  if(!e||!prev||priced.has(r.key)||prev.orderable!==false||prev.source!=='approved_supplier_preview'||prev.published!==true||r.fingerprint!==e.fingerprint||
    ['hold','rejected'].includes(r.review)||p.provider!=='cj'||p.mode!=='live'||p.currency!=='USD'||p.key!==r.key||p.title!==prev.title||p.category!==prev.category||
    !int(p.stockQuantity,10,1e9)||!int(p.unitCostCents,1,100000000))continue;
  const observed=Date.parse(p.observedAt),valid=Math.min(Date.parse(e.expiresAt),Date.parse(prev.validUntil),observed+86400000,now+900000);
  if(!Number.isFinite(observed)||observed>now||!Number.isFinite(valid)||valid<=now)continue;
  let q;try{q=quotePrice({unitCostCents:convertUSD(p.unitCostCents,g.fxCents),quantity:1,shippingCents:0,importCents:0,marginBps:g.marginBps,paymentFeeBps:g.paymentFeeBps,fixedFeeCents:g.fixedFeeCents});}catch{continue;}
  if(q.totalCents>10000000)continue;
  out.push({id:r.key,parentGroup:e.parentGroup,title:prev.title,category:prev.category,imageUrl:prev.imageUrl,source:'supplier_merchandise_preview',
   published:true,orderable:false,checkoutCandidate:candidates.get(r.key)?.fingerprint===r.fingerprint,currency:'ZAR',priceCents:q.totalCents,quantity:1,
   priceScope:'item_only_delivery_live',validUntil:new Date(valid).toISOString()});
 }
 // Old clients fall back to unpriced approved previews; no stale freight
 // payload is emitted in the updated format.
 const next={...baseline,previews,previewPublicationAllowed:previews.length>0};
 if(!previews.length)delete next.previews;
 delete next.indicativeOffers;delete next.indicativePublicationAllowed;
 if(out.length){next.merchandisePublicationAllowed=true;next.merchandiseOffers=out;}
 return next;
}
module.exports={projectMerchandise,needsBrandReview};
