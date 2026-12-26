'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {createCourierGuyQuoteService}=require('../../teyza-vps-registration/commerce/courier-guy-quote-service.cjs');

// A confirmed SKU mapping means each unit ships in its own specified parcel.
// Missing or mixed warehouse evidence requires the actual supplier basket rate.
function packingFor(lines,dest,profiles){
 const parcels=[];
 let origin;
 for(const line of lines){
  if(!Object.hasOwn(profiles,line.sku))return null;
  const profile=profiles[line.sku];
  if(profile?.confirmed!==true||!profile.collection_address||!profile.parcel||
     profile.individuallyPacked!==true||line.quantity+parcels.length>20)return null;
  if(!origin)origin=profile.collection_address;
  if(JSON.stringify(origin)!==JSON.stringify(profile.collection_address))return null;
  for(let n=0;n<line.quantity;n++)parcels.push(profile.parcel);
 }
 if(!parcels.length)return null;
 return {collection_address:origin,parcels,delivery_address:{
  street_address:dest.line1,local_area:dest.suburb,city:dest.city,zone:dest.province,
  code:dest.postalCode,country:'ZA',type:dest.addressType}};
}

function rateForBasket({db,courier,profiles={},bob}){
 return async ({uid,dest,items})=>{
  if(bob){
    try {
      const rate=await bob({items,dest});
      if(rate)return rate;
    } catch { /* Continue only to existing verified pricing paths. */ }
  }
  const packing=packingFor(items,dest,profiles);
  if(courier&&packing){
   try{
    const result=await courier.liveRates(packing);
    const economy=result.rates.find(r=>r.serviceCode==='ECO'&&r.currency==='ZAR');
    if(economy&&Number.isSafeInteger(economy.deliveryFeeCents)&&economy.deliveryFeeCents>0)
     return {cents:economy.deliveryFeeCents,source:'Courier Guy ECO',until:Date.parse(result.observedAt)+300000};
   }catch{/* Never substitute an assumed delivery fee. */}
  }
  const basket=items.map(({sku,title,quantity,productId,unitCents})=>({sku,title,quantity,productId,unitCents}))
    .sort((a,b)=>a.productId.localeCompare(b.productId));
  const key=createHash('sha256').update(JSON.stringify([uid,dest,basket])).digest('hex');
  const {recipient,phone,...delivery}=dest;
  const row=(await db.query('SELECT teyza_supplier_commerce.delivery_request($1,$2,$3::jsonb,$4::jsonb) AS result',
   [uid,key,JSON.stringify(delivery),JSON.stringify(basket)])).rows[0]?.result;
  if(!row||row.pending===true)return null;
  return {cents:row.cents,source:'GadgetGyz basket quote',until:Date.parse(row.until)};
 };
}
function configuredRates(db){
 const dir=process.env.CREDENTIALS_DIRECTORY;
 const optional=name=>{
  const file=path.join(dir,name);
  return fs.existsSync(file)?fs.readFileSync(file,'utf8').trim():null;
 };
 const secret=optional('courier-key'), profiles=JSON.parse(optional('parcel-profiles')||'{}');
 const courier=secret?createCourierGuyQuoteService({db,secret}):null;
 const key=optional('bobgo-live-key');
 const bob=key?require('./bobgo.cjs').bobGo({key,profiles,sandbox:false,
   serviceIds:JSON.parse(optional('bobgo-door-ids')||'[]')}):null;
 return rateForBasket({db,courier,profiles,bob});
}
module.exports={rateForBasket,packingFor,configuredRates};
