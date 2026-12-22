'use strict';
// Private candidate ingestion only. No order, payment or publication API.
const {createHash} = require('node:crypto');
const {setTimeout: sleep} = require('node:timers/promises');
const MAX_BODY = 8 * 1024 * 1024;
const CJ = 'https://developers.cjdropshipping.com/api2.0/v1';
const COBRA = 'https://cobraconnect.co.za/api/reseller/v1';
const text = (v, max=300) => typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null;
function cents(v, allowZero=false) {
  const s = typeof v === 'number' && Number.isFinite(v) ? String(v) : v;
  if (typeof s !== 'string' || !/^\d{1,8}(\.\d{1,2})?$/.test(s)) return null;
  const [major,fraction=''] = s.split('.');
  const n = Number(major)*100+Number(fraction.padEnd(2,'0'));
  return n > 0 || allowZero ? n : null;
}
function qty(v) {
  if (typeof v === 'string' && /^\d{1,9}$/.test(v)) v=Number(v);
  return Number.isSafeInteger(v) && v>0 ? v : null;
}
function list(v) {
  if (!Array.isArray(v)) throw Error('Unexpected supplier response schema');
  return v;
}
function image(v) {
  try { const u = new URL(v); return u.protocol==='https:' && !u.username && !u.password && !u.port && !u.search && !u.hash && u.href.length<=2000 ? u.href : null; }
  catch { return null; }
}
// Conservative category gate. Unclassified and restricted goods must not enter the review catalogue.
function retailCategory(v) {
  if (typeof v !== 'string') return false;
  return /electronic|computer|phone|audio|headphone|accessor|fashion|clothing|apparel|footwear|shoe|bag|watch|homeware|furniture|decor|lighting|storage|stationery|office|sport|outdoor|garden|tool|hardware|beauty|hair|toy|pet access|automotive|appliance|kitchenware/i.test(v) &&
    !/grocer|spaza|food|beverage|alcohol|drink|tobacco|nicotine|vape|supplement|medicine|pharma|drug|cbd|cannabis|weapon|firearm|ammunition|explosive|pesticide|adult|sexual|counterfeit|surveillance/i.test(v);
}
function candidate(provider, data, observedAt, mode) {
  const vendorId=text(data.vendorId,200), sku=text(data.sku,200), title=text(data.title,300);
  const category=text(data.category,500), imageUrl=image(data.imageUrl);
  const unitCostCents=data.unitCostCents, stockQuantity=qty(data.stockQuantity);
  if (!vendorId||!sku||!title||!category||!imageUrl||!retailCategory(category+' '+title)||
     !Number.isSafeInteger(unitCostCents)||unitCostCents<=0||!stockQuantity||
     !['USD','ZAR'].includes(data.currency)||/\b(dummy|test product|example listing|mockup)\b/i.test(title)) return null;
  return {id:createHash('sha256').update(provider+'\0'+vendorId).digest('hex'),provider,vendorId,sku,title,category,imageUrl,
    unitCostCents,currency:data.currency,stockQuantity,stockCapped:data.stockCapped===true,
    shipping:data.shipping??null,shippingStatus:data.shipping?.costCents!=null?'quoted':'not_confirmed',
    observedAt,sourceMode:mode,state:'review_required',orderable:false,publicationAllowed:false};
}
function unique(rows) {
  const byId=new Map();
  for(const r of rows) if(r) {
    if(byId.has(r.id)) throw Error('Duplicate supplier identity; review source');
    byId.set(r.id,r);
  }
  return [...byId.values()];
}
function limits(opts={}) {
  const out={maxPages:opts.maxPages??1,maxProducts:opts.maxProducts??20,maxVariants:opts.maxVariants??2};
  for(const [key,max] of Object.entries({maxPages:20,maxProducts:500,maxVariants:10}))
    if(!Number.isInteger(out[key])||out[key]<1||out[key]>max)throw Error('Invalid '+key);
  return out;
}
function transport({base,fetcher=fetch,delayMs=0,maxRequests=120,mode=null}) {
  let count=0;
  let last=0;
  return async (path,{query,body,headers={}}={})=>{
    if(++count>maxRequests) throw Error('Supplier request budget exhausted; reduce batch size');
    const url=new URL(base+path);
    if(query)for(const [k,v] of Object.entries(query))if(v!=null)url.searchParams.set(k,String(v));
    const wait=last+delayMs-Date.now();if(wait>0)await sleep(wait);last=Date.now();
    let res;
    try {res=await fetcher(url,{method:body===undefined?'GET':'POST',headers:{Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},
       body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(20000)});}
    catch {throw Error('Supplier connection failed');}
    if(!res.ok)throw Error('Supplier HTTP '+res.status+'; stop and review account/rate limit');
    if(mode&&res.headers.get('x-cobraconnect-mode')!==mode)throw Error('Cobra response mode mismatch');
    const chunks=[];let length=0;
    try {
      for await(const chunk of res.body){length+=chunk.byteLength;if(length>MAX_BODY)throw Error();chunks.push(Buffer.from(chunk));}
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }catch {throw Error('Supplier response invalid or too large');}
  };
}
async function cjToken(apiKey,{fetcher=fetch}={}) {
  if(!text(apiKey,2048))throw Error('CJ API key is not configured');
  const request=transport({base:CJ,fetcher});
  const r=await request('/authentication/getAccessToken',{body:{apiKey}});
  if(r?.code!==200||r.result!==true||!text(r.data?.accessToken,4096))throw Error('CJ authentication not approved');
  return {accessToken:r.data.accessToken,expiry:r.data.accessTokenExpiryDate};
}
function cjShippingOptions(quotes,maxDays=21) {
  if(!Number.isSafeInteger(maxDays)||maxDays<1||maxDays>120)throw Error('Invalid CJ target delivery days');
  const options=list(quotes).map(q=>{
    const carrier=text(q?.logisticName,100),estimatedDays=text(q?.logisticAging,60),costCents=cents(q?.totalPostageFee,true);
    if(!carrier||!estimatedDays||costCents===null)return null;
    const m=estimatedDays.match(/^(\d{1,3})(?:\s*-\s*(\d{1,3}))?$/);
    const min=m?Number(m[1]):null,max=m?Number(m[2]??m[1]):null;
    const valid=min!==null&&max>=min&&max>0;
    return {carrier,estimatedDays,costCents,minimumDays:valid?min:null,maximumDays:valid?max:null};
  }).filter(Boolean).sort((a,b)=>a.costCents-b.costCents||(a.maximumDays??Infinity)-(b.maximumDays??Infinity)||a.carrier.localeCompare(b.carrier));
  const eligible=options.filter(q=>q.maximumDays!==null&&q.maximumDays<=maxDays);
  return {options,selected:eligible[0]??options[0]??null,targetMet:eligible.length>0};
}
async function syncCJ({accessToken,keyword,postalCode,warehouseCountry='CN',fetcher=fetch,delayMs=1100,onProgress=()=>{},targetDeliveryDays=21,minPriorityStock=10,...opts}) {
  if(!text(accessToken,4096)||!text(keyword,80)||!/^\d{4}$/.test(postalCode)||!/^([A-Z]{2})$/.test(warehouseCountry))throw Error('CJ token, keyword, SA postcode and warehouse required');
  if(!Number.isSafeInteger(targetDeliveryDays)||targetDeliveryDays<1||targetDeliveryDays>120||!Number.isSafeInteger(minPriorityStock)||minPriorityStock<1||minPriorityStock>10000)throw Error('Invalid CJ review thresholds');
  const {maxPages,maxProducts,maxVariants}=limits(opts);
  const request=transport({base:CJ,fetcher,delayMs,maxRequests:maxPages+maxProducts*(1+2*maxVariants)});
  const call=async(path,params={})=>{
    const r=await request(path,{...params,headers:{'CJ-Access-Token':accessToken}});
    if(r?.code!==200||r.result!==true||r.data==null)throw Error('CJ rejected catalogue request');
    return r.data;
  };
  const observedAt=new Date().toISOString(),rows=[],seenProducts=new Set();
  let scanned=0;
  const counts={pages:0,returnedProducts:0,scannedProducts:0,missingIdentity:0,duplicates:0,notPublicOrOnSale:0,missingCategory:0,excludedCategory:0,noVariants:0,checkedVariants:0,invalidVariantOrPrice:0,noUnambiguousDirectStock:0,noUsableShippingQuote:0,invalidCandidate:0,accepted:0,targetDeliveryMet:0,higherPriority:0};
  for(let page=1;page<=maxPages&&scanned<maxProducts;page++){
    const data=await call('/product/listV2',{query:{page,size:Math.min(maxProducts,100),keyWord:keyword,features:'enable_category',countryCode:warehouseCountry,verifiedWarehouse:1,startWarehouseInventory:1}});
    const products=list(data.content).flatMap(x=>list(x.productList));
    counts.pages++;counts.returnedProducts+=products.length;
    if(products.length===0)break;
    for(const p of products) {
      if(scanned>=maxProducts)break;
      const pid=text(p?.id,200);
      if(!pid){counts.missingIdentity++;continue;}
      if(seenProducts.has(pid)){counts.duplicates++;continue;}
      seenProducts.add(pid);scanned++;counts.scannedProducts++;
      const category=[p.oneCategoryName,p.twoCategoryName,p.threeCategoryName].filter(x=>typeof x==='string').join(' / ');
      if(String(p.saleStatus)!=='3'||String(p.authorityStatus)!=='1'){counts.notPublicOrOnSale++;continue;}
      if(!category){counts.missingCategory++;continue;}
      if(!retailCategory(category+' '+p.nameEn)){counts.excludedCategory++;continue;}
      const variants=list(await call('/product/variant/query',{query:{pid}}));
      if(!variants.length)counts.noVariants++;
      for(const v of variants.slice(0,maxVariants)){
        counts.checkedVariants++;
        const vid=text(v?.vid,200);
        if(!vid||v.pid!==pid||!cents(v.variantSellPrice)){counts.invalidVariantOrPrice++;continue;}
        const stock=list(await call('/product/stock/queryByVid',{query:{vid}}));
        const matching=stock.filter(s=>s.vid===vid&&s.countryCode===warehouseCountry&&qty(s.cjInventoryNum));
        // Do not add warehouse rows together if identity is ambiguous.
        if(matching.length!==1){counts.noUnambiguousDirectStock++;continue;}
        const quotes=list(await call('/logistic/freightCalculate',{body:{startCountryCode:warehouseCountry,endCountryCode:'ZA',zip:postalCode,products:[{quantity:1,vid}]}}));
        const shipping=cjShippingOptions(quotes,targetDeliveryDays);
        if(!shipping.selected){counts.noUsableShippingQuote++;continue;}
        const scope={currency:'USD',country:'ZA',postalCode,originCountry:warehouseCountry,quotedAt:new Date().toISOString(),quantity:1};
        const row=candidate('cj',{vendorId:vid,sku:v.variantSku,title:v.variantNameEn||p.nameEn,category,imageUrl:v.variantImage||p.bigImage,
          unitCostCents:cents(v.variantSellPrice),currency:'USD',stockQuantity:matching[0].cjInventoryNum,
          shipping:{...shipping.selected,...scope}},observedAt,'live');
        if(row){
          const higherPriority=shipping.targetMet&&row.stockQuantity>=minPriorityStock;
          rows.push({...row,shippingOptions:shipping.options.map(q=>({...q,...scope})),
            shippingSelection:shipping.targetMet?'lowest_cost_within_target':'lowest_cost_outside_or_unknown_target',
            targetDeliveryDays,minPriorityStock,reviewPriority:higherPriority?'higher_priority':'standard_review',
            supplierPlusShippingCents:row.unitCostCents+row.shipping.costCents});
          counts.accepted++;if(shipping.targetMet)counts.targetDeliveryMet++;if(higherPriority)counts.higherPriority++;
        }else counts.invalidCandidate++;
      }
    }
  }
  const result=unique(rows);onProgress({...counts});return result;
}
async function syncCobra({apiKey,postalCode,province,keyword,fetcher=fetch,...opts}) {
  const key=text(apiKey,100);
  if(!key||!/^cc_(test|live)_[A-Za-z0-9_-]{40}$/.test(key))throw Error('Cobra reseller key is not configured');
  if(!/^\d{4}$/.test(postalCode)||!['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape'].includes(province))throw Error('SA province and postcode required');
  const mode=key.startsWith('cc_live_')?'live':'sandbox';
  const {maxPages,maxProducts}=limits(opts);
  const request=transport({base:COBRA,fetcher,mode,maxRequests:1+2*maxPages});
  const call=(path,params={})=>request(path,{...params,headers:{Authorization:'Bearer '+key}});
  const me=await call('/me');
  if(me?.account?.mode!==mode||me?.key?.mode!==mode||!['catalogue:read','stock:read'].every(s=>me.key.scopes?.includes(s)))
    throw Error('Cobra account mode or required scopes not confirmed');
  if(mode==='live'&&(!me.account.liveEnabled||!me.account.dropshipEnabled))throw Error('Cobra live dropshipping is not approved');
  const rows=[],observedAt=new Date().toISOString(),seen=new Set(),cursors=new Set();
  let cursor=null,scanned=0;
  for(let page=1;page<=maxPages&&scanned<maxProducts;page++){
    const data=await call('/products',{query:{limit:Math.min(50,maxProducts-scanned),include:'details',in_stock:true,q:keyword||null,cursor}});
    const products=list(data.data);if(typeof data.hasMore!=='boolean'||products.length>50)throw Error('Cobra pagination invalid');
    scanned+=products.length;
    const eligible=products.filter(p=>p?.status==='active'&&p.orderable===true&&p.quoteOnly===false&&['in_stock','low_stock'].includes(p.availability)&&text(p.code,40)&&
      retailCategory([...(Array.isArray(p.category?.path)?p.category.path:[]),p.category?.name,p.name].join(' ')));
    for(const p of eligible){if(seen.has(p.code))throw Error('Cobra duplicate product code');seen.add(p.code);}
    if(eligible.length){
      const availability=await call('/availability',{body:{items:eligible.map(p=>({code:p.code,quantity:1})),destination:{type:'dropship',province,postalCode}}});
      const checked=list(availability.data);
      for(const p of eligible){
        const matches=checked.filter(a=>a.code===p.code);
        if(matches.length!==1)throw Error('Cobra stock response does not match requested codes');
        const a=matches[0];
        if(a.orderable!==true||a.canFulfil!==true||a.quantity!==1||!['in_stock','low_stock'].includes(a.status))continue;
        const lead=a.delivery?.leadTimeDays;
        const days=Number.isInteger(lead?.min)&&Number.isInteger(lead?.max)&&lead.min>=0&&lead.max>=lead.min?{min:lead.min,max:lead.max}:null;
        rows.push(candidate('cobra',{vendorId:p.code,sku:p.code,title:p.name,category:[...(p.category?.path??[]),p.category?.name].filter(Boolean).join(' / '),
          imageUrl:p.images?.[0]?.url,unitCostCents:cents(a.price?.unitPrice?.inclVat),currency:'ZAR',stockQuantity:a.stock?.total?.quantity,stockCapped:a.stock?.total?.capped,
          shipping:{country:'ZA',postalCode,province,estimatedWorkingDays:days,costCents:null,quotedAt:observedAt,quantity:1}},observedAt,mode));
      }
    }
    if(!data.hasMore)break;
    if(!text(data.nextCursor,200)||cursors.has(data.nextCursor)||!products.length)throw Error('Cobra cursor invalid');
    cursor=data.nextCursor;cursors.add(cursor);
  }
  return unique(rows);
}
// Parse only approved CSV exports. Mapping comes from the supplier's actual schema.
function parseCSV(input) {
  if(typeof input!=='string'||Buffer.byteLength(input)>MAX_BODY)throw Error('Feed too large or invalid');
  input=input.replace(/^\uFEFF/,'');
  const rows=[];let row=[],field='',quoted=false,closed=false;
  function push(){row.push(field);field='';closed=false;}
  function end(){push();if(row.length!==1||row[0]!=='')rows.push(row);row=[];}
  for(let i=0;i<input.length;i++){
    const c=input[i];
    if(quoted){if(c==='"'){if(input[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
    if(c===','){push();continue;}
    if(c==='\r'||c==='\n'){if(c==='\r'&&input[i+1]==='\n')i++;end();continue;}
    if(closed)throw Error('Invalid CSV after closing quote');
    if(c==='"'){if(field!=='')throw Error('Invalid CSV quote');quoted=true;}else field+=c;
  }
  if(quoted)throw Error('Unclosed CSV quote');
  if(field!==''||row.length||closed)end();
  if(!rows.length)throw Error('Empty CSV');
  const headers=rows.shift().map(s=>s.trim());
  if(headers.some(h=>!h)||new Set(headers).size!==headers.length||rows.some(r=>r.length!==headers.length))throw Error('Invalid CSV headers or row width');
  return {headers,rows:rows.map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]])))};
}
function syncGadgetGyz(csv,mapping) {
  const {headers,rows}=parseCSV(csv);
  const keys=['sku','title','category','imageUrl','unitCost','stockQuantity'];
  if(mapping?.currency!=='ZAR'||mapping?.priceUnit!=='major'||keys.some(k=>typeof mapping.columns?.[k]!=='string'||!headers.includes(mapping.columns[k])))
    throw Error('Approved GadgetGyz feed and exact ZAR field mapping required');
  const observedAt=new Date().toISOString();
  return unique(rows.map(row=>{
    const get=k=>row[mapping.columns[k]];
    return candidate('gadgetgyz',{vendorId:get('sku'),sku:get('sku'),title:get('title'),category:get('category'),imageUrl:get('imageUrl'),
      unitCostCents:cents(get('unitCost')),currency:'ZAR',stockQuantity:get('stockQuantity')},observedAt,'approved_feed');
  }));
}
// No assumed exchange rates, tax, shipping, or payment fees. Operator must confirm total landed cost.
function proposedRetailCents({landedCents,markupBps,paymentFeeBps,fixedFeeCents}) {
  if(![landedCents,markupBps,paymentFeeBps,fixedFeeCents].every(Number.isSafeInteger)||landedCents<1||markupBps<0||markupBps>10000||
    paymentFeeBps<0||paymentFeeBps>=10000||fixedFeeCents<0)throw Error('Confirmed landed cost and fee assumptions required');
  const numerator=BigInt(landedCents)*BigInt(10000+markupBps)+BigInt(fixedFeeCents)*10000n;
  const den=BigInt(10000-paymentFeeBps),result=Number((numerator+den-1n)/den);
  if(!Number.isSafeInteger(result))throw Error('Proposed price out of range');
  return result;
}
module.exports={syncCJ,cjToken,syncCobra,syncGadgetGyz,parseCSV,proposedRetailCents,retailCategory,cents,cjShippingOptions};
