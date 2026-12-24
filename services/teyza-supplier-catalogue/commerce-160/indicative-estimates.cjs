'use strict';
// Browse-only planning prices, deliberately separate from approved paid offers.
// The public projection must never substitute these estimates for checkout totals.
const {quotePrice}=require('../commerce-159/pricing.cjs');
function convertUSD(cents,fxCents){return Number((BigInt(cents)*BigInt(fxCents)+99n)/100n);}
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
function validateGrant(g){
 if(!exact(g,['schema','enabled','fxCents','paymentFeeBps','fixedFeeCents','marginBps','importPending','entries'])||
  g.schema!==1||typeof g.enabled!=='boolean'||!int(g.fxCents,1,100000)||!int(g.paymentFeeBps,0,1000)||
  !int(g.fixedFeeCents,0,10000)||g.marginBps!==2500||g.importPending!==true||!Array.isArray(g.entries)||g.entries.length>100)throw Error('Invalid estimate grant');
 const byKey=new Map();
 for(const e of g.entries){
  if(!exact(e,['key','fingerprint','parentGroup','expiresAt'])||!hex(e.key)||!hex(e.fingerprint)||!hex(e.parentGroup)||
   typeof e.expiresAt!=='string'||!Number.isFinite(Date.parse(e.expiresAt))||byKey.has(e.key))throw Error('Invalid estimate approval');
  byKey.set(e.key,e);
 }
 return byKey;
}
function projectEstimates(baseline,g,rows,now=Date.now()){
 const grants=validateGrant(g);
 if(!baseline||baseline.schema!==1||baseline.scope!=='public_supplier_catalogue'||baseline.orderable!==false||!Array.isArray(baseline.entries)||
    !Array.isArray(rows))throw Error('Invalid baseline');
 if(!g.enabled)return [];
 const previews=baseline.previewPublicationAllowed===true&&Array.isArray(baseline.previews)?baseline.previews:[];
 const approved=new Map(previews.map(x=>[x.id,x])),priced=new Set(baseline.entries.map(x=>x.id)),out=[];
 for(const r of rows){
  const p=r.data,e=grants.get(r.key),prev=approved.get(r.key);
  if(!e||!prev||priced.has(r.key)||prev.orderable!==false||prev.source!=='approved_supplier_preview'||prev.published!==true||
    r.fingerprint!==e.fingerprint||['hold','rejected'].includes(r.review)||p.provider!=='cj'||p.mode!=='live'||p.currency!=='USD'||
    p.key!==r.key||p.title!==prev.title||p.category!==prev.category||!int(p.stockQuantity,10,1e9)||
    !int(p.unitCostCents,1,100000000)||!p.shipping||p.shipping.currency!=='USD'||p.shipping.country!=='ZA'||p.shipping.quantity!==1||
    !/^\d{4}$/.test(p.shipping.postalCode)||!int(p.shipping.costCents,0,100000000)||!int(p.shipping.maximumDays,1,21)||
    typeof p.shipping.estimatedDays!=='string'||!/^\d{1,3}(?:\s*-\s*\d{1,3})?$/.test(p.shipping.estimatedDays))continue;
  const times=[p.observedAt,p.shipping.quotedAt].map(Date.parse);
  if(times.some(t=>!Number.isFinite(t)||t>now||now-t>=86400000))continue;
  const valid=Math.min(Date.parse(e.expiresAt),Date.parse(prev.validUntil),...times.map(t=>t+86400000),now+900000);
  if(!Number.isFinite(valid)||valid<=now)continue;
  let quote;try{quote=quotePrice({unitCostCents:convertUSD(p.unitCostCents,g.fxCents),quantity:1,shippingCents:convertUSD(p.shipping.costCents,g.fxCents),importCents:0,marginBps:g.marginBps,paymentFeeBps:g.paymentFeeBps,fixedFeeCents:g.fixedFeeCents});}catch{continue;}
  if(quote.totalCents>10000000)continue;
  out.push({id:r.key,parentGroup:e.parentGroup,title:prev.title,category:prev.category,imageUrl:prev.imageUrl,
   source:'indicative_supplier',published:true,orderable:false,currency:'ZAR',priceCents:quote.subtotalCents,
   freightCents:quote.shippingCents,totalBeforeImportCents:quote.totalCents,quantity:1,
   postalCode:p.shipping.postalCode,transitDays:p.shipping.estimatedDays.replace(/\s+/g,''),
   importPending:true,priceScope:'excludes_import_costs',validUntil:new Date(valid).toISOString()});
 }
 return out;
}
module.exports={validateGrant,projectEstimates};
