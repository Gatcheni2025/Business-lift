'use strict';
// Read-only public feed probe. Uses Durban city centre, not a shopper location.
// Never emits merchant names, contacts, coordinates, or inventory rows.
const q='lat=-29.8583&lon=31.0208&radius=20000&category=variety';
const sources={
 catalogue:'https://teyza.co.za/api/commerce/v1/catalogue?latitude=-29.8583000&longitude=31.0208000&radius=20000&version=2',
 approved:'https://teyza.co.za/api/registration/v1/approved-listings?'+q,
 directory:'https://api.teyza.co.za/v1/directory-search?'+q,
};
const text=v=>String(v??'').toLowerCase();
const excluded=r=>['isDemo','isDemoShowcase','isTest','testMode','isSample','isDummy'].some(k=>r[k]===true)||
 /^teyza\s*test\s*\d*$|^meva essentials$|^test business$|^demo store$|^dummy store$|^test shop$/.test(text(r.name).trim())||
 /^this is a (test|demo|dummy) business\b/.test(text(r.aboutBusiness??r.description??r.about));
const grocery=v=>/\b(spaza|tuck ?shop|grocer(y|ies)|supermarket|convenience store|food|takeaways?|bakery|butchery|dairy|eggs|pantry|meat|drinks|beverages|snacks|staples|tea coffee|fruit veg|fresh produce|fruit and vegetables|restaurant|fast food|frozen foods)\b/.test(text(v).replace(/[^a-z0-9]+/g,' '));
const stock=p=>!excluded(p)&&(!grocery(p.category)||text(p.category)==='pet food')&&
 !/^(bread|white bread|brown bread|milk|eggs|rice|sugar|maize meal|cooking oil|flour|orange juice|bananas?)( \d.*)?$/.test(text(p.name))&&
 typeof p.name==='string'&&!!p.name.trim()&&typeof p.id==='string'&&p.id.length===36&&Number.isInteger(p.priceCents)&&p.priceCents>0&&Number.isInteger(p.stock)&&p.stock>0&&p.inStock===true;
async function probe(name,url){
 try{
  const r=await fetch(url,{redirect:'error',headers:{Accept:'application/json'},signal:AbortSignal.timeout(20000)});
  if(!r.ok)return {status:'unavailable',http:r.status};
  let length=0;const chunks=[];
  for await(const chunk of r.body){length+=chunk.byteLength;if(length>4000000)throw Error();chunks.push(Buffer.from(chunk));}
  const d=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!Array.isArray(d.entries)||!(name==='catalogue'?d.schema===2:name==='approved'?d.schema===1&&d.provider==='teyza_verified':d.ok===true&&d.provider==='overture_maps'))return {status:'unexpected_schema'};
  const rows=d.entries.filter(x=>x&&typeof x==='object'&&!excluded(x));
  if(name==='catalogue'){
   const verified=rows.filter(x=>x.identityVerified===true&&x.source==='vps_commerce_v1');
   const nonGrocery=verified.filter(x=>![x.shopCategory,x.businessType,x.name].some(grocery));
   const ready=nonGrocery.filter(x=>x.commerce?.onlineOrdersEnabled===true&&x.commerce?.onlineOrdersReady===true&&x.deliveryFeeCents===3700&&(x.pickupEnabled===true||x.deliveryEnabled===true)&&(x.cashAccepted!==false||x.commerce?.onlinePaymentsReady===true&&x.commerce?.onlinePaymentsEnabled===true));
   return {status:'ok',returned:d.entries.length,nonFixture:rows.length,verifiedRetailers:verified.length,nonGroceryVerifiedRetailers:nonGrocery.length,
    commerceReadyRetailers:ready.length,eligibleStockByMainChecks:ready.reduce((n,x)=>n+(Array.isArray(x.products)?x.products.filter(stock).length:0),0)};
  }
  return {status:'ok',returned:d.entries.length,nonFixture:rows.length,verified:name==='approved'?rows.filter(x=>x.teyzaVerified===true).length:0,
    potentialServiceProviders:rows.filter(x=>/plumb|electric|clean|repair|salon|barber|hair|laundry|handyman|beauty|garden|mechanic|service/.test(text([x.businessType,x.primaryType,...(Array.isArray(x.types)?x.types:[])].join(' ')))).length};
 }catch{return {status:'unavailable'};}
}
(async()=>{const results=Object.fromEntries(await Promise.all(Object.entries(sources).map(async([name,url])=>[name,await probe(name,url)])));
 console.log(JSON.stringify({checkedAt:new Date().toISOString(),area:'Durban city centre / 20 km',results},null,2));})();
