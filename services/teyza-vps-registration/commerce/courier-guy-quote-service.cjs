'use strict';
// Private checkout service, not a public handler. Caller must authenticate
// the shopper, verify the seller's dispatch address and confirmed packed
// parcel dimensions, and supply a least-privilege DB connection. No booking.
const {randomUUID}=require('node:crypto');
const URL='https://api.portal.thecourierguy.co.za/rates';
const fail=()=>{throw Error('Courier quotation unavailable or requires review');};
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const text=(x,max)=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=max&&!/[\x00-\x1f\x7f]/.test(x);
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const service=x=>typeof x==='string'&&/^[A-Za-z0-9 _-]{1,60}$/.test(x);
const zones=new Set(['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape']);
function address(x){
 const fields=['street_address','local_area','city','zone','code','country','type'];
 if(!exact(x,fields)||!fields.every(k=>text(x[k],160))||x.country!=='ZA'||!zones.has(x.zone)||!/^[0-9]{4}$/.test(x.code)||!['business','residential'].includes(x.type))fail();
 return Object.fromEntries(fields.map(k=>[k,x[k]]));
}
function parcel(x){
 const limits={submitted_length_cm:300,submitted_width_cm:300,submitted_height_cm:300,submitted_weight_kg:1000};
 if(!exact(x,Object.keys(limits))||!Object.entries(limits).every(([k,v])=>Number.isFinite(x[k])&&x[k]>0&&x[k]<=v&&/^[0-9]+(?:\.[0-9]{1,3})?$/.test(String(x[k]))))fail();
 return Object.fromEntries(Object.keys(limits).map(k=>[k,x[k]]));
}
function fulfilment(x){
 if(!exact(x,['collection_address','delivery_address','parcels'])||!Array.isArray(x.parcels)||x.parcels.length<1||x.parcels.length>20)fail();
 const a=address(x.collection_address),b=address(x.delivery_address);
 if(a.street_address===b.street_address&&a.code===b.code)fail();
 return {collection_address:a,delivery_address:b,parcels:x.parcels.map(parcel)};
}
function cents(v){
 if(!['string','number'].includes(typeof v)||!/^[0-9]+(?:\.[0-9]{1,2}0*)?$/.test(String(v)))fail();
 const [w,f='']=String(v).split('.');
 const result=Number(w)*100+Number((f+'00').slice(0,2));
 if(!Number.isSafeInteger(result)||result<1||result>5000000)fail();
 return result;
}
function normalize(x){
 if(!x||!Array.isArray(x.rates)||x.rates.length<1||x.rates.length>100)fail();
 const seen=new Set(),out=[];
 for(const r of x.rates){
  const code=r?.service_level?.code,name=r?.service_level?.name;
  if(!service(code)||!text(name,160)||seen.has(code))fail();seen.add(code);
  try{
   const fee=cents(r.rate);
   if(Object.hasOwn(r,'rate_excluding_vat')){
    const n=r.rate_excluding_vat,net=Number(n);
    if(!['number','string'].includes(typeof n)||!Number.isFinite(net)||net<=0||net>fee/100)fail();
   }
   out.push({serviceCode:code,serviceName:name,currency:'ZAR',deliveryFeeCents:fee});
  }catch{ /* Invalid rate is never offered. */ }
 }
 if(!out.length)fail();
 return out.sort((a,b)=>a.deliveryFeeCents-b.deliveryFeeCents||a.serviceCode.localeCompare(b.serviceCode));
}
function createCourierGuyQuoteService({db,secret,fetchImpl=globalThis.fetch}={}){
 if(!db||typeof db.query!=='function'||typeof secret!=='string'||!/^[!-~]{10,4096}$/.test(secret)||typeof fetchImpl!=='function')fail();
 async function liveRates(request){
  const body=fulfilment(request),observedAt=new Date().toISOString();
  const response=await fetchImpl(URL,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000),
   headers:{Authorization:'Bearer '+secret,Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(body)});
  if(response.status!==200)fail();
  const raw=await response.text();if(raw.length>2000000)fail();
  return {body,observedAt,rates:normalize(JSON.parse(raw))};
 }
 async function quoteAndStore({registrationId,shopperUid,items,packing,serviceCode}={}){
  if(!uuid(registrationId)||!text(shopperUid,128)||!Array.isArray(items)||items.length<1||items.length>40||!service(serviceCode)||
   !items.every(i=>exact(i,['id','quantity'])&&uuid(i.id)&&Number.isSafeInteger(i.quantity)&&i.quantity>=1&&i.quantity<=99)||
   new Set(items.map(i=>i.id)).size!==items.length)fail();
  const live=await liveRates(packing),selected=live.rates.find(r=>r.serviceCode===serviceCode);
  if(!selected)fail();
  const id=randomUUID();
  const result=(await db.query('SELECT teyza_registration.courier_quote_store_tcg($1::uuid,$2,$3,$4::jsonb,$5::jsonb,$6,$7,$8::timestamptz) AS response',
   [id,registrationId,shopperUid,JSON.stringify(items),JSON.stringify(live.body),selected.serviceCode,selected.deliveryFeeCents,live.observedAt])).rows[0]?.response;
  const q=result?.result;
  if(result?.status!==200||!q||q.quoteId!==id||q.carrier!=='courier_guy'||q.serviceCode!==serviceCode||q.currency!=='ZAR'||
   q.deliveryFeeCents!==selected.deliveryFeeCents||!Number.isSafeInteger(q.subtotalCents)||q.subtotalCents<1||
   q.totalCents!==q.subtotalCents+q.deliveryFeeCents||q.totalCents<10000||q.totalCents>5000000)fail();
  return {...q,serviceName:selected.serviceName};
 }
 return {liveRates,quoteAndStore};
}
module.exports={createCourierGuyQuoteService,normalize,cents};
