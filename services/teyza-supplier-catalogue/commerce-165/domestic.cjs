'use strict';
const fs = require('node:fs');
const {createHash,randomUUID} = require('node:crypto');
const {address,addressHash} = require('../commerce-160/cart-quote.cjs');
const base='/var/lib/teyza-gadgetgyz-163';
const snapshot=base+'/checkout/stock.json';
const hash=s=>createHash('sha256').update(s).digest('hex');
const idFor=sku=>hash('gadgetgyz-public\0'+sku);
const validAmount=n=>Number.isSafeInteger(n)&&n>0;
const failure=(status=409)=>Object.assign(new Error('Domestic offer unavailable'),{status});
function load(file){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try {
  const st=fs.fstatSync(fd);
  if(!st.isFile()||(st.mode&0o022)||st.size>48*1024*1024)throw failure(503);
  return JSON.parse(fs.readFileSync(fd,'utf8'));
 }finally{fs.closeSync(fd);}
}
// Match the existing authenticated feed's private, already-reviewed records to
// exact published domestic IDs. Never put SKUs or wholesale prices in the app.
function project(feed,review,now=Date.now()){
 const start=Date.parse(feed.generatedAt),end=Date.parse(feed.validUntil);
 if(feed.schema!==1||feed.scope!=='gadgetgyz_domestic_browse'||feed.currency!=='ZAR'||
    !Number.isFinite(start)||!Number.isFinite(end)||start>now||end<=now||end-start>1800000||
    !Array.isArray(feed.entries)||!Array.isArray(review.rows))throw failure(503);
 const approved=new Map(),result=new Map();
 for(const r of review.rows){
  if(r.reason!=='browse_eligible')continue;
  const id=idFor(r.sku);
  if(approved.has(id))throw failure(503);
  approved.set(id,r);
 }
 for(const p of feed.entries){
  const a=approved.get(p.id);
  if(!a||result.has(p.id)||p.source!=='gadgetgyz_domestic_browse'||p.published!==true||
     p.currency!=='ZAR'||a.title!==p.title||a.category!==p.category||p.validUntil!==feed.validUntil||
     !validAmount(p.priceCents)||p.priceCents!==a.referenceRetailCents||
     !validAmount(a.quantity)||a.quantity<10||!validAmount(a.unitCostCents)||
     p.priceCents-a.unitCostCents-Math.ceil(p.priceCents*334/10000)-115<500)throw failure(503);
  result.set(p.id,{id:p.id,sku:a.sku,title:p.title,price:p.priceCents,stock:a.quantity,
   fingerprint:hash(JSON.stringify([p.id,a.sku,p.title,p.priceCents,a.unitCostCents,a.quantity]))});
 }
 if(!result.size||result.size!==approved.size)throw failure(503);
 return {start,end,products:[...result.values()]};
}
function publish(){
 const data=project(load(base+'/public/catalogue.json'),load(base+'/private/review.json'));
 const tmp=snapshot+'.'+randomUUID();
 try{
  fs.writeFileSync(tmp,JSON.stringify(data),{flag:'wx',mode:0o600});
  fs.chmodSync(tmp,0o640);
  fs.renameSync(tmp,snapshot);
 }finally{fs.rmSync(tmp,{force:true});}
 console.log(JSON.stringify({domesticEligible:data.products.length,validUntil:new Date(data.end)}));
}
let cached;
function inventory(){
 const stat=fs.lstatSync(snapshot);
 if(!stat.isFile()||(stat.mode&0o027))throw failure(503);
 if(!cached||cached.ino!==stat.ino||cached.mtime!==stat.mtimeMs){
  const data=load(snapshot);
  const products=new Map(data.products.map(p=>[p.id,p]));
  if(!products.size||products.size!==data.products.length)throw failure(503);
  cached={ino:stat.ino,mtime:stat.mtimeMs,start:data.start,end:data.end,products};
 }
 const now=Date.now();
 if(!(cached.start<=now&&cached.end>now&&cached.end-cached.start<=1800000))throw failure(503);
 return cached;
}
function day(now,workdays){
 const d=new Date(now+7200000);
 while(workdays>0){
  d.setUTCDate(d.getUTCDate()+1);
  if(d.getUTCDay()%6!==0)workdays--;
 }
 return d.toISOString().slice(0,10);
}
function makeQuote({read=inventory,save,rate,clock=Date.now}){
 if(typeof rate!=='function')throw failure(503);
 return async (buyer,request)=>{
  if(buyer?.shopper!==true||!buyer.uid)throw failure(401);
  if(!request||Object.keys(request).length!==3||request.supplierDataConsent!==true||
     !Array.isArray(request.items)||!request.items.length)throw failure(400);
  let dest;
  try{dest=address(request.address);if(!dest.suburb||dest.postalCode==='0000')throw failure(400);}catch{throw failure(400);}
  const now=clock(),state=read(),seen=new Set(),items=[];
  let subtotal=0;
  for(const line of request.items){
   const p=state.products.get(line?.productId);
   if(!p||Object.keys(line).length!==2||seen.has(p.id)||!validAmount(line.quantity)||
      line.quantity>p.stock||!validAmount(p.price)||p.id!==idFor(p.sku))throw failure();
   seen.add(p.id);
   subtotal+=p.price*line.quantity;
   items.push({productId:p.id,provider:'gadgetgyz',sku:p.sku,title:p.title,quantity:line.quantity,
    unitCents:p.price,stock:p.stock,fingerprint:p.fingerprint,manualFulfilmentApproved:true,supplierBalanceApproved:false});
  }
  const delivery=await rate({uid:buyer.uid,dest,items});
  if(!delivery)return {pendingDelivery:true};
  const shippingCents=delivery.cents;
  if(!Number.isSafeInteger(shippingCents)||shippingCents<0||!Number.isFinite(delivery.until))throw failure();
  const total=subtotal+shippingCents,expires=Math.min(now+600000,state.end,delivery.until);
  for(const item of items)item.deliverySource=delivery.source;
  if(!validAmount(total)||!(expires>clock()+15000))throw failure();
  const result={quoteId:randomUUID(),currency:'ZAR',postalCode:dest.postalCode,
   subtotalCents:subtotal,shippingCents,importCents:0,totalCents:total,
   estimatedArrivalFrom:day(now,3),estimatedArrivalTo:day(now,8),expiresAt:new Date(expires).toISOString()};
  if(await save({...result,items,shopperUid:buyer.uid,addressHash:addressHash(dest)})!==result.quoteId)throw failure(503);
  return result;
 };
}
function revalidate(lines,read=inventory){
 const current=read();
 if(!Array.isArray(lines)||!lines.length)throw failure();
 for(const line of lines){
  const p=current.products.get(line.productId);
  if(!p||line.provider!=='gadgetgyz'||p.fingerprint!==line.fingerprint||p.price!==line.unitCents||
    p.sku!==line.sku||!validAmount(line.quantity)||line.quantity>p.stock)throw failure();
 }
}
if(require.main===module)publish();
module.exports={project,inventory,makeQuote,revalidate,idFor};
