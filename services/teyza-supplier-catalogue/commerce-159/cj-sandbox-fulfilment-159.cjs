'use strict';
// Sandbox ONLY. CJ Create Order V3, documented idempotency/order detail fields:
// https://developers.cjdropshipping.com/en/api/api2/api/shopping.html#_1-2-create-order-v3%EF%BC%88post%EF%BC%89
// https://developers.cjdropshipping.com/en/api/api2/api/shopping.html#_1-7-query-order%EF%BC%88get%EF%BC%89
// https://developers.cjdropshipping.com/en/api/start/sandbox.html
// There is deliberately NO live-create, cart, confirmation, payment, status mutation,
// balance, or automatic fulfillment path. No default network transport is provided.
const ORIGIN='https://developers.cjdropshipping.com/api2.0/v1';
const CREATE='/shopping/order/createOrderV3';
const DETAIL='/shopping/order/getOrderDetail';
const MAX_BYTES=1024*1024;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const PROVINCES=['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape'];
const STATUSES=new Set(['CREATED','IN_CART','UNPAID','PENDING','PROCESSING','UNSHIPPED','SHIPPED','DELIVERED','CANCELLED','CLOSED','TRASH','OTHER']);
const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
class CjSandboxError extends Error {
 constructor(code,{ambiguous=false,providerCode=null,diagnostics=null}={}){super(code);this.name='CjSandboxError';this.code=code;this.ambiguous=ambiguous;this.providerCode=providerCode;this.diagnostics=diagnostics;}
}
const fail=(code,opts)=>{throw new CjSandboxError(code,opts);};
function text(x,max,min=1){return typeof x==='string'&&x.length>=min&&x.length<=max&&x===x.trim()&&!/[\x00-\x1f\x7f]/.test(x);}
function opaqueId(x,max){return text(x,max)&&/^[A-Za-z0-9_-]+$/.test(x);}
function orderNumber(orderId){if(typeof orderId!=='string'||orderId.length!==36||!UUID.test(orderId))fail('invalid_sandbox_order_id');return 'teyza-sb-'+orderId;}
function phoneNumber(value){
 if(!text(value,32)||!/^[+0-9 ()-]+$/.test(value))fail('invalid_za_phone');
 let p=value.replace(/[ ()-]/g,'');if(/^0[1-9][0-9]{8}$/.test(p))p='+27'+p.slice(1);
 if(!/^\+27[1-9][0-9]{8}$/.test(p))fail('invalid_za_phone');return p;
}
function normalizeZaAddress(input){
 if(!object(input)||input.countryCode!=='ZA'||!text(input.recipientName,50,2)||!text(input.city,50,2)||!text(input.line1,500,4)||!text(input.province,50,2)||typeof input.postalCode!=='string'||!/^\d{4}$/.test(input.postalCode)||input.postalCode.length!==4||input.postalCode==='0000')fail('invalid_za_shipping_address');
 const province=PROVINCES.find(p=>p.toLowerCase()===input.province.toLowerCase());if(!province)fail('invalid_za_province');
 const line2=input.line2??'';if(line2!==''&&!text(line2,500))fail('invalid_za_shipping_address');
 return {countryCode:'ZA',recipientName:input.recipientName,phone:phoneNumber(input.phone),postalCode:input.postalCode,province,city:input.city,line1:input.line1,line2};
}
function normalizeApprovedItems(items){
 if(!Array.isArray(items)||items.length<1||items.length>20)fail('invalid_sandbox_items');
 const unique=new Set(),out=[];let total=0;
 for(const item of items){
  // This is an assertion from the trusted server-side approved catalogue/order
  // snapshot, never a client-supplied Boolean or a public direct adapter endpoint.
  if(!object(item)||item.approved!==true||!opaqueId(item.vid,50)||!Number.isSafeInteger(item.quantity)||item.quantity<1||item.quantity>100||unique.has(item.vid))fail('invalid_sandbox_items');
  total+=item.quantity;if(total>100)fail('invalid_sandbox_items');
  unique.add(item.vid);out.push({vid:item.vid,quantity:item.quantity});
 }
 return out.sort((a,b)=>a.vid<b.vid?-1:a.vid>b.vid?1:0);
}
function normalizeSandboxOrder(input){
 if(!object(input)||input.mode!=='test')fail('live_cj_fulfilment_disabled');
 const number=orderNumber(input.orderId),address=normalizeZaAddress(input.address),items=normalizeApprovedItems(input.items);
 if(input.fromCountryCode!=='CN'||!text(input.logisticName,50,2))fail('invalid_sandbox_logistics');
 // CN is the only currently reviewed warehouse country, and carrier must come
 // from an exact fresh trusted freight quote; no caller-supplied alternative.
 return {orderId:input.orderId,orderNumber:number,items,address,fromCountryCode:'CN',logisticName:input.logisticName};
}
function createBody(o){const a=o.address;return {
 orderNumber:o.orderNumber,isSandbox:1,orderFlow:1,shopLogisticsType:2,
 shippingCountryCode:'ZA',shippingCountry:'South Africa',shippingProvince:a.province,shippingCity:a.city,shippingZip:a.postalCode,
 shippingCustomerName:a.recipientName,shippingPhone:a.phone,shippingAddress:a.line1,...(a.line2?{shippingAddress2:a.line2}:{}),
 fromCountryCode:o.fromCountryCode,logisticName:o.logisticName,
 products:o.items.map((x,i)=>({vid:x.vid,quantity:x.quantity,storeLineItemId:o.orderNumber+'-'+(i+1)}))
};}
function requireProviderOrderId(id){if(!opaqueId(id,200))fail('invalid_cj_order_identity');return id;}
function checkedExactLines(lines,o,kind){
 if(!Array.isArray(lines)||lines.length!==o.items.length)return false;
 const seen=new Set();for(const l of lines){
  if(!object(l)||l.isPackaging===true||l.isGroup===true||!Number.isSafeInteger(l.quantity))return false;
  const vid=kind==='create'?l.variantId:l.vid;
  const i=o.items.findIndex(x=>x.vid===vid&&x.quantity===l.quantity);
  if(i<0||seen.has(vid))return false;
  if(l.storeLineItemId!==undefined&&l.storeLineItemId!==null&&l.storeLineItemId!==''&&l.storeLineItemId!==o.orderNumber+'-'+(i+1))return false;
  seen.add(vid);
 }
 return seen.size===o.items.length;
}
async function readResponse(r){
 if(!r||!r.ok)fail('cj_http_error');
 const len=r.headers?.get?.('content-length');if(len&&(!/^\d+$/.test(len)||Number(len)>MAX_BYTES))fail('cj_response_too_large');
 if(!r.body||typeof r.body.getReader!=='function')fail('invalid_cj_response');
 const reader=r.body.getReader(),parts=[];let n=0;
 try{while(true){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>MAX_BYTES){try{await reader.cancel();}catch{}fail('cj_response_too_large');}parts.push(Buffer.from(x.value));}}
 catch(e){if(e instanceof CjSandboxError)throw e;fail('cj_transport_error');}finally{try{reader.releaseLock();}catch{}}
 let parsed;try{parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,n)));}catch{fail('invalid_cj_json');}
 if(!object(parsed)||parsed.code!==200||parsed.result!==true||!object(parsed.data))fail('cj_provider_rejected',{providerCode:Number.isSafeInteger(parsed?.code)?parsed.code:null});
 return parsed.data;
}
function verifyAddressEcho(data,o){
 const a=o.address;
 // Provider detail schema documents these fields, but postcode/line2 may be absent.
 // Never claim provider verified deliverability or a fully echoed address; compare
 // what is documented/exposed, and flag ambiguity on discrepancies.
 if(data.shippingCountryCode!=='ZA'||data.fromCountryCode!==o.fromCountryCode||data.logisticName!==o.logisticName||data.shippingProvince!==a.province||data.shippingCity!==a.city||data.shippingCustomerName!==a.recipientName)return false;
 if(data.shippingAddress!==a.line1&&data.shippingAddress!==[a.line1,a.line2].filter(Boolean).join(' '))return false;
 if(data.shippingAddress2!=null&&data.shippingAddress2!==a.line2)return false;
 if(data.shippingZip!=null&&data.shippingZip!==a.postalCode)return false;
 if(data.shippingPhone!=null){try{if(phoneNumber(data.shippingPhone)!==a.phone)return false;}catch{return false;}}
 return true;
}
function sandboxStage(providerStatus){
 if(providerStatus==='CREATED'||providerStatus==='IN_CART'||providerStatus==='UNPAID')return 'sandbox_unpaid';
 if(['PENDING','PROCESSING','UNSHIPPED'].includes(providerStatus))return 'sandbox_simulated_paid';
 if(providerStatus==='SHIPPED')return 'sandbox_simulated_shipped';
 if(providerStatus==='DELIVERED')return 'sandbox_simulated_delivered';
 return 'sandbox_review';
}
function createCjSandboxFulfilment({accessToken,fetchImpl,timeoutMs=15000}={}){
 // Inject fetch explicitly. This module will never auto-connect from environment
 // credentials, read token files, or submit any request just by being imported.
 if(typeof fetchImpl!=='function'||!text(accessToken,4096,8)||!/^[\x21-\x7e]+$/.test(accessToken)||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>60000)fail('invalid_cj_sandbox_configuration');
 async function request(path,method,body){
  if(!((path===CREATE&&method==='POST'&&body?.isSandbox===1)||(path.startsWith(DETAIL+'?orderId=')&&method==='GET'&&!body)))fail('cj_route_not_allowed');
  let r;try{r=await fetchImpl(ORIGIN+path,{method,redirect:'error',signal:AbortSignal.timeout(timeoutMs),headers:{'CJ-Access-Token':accessToken,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});}catch{fail('cj_transport_error');}
  return readResponse(r);
 }
 async function create(input){
  const o=normalizeSandboxOrder(input);
  // Durable caller claim first, deterministic provider idempotency number. No
  // retries here; timeout/malformed/unknown response => reconcile before review.
  let d;try{d=await request(CREATE,'POST',createBody(o));}catch(e){fail('cj_sandbox_create_uncertain',{ambiguous:true,providerCode:e?.providerCode??null});}
  if(d.orderNumber!==o.orderNumber||(d.isSandbox!==undefined&&d.isSandbox!==1)||d.cjPayUrl||d.payId||d.shipmentOrderId)fail('cj_sandbox_create_uncertain',{ambiguous:true});
  let id;try{id=requireProviderOrderId(d.orderId);}catch{fail('cj_sandbox_create_uncertain',{ambiguous:true});}
  const exact=checkedExactLines(d.productInfoList,o,'create');
  return {kind:'sandbox_create_acknowledged',mode:'test',orderId:o.orderId,orderNumber:o.orderNumber,providerOrderId:id,
   sandboxRequested:true,sandboxConfirmed:false,requiresReconciliation:true,needsReview:!exact||d.logisticsMiss!==false||!Array.isArray(d.interceptOrderReasons)||d.interceptOrderReasons.length>0,
   actualSupplierPaid:false,actualFulfilled:false};
 }
 async function reconcile(input,providerOrderId){
  const o=normalizeSandboxOrder(input),lookup=providerOrderId==null?o.orderNumber:requireProviderOrderId(providerOrderId);
  const d=await request(DETAIL+'?'+new URLSearchParams({orderId:lookup}).toString(),'GET');
  const identity=opaqueId(d.orderId,200)&&(providerOrderId==null||d.orderId===providerOrderId),numberMatch=d.orderNum===o.orderNumber,linesMatch=checkedExactLines(d.productList,o,'query'),addressMatch=verifyAddressEcho(d,o);
  if(d.isSandbox!==1||!numberMatch||!identity||!linesMatch||!addressMatch){
   const a=o.address;let phoneMatch=null;try{if(d.shippingPhone!=null)phoneMatch=phoneNumber(d.shippingPhone)===a.phone;}catch{phoneMatch=false;}
   fail('cj_sandbox_reconciliation_mismatch',{diagnostics:{
    sandboxFlag:d.isSandbox===0||d.isSandbox===1?d.isSandbox:null,sandboxFlagType:typeof d.isSandbox,numberMatch,identity,linesMatch,addressMatch,
    productCount:Array.isArray(d.productList)?d.productList.length:null,
    countryMatch:d.shippingCountryCode==='ZA',originMatch:d.fromCountryCode===o.fromCountryCode,carrierMatch:d.logisticName===o.logisticName,
    provinceMatch:d.shippingProvince===a.province,cityMatch:d.shippingCity===a.city,nameMatch:d.shippingCustomerName===a.recipientName,
    line1Match:d.shippingAddress===a.line1||d.shippingAddress===[a.line1,a.line2].filter(Boolean).join(' '),
    line2Match:d.shippingAddress2==null||d.shippingAddress2===a.line2,postcodeMatch:d.shippingZip==null||d.shippingZip===a.postalCode,phoneMatch,
    complete:d.isComplete===1,providerStatus:STATUSES.has(d.orderStatus)?d.orderStatus:'UNKNOWN'
   }});
  }
  const providerStatus=STATUSES.has(d.orderStatus)?d.orderStatus:'UNKNOWN',stage=sandboxStage(providerStatus);
  // Do not trust or expose tracking URLs from provider; sandbox strings can be
  // arbitrary and do not prove a shipment. Read-only status is deliberately tagged.
  const ship=['sandbox_simulated_shipped','sandbox_simulated_delivered'].includes(stage);
  const trackingNumber=ship&&opaqueId(d.trackNumber,64)?d.trackNumber:null;
  const trackingProvider=trackingNumber&&text(d.trackingProvider,100)?d.trackingProvider:null;
  return {kind:'sandbox_order_reconciled',mode:'test',orderId:o.orderId,orderNumber:o.orderNumber,providerOrderId:d.orderId,
   sandboxConfirmed:true,providerStatus,stage,trackingNumber,trackingProvider,providerOrderCode:opaqueId(d.cjOrderCode,100)?d.cjOrderCode:null,parentOrderId:opaqueId(d.cjOrderId,100)?d.cjOrderId:null,
   needsReview:stage==='sandbox_review'||d.isComplete!==1||ship&&!trackingNumber,
   postcodeEchoMatched:d.shippingZip===o.address.postalCode,actualSupplierPaid:false,actualFulfilled:false};
 }
 return Object.freeze({mode:'test',create,reconcile,tracking:reconcile});
}
module.exports={createCjSandboxFulfilment,CjSandboxError,normalizeZaAddress,normalizeApprovedItems,normalizeSandboxOrder,orderNumber};
