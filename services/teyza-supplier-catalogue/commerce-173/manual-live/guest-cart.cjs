'use strict';
// Existing authorised Woo Store API guest basket quote mechanism. No orders,
// accounts, payment, login or supplied destination URL. Tokens never leave
// this one request. Do not log requests, response bodies or addresses.
const {createHash}=require('node:crypto');
const BASE='https://gadgetgyz.com/wp-json/wc/store/v1/';
const states={'Eastern Cape':'EC','Free State':'FS','Gauteng':'GP','KwaZulu-Natal':'KZN','Limpopo':'LP','Mpumalanga':'MP','Northern Cape':'NC','North West':'NW','Western Cape':'WC'};
const fail=(status=409)=>Object.assign(Error('Current supplier basket unavailable'),{status});
const integer=(n,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const cents=v=>{if((typeof v!=='string'&&typeof v!=='number')||!/^\d{1,16}$/.test(String(v))||!integer(Number(v)))throw fail();return Number(v);};
const add=(a,b)=>{if(!integer(a+b))throw fail();return a+b;};
const zar=r=>{if(r?.currency_code!=='ZAR'||r.currency_minor_unit!==2)throw fail();};
const arr=(x,max)=>{if(!Array.isArray(x)||x.length>max)throw fail();return x;};
const norm=x=>typeof x==='string'?x.trim().replace(/\s+/g,' ').toLowerCase():'';
const validToken=x=>typeof x==='string'&&x.length>=1&&x.length<=8192&&/^[\x21-\x7e]+$/.test(x);
const idFor=sku=>createHash('sha256').update('gadgetgyz-public\0'+sku).digest('hex');
function day(v){if(typeof v!=='string')throw fail();const d=v.split(/[ T]/)[0];if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d+'T00:00:00Z').toISOString().slice(0,10)!==d)throw fail();return d;}
function serviceName(s){if(typeof s!=='string')throw fail();const n=s.replaceAll('&#8211;','–').replaceAll('&amp;','&').replaceAll('&ndash;','–');if(n.length<1||n.length>150||/[\x00-\x1f\x7f<>]/.test(n))throw fail();return n;}
async function readJson(res){
 if(!res.body||!res.ok)throw fail(res.status===429?429:503);
 const rd=res.body.getReader();let n=0;const parts=[];
 try{for(;;){const x=await rd.read();if(x.done)break;n+=x.value.length;if(n>4*1024*1024)throw fail(503);parts.push(Buffer.from(x.value));}return JSON.parse(Buffer.concat(parts,n).toString('utf8'));}
 catch(e){throw fail(e?.status||503);}finally{try{await rd.cancel();}catch{}rd.releaseLock();}
}
function makeGuestQuote({fetchImpl=fetch,clock=Date.now}={}){
 if(typeof fetchImpl!=='function'||typeof clock!=='function')throw Error('Guest quote dependencies required');
 return async (lines,dest)=>{
  const start=clock(),deadline=start+25000;
  const state=states[dest.province];
  if(!state||dest.country!=='ZA')throw fail(400);
  const shipping_address={address_1:dest.line1,address_2:[dest.line2,dest.suburb].filter(Boolean).join(', '),city:dest.city,state,country:'ZA',postcode:dest.postalCode};
  let token=null;
  const request=async(path,query=null,body=null)=>{
   if(!['products','cart','cart/add-item','cart/update-customer'].includes(path)||clock()>=deadline)throw fail(503);
   const u=new URL(BASE+path);if(query)for(const [k,v] of Object.entries(query))u.searchParams.set(k,v);
   const headers={Accept:'application/json'};
   if(path.startsWith('cart')&&token)headers['Cart-Token']=token;
   if(body)headers['Content-Type']='application/json';
   let r;
   try{r=await fetchImpl(u,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(Math.max(1,Math.min(10000,deadline-clock())))});}
   catch{throw fail(503);}
   if(!r.ok)throw fail(r.status===429?429:503);
   if(path.startsWith('cart')){
    const next=r.headers.get('cart-token');
    if(next!==null){if(!validToken(next))throw fail(503);token=next;}
   }
   return readJson(r);
  };
  const basket=new Map();
  // Search exact known supplier SKU, plus the existing bounded title fallback;
  // returned SKU must map back to the exact approved public ID regardless.
  for(const line of lines){
   const words=line.title.match(/[A-Za-z0-9]+/g)||[];
   const queries=[...new Set([line.sku,words.find(w=>w.length>=4&&/[A-Za-z]/.test(w)&&/\d/.test(w)),words.slice(0,4).join(' '),words.slice(0,2).join(' ')].filter(Boolean))];
   let chosen=null;
   for(const search of queries){
    const rows=arr(await request('products',{search,per_page:'100'}),100);
    const matches=rows.filter(x=>x?.sku===line.sku&&idFor(x.sku)===line.id);
    if(matches.length>1)throw fail();
    if(matches.length===1){chosen=matches[0];break;}
   }
   if(!chosen||chosen.type!=='simple'||chosen.is_in_stock!==true||chosen.is_on_backorder===true||(chosen.is_purchasable!==undefined&&chosen.is_purchasable!==true)||!integer(chosen.id,1)||basket.has(chosen.id))throw fail();
   basket.set(chosen.id,line);
  }
  const empty=await request('cart');
  if(!token||arr(empty?.items,100).length)throw fail(503);
  for(const [id,line] of basket)await request('cart/add-item',null,{id,quantity:line.quantity});
  const cart=await request('cart/update-customer',null,{shipping_address});
  for(const [k,v] of Object.entries(shipping_address))if(norm(cart?.shipping_address?.[k])!==norm(v))throw fail();
  if(cart?.errors?.length||cart?.has_calculated_shipping===false)throw fail();
  zar(cart?.totals);
  let guestSubtotal=0;const prices=new Map();
  for(const row of arr(cart?.items,100)){
   const expected=basket.get(row.id);
   if(row.backorders_allowed===true&&row.show_backorder_badge===true||row.is_on_backorder===true||!expected||prices.has(expected.id)||row.quantity!==expected.quantity||(row.sku!==undefined&&row.sku!==expected.sku))throw fail();
   zar(row.totals);
   const gross=add(cents(row.totals.line_total),cents(row.totals.line_total_tax));
   if(gross<=0||gross%row.quantity!==0)throw fail();
   prices.set(expected.id,gross/row.quantity);guestSubtotal=add(guestSubtotal,gross);
  }
  if(prices.size!==basket.size)throw fail();
  const fee=add(cents(cart.totals.total_shipping),cents(cart.totals.total_shipping_tax));
  // Never absorb unexplained tax, coupon, fee or line mismatches.
  if(add(guestSubtotal,fee)!==cents(cart.totals.total_price))throw fail();
  let amount=0,from='',to='';const services=[];
  const today=new Date(start+7200000).toISOString().slice(0,10),maxDay=new Date(start+7200000+21*86400000).toISOString().slice(0,10);
  for(const group of arr(cart.shipping_rates,20)){
   const selected=arr(group.shipping_rates,100).filter(r=>r?.selected===true);
   if(selected.length!==1)throw fail();
   const r=selected[0];zar(r);
   const name=serviceName(r.name);
   if(r.method_id!=='bobgo_shipping'||!/door[\s-]+to[\s-]+door/i.test(name))throw fail();
   amount=add(amount,add(cents(r.price),cents(r.taxes)));
   const meta=new Map();
   for(const m of arr(r.meta_data,100)){if(typeof m?.key!=='string'||meta.has(m.key))throw fail();meta.set(m.key,m.value);}
   const f=day(meta.get('min_delivery_date')),t=day(meta.get('max_delivery_date'));
   if(f<today||t<f||t>maxDay)throw fail();
   // Range across all parcels, no false claim of a single delivery date.
   if(!from||f<from)from=f;if(!to||t>to)to=t;
   services.push(name);
  }
  if(!services.length||amount!==fee||clock()>=deadline)throw fail();
  const deliveryService=[...new Set(services)].join(' • ');
  if(deliveryService.length>300)throw fail();
  return {unitPrices:prices,shippingCents:fee,estimatedArrivalFrom:from,estimatedArrivalTo:to,deliveryService,validUntil:start+300000};
 };
}
module.exports={makeGuestQuote};
