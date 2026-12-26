'use strict';
// Only rate lookups. No order creation, shipment, waybill or debit API.
const positive = n => Number.isSafeInteger(n) && n > 0;
function requestFor({items,dest},profiles) {
  let origin, total=0;
  const lines=[];
  for(const item of items) {
    const p=Object.hasOwn(profiles,item.sku) && profiles[item.sku];
    if(!p || p.confirmed!==true || p.bobGoApproved!==true || !p.parcel ||
       !positive(item.quantity) || !positive(item.unitCents)) return null;
    const a=p.collection_address;
    if(!a || a.country!=='ZA' || !['street_address','local_area','city','zone','code','type'].every(k=>typeof a[k]==='string' && a[k].trim())) return null;
    const address=Object.fromEntries(['street_address','local_area','city','zone','code','country','type'].map(k=>[k,a[k]]));
    if(origin && JSON.stringify(address)!==JSON.stringify(origin)) return null;
    origin=address;
    const row={sku:item.sku,description:item.title,quantity:item.quantity,price:item.unitCents/100};
    for(const dim of ['length_cm','width_cm','height_cm','weight_kg']){
      const n=p.parcel['submitted_'+dim];
      if(!Number.isFinite(n)||n<=0) return null;
      row[dim]=n;
    }
    total+=item.unitCents*item.quantity;
    lines.push(row);
  }
  if(!origin||!positive(total)||dest.country!=='ZA')return null;
  return {collection_address:origin,delivery_address:{street_address:dest.line1,
    local_area:dest.suburb,city:dest.city,zone:dest.province,code:dest.postalCode,
    country:'ZA',type:dest.addressType},items:lines,order_total_price:total/100,delivery_type:['door']};
}

function bobGo({key,profiles,serviceIds,sandbox=true,send=fetch}){
  if(!key?.trim() || !Array.isArray(serviceIds) || !serviceIds.length ||
      !serviceIds.every(positive)) throw Error('Configure approved Bob Go door rates');
  const url=sandbox?'https://api.sandbox.bobgo.co.za/v2/rates-at-checkout':
    'https://api.bobgo.co.za/v2/rates-at-checkout';
  return async basket=>{
    const body=requestFor(basket,profiles);
    if(!body)return null;
    const res=await send(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
      headers:{Authorization:'Bearer '+key.trim(),'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify(body)});
    if(!res.ok) throw Error('Bob Go rate HTTP '+res.status);
    const {rates}=await res.json();
    if(!Array.isArray(rates))return null;
    const options=[];
    for(const r of rates){
      if(r?.currency!=='ZAR'||r.type!=='door'||!serviceIds.includes(r.id)||
         typeof r.service_code!=='string'||!/^bobgo_[a-zA-Z0-9_-]{1,80}$/.test(r.service_code)||
         !Number.isFinite(r.total_price))continue;
      const cents=Math.round(r.total_price*100);
      if(!positive(cents)||Math.abs(r.total_price*100-cents)>1e-6)continue;
      options.push({cents,source:'Bob Go '+r.id+' '+r.service_code,until:Date.now()+300000});
    }
    return options.sort((a,b)=>a.cents-b.cents)[0]??null;
  };
}
module.exports={bobGo,requestFor};
