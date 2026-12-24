'use strict';
// Reference implementation, not a deployed service. Only explicit live create
// and balance flags permit writes; transport, durable CAS journal, global account
// lock, payment verification and fresh catalogue/quote proof are injected.
// Official docs: https://developers.cjdropshipping.com/en/api/api2/api/shopping.html
// Sections 1.2–1.7, 1.24, 2.1, 2.3; no V2 auto-charge or warning bypass.
const {createHash}=require('node:crypto');
const BASE='https://developers.cjdropshipping.com/api2.0/v1';
const PATHS={create:'/shopping/order/createOrderV3',cart:'/shopping/order/addCart',confirm:'/shopping/order/addCartConfirm',generate:'/shopping/order/saveGenerateParentOrder',pay:'/shopping/pay/payBalanceV2',detail:'/shopping/order/getOrderDetail',list:'/shopping/order/list'};
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const HEX=/^[a-f0-9]{64}$/;const MAX=100000000;
const PROVINCES=['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape'];
const PAID=new Set(['PENDING','PROCESSING','UNSHIPPED','SHIPPED','DELIVERED']);
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const positive=x=>Number.isSafeInteger(x)&&x>0&&x<=MAX;
const text=(v,max,min=1)=>typeof v==='string'&&v.length>=min&&v.length<=max&&v===v.trim()&&!/[\x00-\x1f\x7f]/.test(v);
const opaque=(v,max=200)=>text(v,max)&&/^[A-Za-z0-9_-]+$/.test(v);
const warehouseKey=v=>!opaque(v)?null:/^(?:[a-fA-F0-9]{32}|[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12})$/.test(v)?v.toLowerCase().replace(/-/g,''):v;
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const intTime=x=>Number.isSafeInteger(x)&&x>0;
class CjLiveFulfilmentError extends Error{constructor(code,{providerCode=null}={}){super(code);this.name='CjLiveFulfilmentError';this.code=code;this.providerCode=providerCode;}}
const fail=(code,opts)=>{throw new CjLiveFulfilmentError(code,opts);};
function usdCents(x){
 const v=typeof x==='number'?String(x):x;
 if(typeof v!=='string'||v.trim()!==v||!/^\d{1,7}(?:\.\d{1,2})?$/.test(v))fail('invalid_cj_usd_amount');
 const [a,b='']=v.split('.');const n=Number(a)*100+Number((b+'00').slice(0,2));if(!positive(n))fail('invalid_cj_usd_amount');return n;
}
function reference(orderId){return 'teyza-supplier-'+orderId;}
function orderNumber(orderId){if(!text(orderId,36,36)||!UUID.test(orderId))fail('invalid_order_id');return 'teyza-live-'+orderId;}
function normalizePhone(v){if(!text(v,32)||!/^[+0-9 ()-]+$/.test(v))fail('invalid_za_phone');let p=v.replace(/[ ()-]/g,'');if(/^0[1-9]\d{8}$/.test(p))p='+27'+p.slice(1);if(!/^\+27[1-9]\d{8}$/.test(p))fail('invalid_za_phone');return p;}
function address(a){
 if(!object(a)||a.countryCode!=='ZA'||!text(a.recipientName,50,2)||!text(a.city,50,2)||!text(a.line1,500,4)||!text(a.province,50)||typeof a.postalCode!=='string'||a.postalCode.length!==4||!/^\d{4}$/.test(a.postalCode)||a.postalCode==='0000')fail('invalid_za_address');
 const province=PROVINCES.find(p=>p.toLowerCase()===a.province.toLowerCase());if(!province)fail('invalid_za_address');
 const line2=a.line2??'';if(line2!==''&&!text(line2,500))fail('invalid_za_address');
 return {countryCode:'ZA',recipientName:a.recipientName,city:a.city,province,postalCode:a.postalCode,line1:a.line1,line2,phone:normalizePhone(a.phone)};
}
function lines(items,{stock=false}={}){
 if(!Array.isArray(items)||items.length<1||items.length>20)fail('invalid_approved_items');let total=0;const ids=new Set(),out=[];
 for(const x of items){if(!object(x)||x.approved!==true||!opaque(x.vid,50)||!Number.isSafeInteger(x.quantity)||x.quantity<=0||x.quantity>100||!positive(x.unitSupplierUsdCents)||ids.has(x.vid)||(stock&&(!Number.isSafeInteger(x.stock)||x.stock<x.quantity||x.warehouseVerified!==true||x.warehouseCountryCode!=='CN')))fail('invalid_approved_items');total+=x.quantity;if(total>100)fail('invalid_approved_items');ids.add(x.vid);out.push({vid:x.vid,quantity:x.quantity,unitSupplierUsdCents:x.unitSupplierUsdCents});}
 return out.sort((a,b)=>a.vid<b.vid?-1:a.vid>b.vid?1:0);
}
function normalize(input){
 if(!object(input)||input.mode!=='live'||input.liveOrderApproved!==true||input.supplierBalanceApproved!==true)fail('live_supplier_fulfilment_not_approved');
 const number=orderNumber(input.orderId),a=address(input.address),items=lines(input.items);
 if(!text(input.offerFingerprint,64,64)||!HEX.test(input.offerFingerprint)||!text(input.addressHash,64,64)||!HEX.test(input.addressHash)||!intTime(input.quoteExpiresAt)||!positive(input.customerTotalCents)||input.customerPaymentRef!==reference(input.orderId)||typeof input.customerTransactionId!=='string'||!/^[1-9]\d{0,19}$/.test(input.customerTransactionId)||!positive(input.maxSupplierUsdCents)||input.fromCountryCode!=='CN'||!opaque(input.warehouseStorageId,200)||!text(input.logisticName,50,2))fail('invalid_live_order');
 // CJ dropshipping balance is USD. Optional CNY cap also binds the approved
 // USD→CNY rate; integer ceiling protects against conversion/rounding overrun.
 let cny=null;if(input.maxSupplierCnyCents!=null||input.usdToCnyMicros!=null){if(!positive(input.maxSupplierCnyCents)||!Number.isSafeInteger(input.usdToCnyMicros)||input.usdToCnyMicros<=0||input.usdToCnyMicros>50000000)fail('invalid_cny_cap');cny={max:input.maxSupplierCnyCents,rate:input.usdToCnyMicros};}
 return {mode:'live',orderId:input.orderId,orderNumber:number,address:a,items,offerFingerprint:input.offerFingerprint,addressHash:input.addressHash,quoteExpiresAt:input.quoteExpiresAt,customerTotalCents:input.customerTotalCents,customerPaymentRef:input.customerPaymentRef,customerTransactionId:input.customerTransactionId,maxSupplierUsdCents:input.maxSupplierUsdCents,cny,fromCountryCode:'CN',warehouseStorageId:input.warehouseStorageId,logisticName:input.logisticName};
}
function cap(o,usd){if(!positive(usd)||usd>o.maxSupplierUsdCents)fail('supplier_amount_exceeds_approval');if(o.cny&&(BigInt(usd)*BigInt(o.cny.rate)+999999n)/1000000n>BigInt(o.cny.max))fail('supplier_amount_exceeds_cny_approval');return usd;}
function assertPayment(o,p){if(!object(p)||p.status!=='success'||p.domain!=='live'||p.currency!=='ZAR'||p.reference!==o.customerPaymentRef||p.amount!==o.customerTotalCents||String(p.id)!==o.customerTransactionId)fail('customer_payment_not_verified');}
function assertFresh(o,r,now){
 if(!intTime(now)||o.quoteExpiresAt<=now||!object(r)||r.approved!==true||r.offerFingerprint!==o.offerFingerprint||r.addressHash!==o.addressHash||hash(address(r.address))!==hash(o.address)||r.fromCountryCode!==o.fromCountryCode||r.warehouseStorageId!==o.warehouseStorageId||!Array.isArray(r.items)||r.items.some(x=>x?.warehouseStorageId!==o.warehouseStorageId)||r.logisticName!==o.logisticName||hash(lines(r.items,{stock:true}))!==hash(o.items)||!intTime(r.recheckedAt)||r.recheckedAt>now||now-r.recheckedAt>300000||!intTime(r.expiresAt)||r.expiresAt<=now||r.expiresAt>o.quoteExpiresAt||r.expiresAt>now+900000)fail('approved_quote_recheck_failed');
 if(o.cny&&r.usdToCnyMicros!==o.cny.rate)fail('approved_cny_rate_changed');
 const usd=cap(o,r.cjPayableUsdCents);if(o.items.reduce((n,x)=>n+x.quantity*x.unitSupplierUsdCents,0)>usd)fail('supplier_amount_below_approved_products');return {usd,expiresAt:r.expiresAt};
}
function body(o){const a=o.address;return {orderNumber:o.orderNumber,isSandbox:0,orderFlow:1,shopLogisticsType:2,shippingCountryCode:'ZA',shippingCountry:'South Africa',shippingProvince:a.province,shippingCity:a.city,shippingZip:a.postalCode,shippingCustomerName:a.recipientName,shippingPhone:a.phone,shippingAddress:a.line1,...(a.line2?{shippingAddress2:a.line2}:{}),fromCountryCode:o.fromCountryCode,logisticName:o.logisticName,products:o.items.map((l,i)=>({vid:l.vid,quantity:l.quantity,storeLineItemId:o.orderNumber+'-'+(i+1)}))};}
function exactOrderLines(incoming,o,kind){
 if(!Array.isArray(incoming)||incoming.length!==o.items.length)return false;const seen=new Set();
 for(const l of incoming){if(!object(l)||l.isPackaging===true||l.isGroup===true||!Number.isSafeInteger(l.quantity))return false;const vid=kind==='create'?l.variantId:l.vid;const i=o.items.findIndex(x=>x.vid===vid&&x.quantity===l.quantity);if(i<0||seen.has(vid)||(kind==='query'&&usdCents(l.sellPrice)!==o.items[i].unitSupplierUsdCents)||(kind==='create'&&l.price!=null&&usdCents(l.price)!==o.items[i].unitSupplierUsdCents)||(l.storeLineItemId!=null&&l.storeLineItemId!==''&&l.storeLineItemId!==o.orderNumber+'-'+(i+1)))return false;seen.add(vid);}return seen.size===o.items.length;
}
const emptyIfPresent=x=>x==null||Array.isArray(x)&&x.length===0;
const exactlyOne=(xs,id,code)=>Array.isArray(xs)&&xs.length===1&&(xs[0]===id||code!=null&&xs[0]===code);
function timeUtc(s){if(typeof s!=='string'||!/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:Z)?$/.test(s))return null;const bare=s.replace(' ','T').replace(/Z$/,'');const p=Date.parse(bare+'Z');return Number.isFinite(p)&&new Date(p).toISOString().slice(0,19)===bare?p:null;}
// Provider payment expiry has no documented timezone; plain times are treated
// conservatively as UTC+14, i.e. the earliest plausible expiry. Fresh quote also caps it.
function providerExpiry(s){const x=timeUtc(s);if(!intTime(x))fail('invalid_provider_payment_expiry');return s.endsWith('Z')?x:x-14*3600000;}
function queryMatches(d,o,providerId,{requireComplete=false}={}){
 if(!object(d)||d.isSandbox!==0||d.orderNum!==o.orderNumber||!opaque(d.orderId)||providerId!=null&&d.orderId!==providerId||!exactOrderLines(d.productList,o,'query')||d.fromCountryCode!==o.fromCountryCode||!warehouseKey(d.storageId)||warehouseKey(d.storageId)!==warehouseKey(o.warehouseStorageId)||d.shippingCountryCode!=='ZA'||d.logisticName!==o.logisticName||d.shippingProvince!==o.address.province||d.shippingCity!==o.address.city||d.shippingCustomerName!==o.address.recipientName||d.currency!=='USD'||requireComplete&&d.isComplete!==1)fail('cj_order_detail_mismatch');
 const a=o.address;if(d.shippingAddress!==a.line1&&d.shippingAddress!==[a.line1,a.line2].filter(Boolean).join(' ')||a.line2&&d.shippingAddress===a.line1&&d.shippingAddress2!==a.line2||d.shippingAddress2!=null&&d.shippingAddress2!==a.line2||d.shippingZip!=null&&d.shippingZip!==a.postalCode||d.shippingPhone!=null&&normalizePhone(d.shippingPhone)!==a.phone)fail('cj_order_address_mismatch');
 const amount=cap(o,usdCents(d.orderAmount));return {providerOrderId:d.orderId,providerOrderCode:opaque(d.cjOrderCode)?d.cjOrderCode:null,parentId:d.cjOrderId??null,status:d.orderStatus,amount,paidAt:timeUtc(d.paymentDate),trackNumber:opaque(d.trackNumber,64)?d.trackNumber:null,trackingProvider:text(d.trackingProvider,100)?d.trackingProvider:null,postcodeEchoMatched:d.shippingZip===o.address.postalCode,phoneEchoMatched:d.shippingPhone!=null&&normalizePhone(d.shippingPhone)===o.address.phone};
}
async function readJson(r){
 if(!r||!r.ok)fail('cj_http_error');const len=r.headers?.get?.('content-length');if(len&&(!/^\d+$/.test(len)||Number(len)>1048576))fail('cj_response_too_large');
 if(!r.body||typeof r.body.getReader!=='function')fail('invalid_cj_response');const reader=r.body.getReader(),parts=[];let n=0;
 try{while(true){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>1048576){try{await reader.cancel();}catch{}fail('cj_response_too_large');}parts.push(Buffer.from(x.value));}}
 catch(e){if(e instanceof CjLiveFulfilmentError)throw e;fail('cj_transport_error');}finally{try{reader.releaseLock();}catch{}}
 let j;try{j=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,n)));}catch{fail('invalid_cj_json');}if(!object(j))fail('invalid_cj_response');return j;
}
// Durable journal is an externally provided, committed CAS store. Implement in
// PostgreSQL (or existing transactional storage): get(orderId) and
// cas(orderId, previousVersion|null, completeNextRow) => true iff committed.
// Unique keys: customerPaymentRef, customerTransactionId, providerOrderId,
// parentId, payId. Persist fields and write version atomically before POST.
// withAccountLock(callback) must serialize the entire sequence across processes
// using the same CJ account; do not substitute an in-memory lock in deployment.
function createCjLiveFulfilment({runtimeMode='disabled',allowLiveCreate=false,allowLiveBalancePayment=false,accessToken,fetchImpl,journal,withAccountLock,verifyCustomerPaid,revalidate,clock=Date.now,timeoutMs=65000}={}){
 if(!['disabled','live'].includes(runtimeMode)||typeof allowLiveCreate!=='boolean'||typeof allowLiveBalancePayment!=='boolean'||!text(accessToken,4096,8)||!/^[\x21-\x7e]+$/.test(accessToken)||typeof fetchImpl!=='function'||!journal||typeof journal.get!=='function'||typeof journal.cas!=='function'||typeof withAccountLock!=='function'||typeof verifyCustomerPaid!=='function'||typeof revalidate!=='function'||typeof clock!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<60000||timeoutMs>120000)fail('invalid_live_cj_config');
 const active=()=>{if(runtimeMode!=='live'||!allowLiveCreate||!allowLiveBalancePayment)fail('live_cj_fulfilment_disabled');};
 async function req(kind,payload){
  const query=kind==='detail'||kind==='list',method=query?'GET':'POST',path=PATHS[kind];if(!path)fail('cj_path_not_allowed');
  let r;try{r=await fetchImpl(BASE+path+(query?'?'+new URLSearchParams(payload):''),{method,redirect:'error',signal:AbortSignal.timeout(timeoutMs),headers:{'CJ-Access-Token':accessToken,Accept:'application/json',...(!query?{'Content-Type':'application/json'}:{})},...(!query?{body:JSON.stringify(payload)}:{})});}catch{fail('cj_transport_error');}
  const j=await readJson(r),cartLike=['cart','confirm','generate'].includes(kind);
  if(cartLike?!(j.success===true&&(j.code===200||kind==='generate'&&j.code===undefined)):(j.code!==200||j.result!==true))fail('cj_provider_rejected',{providerCode:Number.isSafeInteger(j.code)?j.code:null});
  if(kind!=='pay'&&!object(j.data))fail('invalid_cj_response');return j.data;
 }
 async function getRow(o){
  let s=await journal.get(o.orderId),descriptorHash=hash(o);
  if(!s){s={orderId:o.orderId,descriptorHash,customerPaymentRef:o.customerPaymentRef,customerTransactionId:o.customerTransactionId,state:'new',version:0};if(await journal.cas(o.orderId,null,s)!==true)fail('journal_state_conflict');}
  if(s.descriptorHash!==descriptorHash||s.orderId!==o.orderId||s.customerPaymentRef!==o.customerPaymentRef||s.customerTransactionId!==o.customerTransactionId||!Number.isSafeInteger(s.version)||s.version<0)fail('journal_order_conflict');return s;
 }
 async function set(s,state,fields={}){const next={...s,...fields,state,version:s.version+1};if(await journal.cas(s.orderId,s.version,next)!==true)fail('journal_state_conflict');return next;}
 async function fresh(o){assertPayment(o,await verifyCustomerPaid(o));return assertFresh(o,await revalidate(o),clock());}
 async function detail(o,s){return queryMatches(await req('detail',{orderId:s.providerOrderId??o.orderNumber}),o,s.providerOrderId,{requireComplete:true});}
 async function parentMembership(o,s,expectedAmount,statuses){
  if(!opaque(s.parentId)||!opaque(s.providerOrderId))fail('invalid_cj_parent_identity');
  const d=await req('list',{pageNum:'1',pageSize:'2',shipmentOrderId:s.parentId});
  if(d.total!==1||!Array.isArray(d.list)||d.list.length!==1)fail('cj_parent_membership_mismatch');
  const member=queryMatches(d.list[0],o,s.providerOrderId);if(member.parentId!==s.parentId||member.amount!==expectedAmount||!statuses.has(member.status))fail('cj_parent_membership_mismatch');return member;
 }
 function requireCurrentQuote(o,f){const now=clock();if(o.quoteExpiresAt<=now||f.expiresAt<=now)fail('approved_quote_expired');}
 function beforePay(s,o,f,d){requireCurrentQuote(o,f);if(!opaque(s.payId)||!intTime(s.providerPayExpiresAt)||s.providerPayExpiresAt<=clock()||s.supplierPayableUsdCents!==f.usd||d.amount!==f.usd||d.parentId!==s.parentId||d.status!=='UNPAID')fail('cj_payment_not_authorized');if(!d.postcodeEchoMatched)fail('cj_postcode_echo_unavailable_manual_payment_required');if(!d.phoneEchoMatched)fail('cj_phone_echo_unavailable_manual_payment_required');cap(o,s.supplierPayableUsdCents);}
 const pending=(s,reason)=>({state:s.state,orderId:s.orderId,providerOrderId:s.providerOrderId??null,parentId:s.parentId??null,payId:s.payId??null,requiresReview:true,reason,supplierPaid:false,actualFulfilled:false});
 const progress=s=>({state:s.state,orderId:s.orderId,providerOrderId:s.providerOrderId??null,parentId:s.parentId??null,payId:s.payId??null,requiresReview:s.state==='supplier_paid'&&s.paidAfterQuoteExpiry===true,supplierPaid:s.state==='supplier_paid',supplierShipped:s.state==='supplier_paid'&&!!s.trackingNumber&&['SHIPPED','DELIVERED'].includes(s.verifiedProviderStatus),supplierDelivered:s.state==='supplier_paid'&&!!s.trackingNumber&&s.verifiedProviderStatus==='DELIVERED',actualFulfilled:s.state==='supplier_paid'&&!!s.trackingNumber&&s.verifiedProviderStatus==='DELIVERED'});
 async function reconcilePaid(o,s){
  // No second balance POST after 'paying' was committed, even if provider
  // currently shows UNPAID; only read-only exact reconciliation or manual review.
  const d=await detail(o,s);
  if(!PAID.has(d.status)||d.parentId!==s.parentId||d.amount!==s.supplierPayableUsdCents||!intTime(d.paidAt)||d.paidAt<(s.payClaimedAt??Infinity)-300000||d.paidAt>clock()+300000)return pending(s,'manual_balance_reconciliation_required');
  const m=await parentMembership(o,s,s.supplierPayableUsdCents,PAID);if(m.paidAt!==d.paidAt)return pending(s,'manual_balance_reconciliation_required');
  const shipped=['SHIPPED','DELIVERED'].includes(d.status)&&!!d.trackNumber;
  s=await set(s,'supplier_paid',{providerPaidAt:d.paidAt,paidAfterQuoteExpiry:d.paidAt>=o.quoteExpiresAt,verifiedProviderStatus:d.status,trackingNumber:shipped?d.trackNumber:null,trackingProvider:shipped?d.trackingProvider:null});
  return {...progress(s),requiresReview:s.paidAfterQuoteExpiry===true,reason:s.paidAfterQuoteExpiry===true?'supplier_debit_after_quote_expired':undefined,supplierPaid:true,supplierShipped:shipped,supplierDelivered:shipped&&d.status==='DELIVERED',actualFulfilled:shipped&&d.status==='DELIVERED'};
 }
 async function advance(input){
  active();const o=normalize(input);return withAccountLock(async()=>{
   let s=await getRow(o);const st=s.state;
   // Read-only payment reconciliation is permitted even once quote expires.
   if(st==='paying'||st==='balance_ack')try{return await reconcilePaid(o,s);}catch(e){return pending(s,e?.code??'manual_balance_reconciliation_required');}
   if(st==='supplier_paid')return progress(s);
   if(st==='manual_review'||st==='generating')return pending(s,'manual_cj_reconciliation_required');
   try{
    const f=await fresh(o);let d;
    if(st==='new'){
     requireCurrentQuote(o,f);s=await set(s,'creating',{approvedSupplierUsdCents:f.usd});requireCurrentQuote(o,f);
     const a=await req('create',body(o));
     if(a.orderNumber!==o.orderNumber||!opaque(a.orderId)||a.isSandbox!==undefined&&a.isSandbox!==0||a.cjPayUrl||a.payId||a.shipmentOrderId)fail('cj_create_ambiguous');
     if(a.logisticsMiss===true||!emptyIfPresent(a.interceptOrderReasons)||(a.productInfoList!=null&&!exactOrderLines(a.productInfoList,o,'create'))){s=await set(s,'manual_review',{providerOrderId:a.orderId});return pending(s,'cj_create_manual_review_required');}
     s=await set(s,'create_ack',{providerOrderId:a.orderId});return progress(s);
    }
    if(st==='creating'||st==='create_ack'){
     d=await detail(o,s);if(d.status!=='CREATED'||d.parentId||d.amount!==f.usd)return pending(s,'cj_create_reconciliation_required');
     s=await set(s,'created',{providerOrderId:d.providerOrderId});return progress(s);
    }
    if(st==='created'){
     d=await detail(o,s);if(d.status!=='CREATED'||d.parentId||d.amount!==f.usd)fail('cj_cart_preflight_mismatch');requireCurrentQuote(o,f);
     s=await set(s,'carting');requireCurrentQuote(o,f);const a=await req('cart',{cjOrderIdList:[d.providerOrderCode??s.providerOrderId]});
     if(!exactlyOne(a.addSuccessOrders,s.providerOrderId,d.providerOrderCode)||!emptyIfPresent(a.interceptOrders))fail('cj_cart_ambiguous');
     s=await set(s,'cart_ack');return progress(s);
    }
    if(st==='carting'||st==='cart_ack'){
     d=await detail(o,s);if(d.status!=='IN_CART'||d.parentId||d.amount!==f.usd)return pending(s,'cj_cart_reconciliation_required');s=await set(s,'carted');return progress(s);
    }
    if(st==='carted'){
     d=await detail(o,s);if(d.status!=='IN_CART'||d.parentId||d.amount!==f.usd)fail('cj_confirm_preflight_mismatch');requireCurrentQuote(o,f);
     s=await set(s,'confirming');requireCurrentQuote(o,f);const a=await req('confirm',{cjOrderIdList:[d.providerOrderCode??s.providerOrderId]});
     if(a.result!==0||!opaque(a.shipmentsId)||!emptyIfPresent(a.interceptOrders)||!emptyIfPresent(a.unMatchOrderCodes)||!emptyIfPresent(a.unMatchProductCodes))fail('cj_confirm_ambiguous');
     s=await set(s,'confirm_ack',{parentId:a.shipmentsId});return progress(s);
    }
    if(st==='confirming'||st==='confirm_ack'){
     d=await detail(o,s);if(d.status!=='UNPAID'||!opaque(d.parentId)||s.parentId!=null&&s.parentId!==d.parentId||d.amount!==f.usd)return pending(s,'cj_confirm_reconciliation_required');
     const candidate={...s,parentId:d.parentId};await parentMembership(o,candidate,f.usd,new Set(['UNPAID']));s=await set(s,'confirmed',{parentId:d.parentId});return progress(s);
    }
    if(st==='confirmed'){
     d=await detail(o,s);if(d.status!=='UNPAID'||d.parentId!==s.parentId||d.amount!==f.usd)fail('cj_generate_preflight_mismatch');await parentMembership(o,s,f.usd,new Set(['UNPAID']));requireCurrentQuote(o,f);
     s=await set(s,'generating');requireCurrentQuote(o,f);const a=await req('generate',{shipmentOrderId:s.parentId});
     if(a.result!==0||!opaque(a.payId)||!exactlyOne(a.successOrders,s.providerOrderId,d.providerOrderCode)||!emptyIfPresent(a.interceptOrders)||!emptyIfPresent(a.unMatchOrderCodes)||!emptyIfPresent(a.unMatchProductCodes))fail('cj_generate_ambiguous');
     const usd=cap(o,usdCents(a.orderMoney)),expiry=providerExpiry(a.payExpireTime);
     if(usd!==f.usd||expiry<=clock()){s=await set(s,'manual_review',{payId:a.payId,supplierPayableUsdCents:usd,providerPayExpiresAt:expiry});return pending(s,'cj_payment_amount_or_expiry_changed');}
     s=await set(s,'payment_ready',{payId:a.payId,supplierPayableUsdCents:usd,providerPayExpiresAt:expiry});return progress(s);
    }
    if(st==='payment_ready'){
     d=await detail(o,s);await parentMembership(o,s,f.usd,new Set(['UNPAID']));beforePay(s,o,f,d);
     s=await set(s,'paying',{payClaimedAt:clock()});beforePay(s,o,f,d);const a=await req('pay',{shipmentOrderId:s.parentId,payId:s.payId});
     if(a!==s.parentId)fail('cj_balance_ack_ambiguous');
     s=await set(s,'balance_ack');return progress(s);
    }
    return pending(s,'unknown_fulfilment_state');
   }catch(e){return pending(s,e?.code??'manual_fulfilment_review_required');}
  });
 }
 async function tracking(input){
  // Read-only status query available for a previously committed paid record; never
  // trigger payment or silently upgrade an unrelated provider order.
  const o=normalize(input),s=await journal.get(o.orderId);if(!s||s.descriptorHash!==hash(o)||s.state!=='supplier_paid'||!opaque(s.parentId))fail('supplier_order_not_verified_paid');
  const d=await detail(o,s);if(!PAID.has(d.status)||d.parentId!==s.parentId||d.amount!==s.supplierPayableUsdCents||d.paidAt!==s.providerPaidAt)fail('supplier_order_tracking_mismatch');
  const shipped=['SHIPPED','DELIVERED'].includes(d.status)&&!!d.trackNumber;return {supplierPaid:true,providerOrderId:d.providerOrderId,providerStatus:d.status,supplierShipped:shipped,supplierDelivered:shipped&&d.status==='DELIVERED',actualFulfilled:shipped&&d.status==='DELIVERED',trackingNumber:shipped?d.trackNumber:null,trackingProvider:shipped?d.trackingProvider:null};
 }
 return Object.freeze({mode:runtimeMode,advance,tracking});
}
module.exports={createCjLiveFulfilment,CjLiveFulfilmentError,normalizeLiveOrder:normalize,usdCents,orderNumber};
