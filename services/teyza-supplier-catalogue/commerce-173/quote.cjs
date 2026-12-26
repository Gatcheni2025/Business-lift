'use strict';
const fs=require('node:fs'),{randomUUID,createHash}=require('node:crypto');
const {address,addressHash}=require('../commerce-160/cart-quote.cjs');
const {inventory,idFor}=require('../commerce-165/domestic.cjs');
const PRICE_FILE='/var/lib/teyza-margin170/prices.json';
const fail=(status=409)=>Object.assign(Error('Verified supplier quote unavailable'),{status});
const integer=(n,min=1,max=10000000)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const publicId=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const exact=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
function readPriceFile(){
 const fd=fs.openSync(PRICE_FILE,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const stat=fs.fstatSync(fd);if(!stat.isFile()||stat.mode&0o022||stat.size>3000000)throw fail(503);
 return JSON.parse(fs.readFileSync(fd,'utf8'));}catch{throw fail(503);}finally{fs.closeSync(fd);}
}
function parseApprovals(raw,now){
 if(!exact(raw,['schema','currency','generatedAt','validUntil','entries'])||raw.schema!==170||raw.currency!=='ZAR'||!Array.isArray(raw.entries)||raw.entries.length>100000)throw fail(503);
 const start=Date.parse(raw.generatedAt),end=Date.parse(raw.validUntil);
 if(!Number.isFinite(start)||!Number.isFinite(end)||start>now||end<=now||end-start>600000)throw fail(503);
 const rows=new Map();
 for(const a of raw.entries){
  if(!exact(a,['id','regular','approvedRegular','sale','marginVerified','minimumBps'])||!publicId(a.id)||rows.has(a.id)||
    a.marginVerified!==true||a.minimumBps!==700||!integer(a.regular)||!integer(a.approvedRegular,a.regular)||a.approvedRegular>a.regular+1||
    !integer(a.sale)||(a.sale!==a.approvedRegular&&a.sale>=a.regular))throw fail(503);
  rows.set(a.id,{regular:a.regular,approvedRegular:a.approvedRegular,sale:a.sale});
 }
 return {start,end,rows};
}
function requestLines(raw){
 if(!Array.isArray(raw)||raw.length<1||raw.length>10)throw fail(400);
 const seen=new Set(),items=[];let quantity=0;
 for(const r of raw){if(!exact(r,['productId','quantity'])||!publicId(r.productId)||!integer(r.quantity,1,100)||seen.has(r.productId))throw fail(400);
  seen.add(r.productId);quantity+=r.quantity;items.push({id:r.productId,quantity:r.quantity});}
 if(quantity>100)throw fail(400);
 return items;
}
function select(request,stock,approvals,now){
 if(!(stock?.products instanceof Map)||!Number.isFinite(stock.start)||!Number.isFinite(stock.end)||stock.start>now||stock.end<=now||stock.end-stock.start>1800000)throw fail(503);
 const lines=[];
 for(const item of request){
  const p=stock.products.get(item.id),a=approvals.rows.get(item.id);
  if(!p||!a||p.id!==item.id||typeof p.sku!=='string'||p.sku.length<1||p.sku.length>200||/[\x00-\x1f\x7f]/.test(p.sku)||
   idFor(p.sku)!==item.id||!publicId(p.fingerprint)||!integer(p.price)||p.price!==a.regular||!integer(p.stock,item.quantity,Number.MAX_SAFE_INTEGER)||
   typeof p.title!=='string'||p.title.length<1||p.title.length>300||/[\x00-\x1f\x7f]/.test(p.title))throw fail();
  lines.push({...item,sku:p.sku,title:p.title,stock:p.stock,fingerprint:p.fingerprint,regular:a.regular,approvedRegular:a.approvedRegular,sale:a.sale});
 }
 return lines;
}
const equalLines=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const unitEntries=p=>[...p].sort(([a],[b])=>a.localeCompare(b));
const shippingFields=['shippingCents','estimatedArrivalFrom','estimatedArrivalTo','deliveryService'];
const validDay=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d+'T00:00:00Z').toISOString().slice(0,10)===d;
const equalsFields=(a,b,fields)=>a&&b&&fields.every(k=>a[k]===b[k]);
function makeQuote({readStock=inventory,readPrices=readPriceFile,guestQuote,clock=Date.now,paymentAuthority=null,save=null}={}){
 if(typeof guestQuote!=='function')throw Error('Trusted guest quote required');
 const read=()=>{const now=clock();return {now,stock:readStock(),approvals:parseApprovals(readPrices(),now)};};
 const quote=async(buyer,request)=>{
  if(buyer?.shopper!==true||typeof buyer.uid!=='string'||!buyer.uid)throw fail(401);
  if(!exact(request,['items','address','supplierDataConsent'])||request.supplierDataConsent!==true)throw fail(400);
  let dest;try{dest=address(request.address);if(!dest.suburb||dest.postalCode==='0000')throw fail(400);}catch{throw fail(400);}
  const items=requestLines(request.items),first=read(),lines=select(items,first.stock,first.approvals,first.now);
  const boundHash=addressHash(dest);
  const shipping=await guestQuote(lines,dest);
  const last=read(),fresh=select(items,last.stock,last.approvals,last.now);
  // Compare exact line identity/stock/fingerprint/approval for every item, not
  // a subtotal that could hide two offsetting price changes.
  if(!equalLines(lines,fresh)||addressHash(dest)!==boundHash)throw fail();
  if(!(shipping?.unitPrices instanceof Map)||shipping.unitPrices.size!==lines.length||!integer(shipping.shippingCents,0,10000000)||
   typeof shipping.deliveryService!=='string'||shipping.deliveryService.length<1||shipping.deliveryService.length>300||/[\x00-\x1f\x7f<>]/.test(shipping.deliveryService)||
   !Number.isFinite(shipping.validUntil)||!validDay(shipping.estimatedArrivalFrom)||!validDay(shipping.estimatedArrivalTo)||shipping.estimatedArrivalTo<shipping.estimatedArrivalFrom)throw fail();
  const expiry=Math.min(first.stock.end,first.approvals.end,last.stock.end,last.approvals.end,shipping.validUntil,first.now+300000);
  if(expiry<=clock()+15000)throw fail();
  let subtotal=0;const publicItems=[];
  for(const l of fresh){
   const guest=shipping.unitPrices.get(l.id);
   if(!integer(guest)||guest>l.approvedRegular)throw fail();
   const approvedUnitCents=l.sale<l.regular&&guest===l.sale?l.sale:l.approvedRegular;
   const lineTotalCents=approvedUnitCents*l.quantity;
   if(!integer(lineTotalCents,1,Number.MAX_SAFE_INTEGER)||!integer(subtotal+lineTotalCents,1,Number.MAX_SAFE_INTEGER))throw fail();
   subtotal+=lineTotalCents;
   publicItems.push({productId:l.id,title:l.title,quantity:l.quantity,regularUnitCents:l.approvedRegular,approvedUnitCents,lineTotalCents});
  }
  const total=subtotal+shipping.shippingCents;if(!integer(total,1,Number.MAX_SAFE_INTEGER))throw fail();
  const result={quoteSchema:173,quoteId:randomUUID(),postalCode:dest.postalCode,currency:'ZAR',items:publicItems,subtotalCents:subtotal,
   shippingCents:shipping.shippingCents,importCents:0,totalCents:total,
   estimatedArrivalFrom:shipping.estimatedArrivalFrom,estimatedArrivalTo:shipping.estimatedArrivalTo,deliveryService:shipping.deliveryService,
   expiresAt:new Date(expiry).toISOString(),payable:false,paymentBlockReason:'supplier_terms_and_stock_reservation_unverified',rateBasis:'supplier_guest_cart'};
  // Display quotes are NEVER stored in the existing payable ledger. Only an
  // independently trusted, currently enabled authority with exact stock
  // reservation and approved-account delivery proof can create a payable quote.
  // Production deliberately has no such adapter yet. The injected interface is
  // exercised only by fixtures until actual supplier contract evidence exists.
  if(paymentAuthority&&typeof save==='function'&&await paymentAuthority.ready()===true){
   const context={buyerUid:buyer.uid,address:dest,lines:fresh,shipping:{shippingCents:shipping.shippingCents,
    estimatedArrivalFrom:shipping.estimatedArrivalFrom,estimatedArrivalTo:shipping.estimatedArrivalTo,deliveryService:shipping.deliveryService},
    unitPrices:unitEntries(shipping.unitPrices),expiresAt:expiry};
   const proof=await paymentAuthority.authorize(context);
   if(validProof(proof,clock(),expiry,context)&&await paymentAuthority.ready()===true){
    const again=read();if(!equalLines(fresh,select(items,again.stock,again.approvals,again.now)))throw fail();
    const boundExpiry=expiry;
    if(again.stock.end<expiry||again.approvals.end<expiry||boundExpiry<=clock()+15000)throw fail();
    result.expiresAt=new Date(boundExpiry).toISOString();
    const savedItems=fresh.map((l,i)=>({
     productId:l.id,provider:'gadgetgyz',sku:l.sku,title:l.title,quantity:l.quantity,stock:l.stock,fingerprint:l.fingerprint,
     unitCents:publicItems[i].approvedUnitCents,manualFulfilmentApproved:true,supplierBalanceApproved:false,quoteSchema:173,
     approval:{regular:l.regular,approvedRegular:l.approvedRegular,sale:l.sale},guestUnitCents:shipping.unitPrices.get(l.id),
     delivery:{shippingCents:shipping.shippingCents,estimatedArrivalFrom:shipping.estimatedArrivalFrom,
       estimatedArrivalTo:shipping.estimatedArrivalTo,deliveryService:shipping.deliveryService},
     approvedProof:{id:proof.id,validUntil:proof.validUntil,contextHash:proof.contextHash},expiresAt:boundExpiry
    }));
    if(await save({...result,items:savedItems,shopperUid:buyer.uid,addressHash:boundHash})!==result.quoteId)throw fail(503);
    result.payable=true;result.paymentBlockReason=null;result.rateBasis='supplier_approved_account';
   }
  }
  return result;
 };
 quote.revalidate=async({buyerUid,quotedItems,dest})=>{
  if(!paymentAuthority||await paymentAuthority.ready()!==true||!Array.isArray(quotedItems)||!quotedItems.length)throw fail();
  const req=requestLines(quotedItems.map(x=>({productId:x.productId,quantity:x.quantity})));
  const first=read(),fresh=select(req,first.stock,first.approvals,first.now);
  const old=quotedItems[0],until=old.expiresAt;
  if(!Number.isFinite(until)||until<=clock()+15000||until>first.stock.end||until>first.approvals.end)throw fail();
  const shipping=await guestQuote(fresh,dest);
  const last=read(),again=select(req,last.stock,last.approvals,last.now);
  if(!equalLines(fresh,again)||until>last.stock.end||until>last.approvals.end||until>shipping.validUntil||clock()+15000>=until)throw fail();
  const d={shippingCents:shipping.shippingCents,estimatedArrivalFrom:shipping.estimatedArrivalFrom,estimatedArrivalTo:shipping.estimatedArrivalTo,deliveryService:shipping.deliveryService};
  for(let i=0;i<again.length;i++){
   const l=again[i],q=quotedItems[i],a=q.approval,price=shipping.unitPrices.get(l.id),u=l.sale<l.regular&&price===l.sale?l.sale:l.approvedRegular;
   if(q.quoteSchema!==173||q.provider!=='gadgetgyz'||q.manualFulfilmentApproved!==true||q.supplierBalanceApproved!==false||
    q.sku!==l.sku||q.title!==l.title||q.stock!==l.stock||q.fingerprint!==l.fingerprint||q.quantity!==l.quantity||
    a?.regular!==l.regular||a.approvedRegular!==l.approvedRegular||a.sale!==l.sale||!integer(price)||price>l.approvedRegular||
    q.guestUnitCents!==price||q.unitCents!==u||!equalsFields(q.delivery,d,shippingFields)||q.expiresAt!==until||
    !equalsFields(q.approvedProof,old.approvedProof,['id','validUntil','contextHash']))throw fail();
  }
  const context={buyerUid,address:dest,lines:again,shipping:d,unitPrices:unitEntries(shipping.unitPrices),expiresAt:until};
  // Prove the reservation is still authoritative and matches every line,
  // address and delivery—not merely a bearer proof or equal basket total.
  if(!old.approvedProof||old.approvedProof.contextHash!==contextDigest(context)||old.approvedProof.validUntil<=clock()+15000||
   await paymentAuthority.revalidate(context,old.approvedProof)!==true||await paymentAuthority.ready()!==true||clock()+15000>=until)throw fail();
  const final=read();if(!equalLines(again,select(req,final.stock,final.approvals,final.now))||final.stock.end<until||final.approvals.end<until)throw fail();
 };
 return quote;
}
const contextDigest=context=>createHash('sha256').update(JSON.stringify(context)).digest('hex');
function validProof(proof,now,expiry,context){
 return proof&&proof.approvedAccountRateVerified===true&&proof.exactStockReserved===true&&proof.authorizedManualFulfilment===true&&
  typeof proof.id==='string'&&/^[A-Za-z0-9_-]{16,128}$/.test(proof.id)&&
  Number.isSafeInteger(proof.validUntil)&&proof.validUntil>=expiry&&proof.validUntil>now+15000&&proof.contextHash===contextDigest(context);
}
function quoteReady({readStock=inventory,readPrices=readPriceFile,clock=Date.now}={}){
 try{const now=clock(),p=parseApprovals(readPrices(),now),s=readStock();if(!(s.products instanceof Map)||s.start>now||s.end<=now||s.end-s.start>1800000)return false;
 for(const [id,a] of p.rows){if(s.products.get(id)?.price===a.regular)return true;}return false;
 }catch{return false;}
}
module.exports={makeQuote,quoteReady,parseApprovals,contextDigest};
