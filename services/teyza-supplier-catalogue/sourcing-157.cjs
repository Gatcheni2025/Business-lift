'use strict';
// First commercial sourcing pass: verified existing variant -> exact parent -> alternatives.
// Private evidence only. No order, payment or catalogue publication routes.
const fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const A=require('./catalogue.cjs'),M=require('./manager.cjs');
const {screen}=require('./sourcing-156.cjs');
const STAGE='/var/lib/teyza-cj-pilot-144/staging', KEY='/var/lib/teyza-cj-pilot-144/cj-api.key';
const MAX_TARGETS=7, MAX_VARIANTS=5, MAX_REQUESTS=115, POSTCODE='4001';
const hash=x=>createHash('sha256').update(x).digest('hex');
const text=(x,max=200)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const array=x=>{if(!Array.isArray(x))throw Error('invalid_supplier_array');return x;};
const stockQty=x=>typeof x==='string'&&/^\d{1,9}$/.test(x)?Number(x):x;
const methods=new Map([['/authentication/getAccessToken','POST'],['/product/variant/queryByVid','GET'],['/product/query','GET'],['/product/listV2','GET'],['/product/variant/query','GET'],['/product/stock/queryByVid','GET'],['/logistic/freightCalculate','POST']]);
function bounded(fetcher=fetch,{delayMs=1400,maxRequests=MAX_REQUESTS}={}){
  let count=0,last=0;
  const f=async(raw,opts={})=>{
    const u=new URL(raw);
    if(u.origin!=='https://developers.cjdropshipping.com'||u.username||u.password||u.hash||!u.pathname.startsWith('/api2.0/v1')||methods.get(u.pathname.slice('/api2.0/v1'.length))!==opts.method||count>=maxRequests)throw Error('route_or_budget_rejected');
    count++;
    const wait=last+delayMs-Date.now();if(wait>0)await sleep(wait);last=Date.now();
    return fetcher(u,{...opts,redirect:'error',signal:AbortSignal.timeout(20000)});
  };
  f.count=()=>count;return f;
}
function client(token,fetcher){
  if(!text(token,4096))throw Error('invalid_token');
  return async(route,query={},body)=>{
    if(route==='/authentication/getAccessToken'||!methods.has(route)||methods.get(route)!==(body===undefined?'GET':'POST'))throw Error('route_rejected');
    const u=new URL('https://developers.cjdropshipping.com/api2.0/v1'+route);
    for(const [k,v] of Object.entries(query))u.searchParams.set(k,String(v));
    const r=await fetcher(u,{method:methods.get(route),headers:{Accept:'application/json','CJ-Access-Token':token,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    if(!r.ok)throw Error('supplier_http_'+r.status);
    const chunks=[];let bytes=0;
    for await(const c of r.body){bytes+=c.byteLength;if(bytes>8*1024*1024)throw Error('supplier_response_limit');chunks.push(Buffer.from(c));}
    const e=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(e?.code!==200||e.result!==true||e.data==null)throw Error('supplier_rejected');
    return e.data;
  };
}
function selectTargets(rows,offset=0){
  if(!Array.isArray(rows)||rows.length>20000||!Number.isSafeInteger(offset)||offset<0||offset>20000)throw Error('invalid_targets');
  const unique=new Map();
  for(const p of rows){
    if(p?.provider!=='cj'||p.mode!=='live'||!text(p.vendorId)||!text(p.sku)||!text(p.title,300)||!Number.isSafeInteger(p.stockQuantity)||p.stockQuantity<0)throw Error('invalid_catalogue_target');
    if(unique.has(p.vendorId))throw Error('duplicate_target');
    unique.set(p.vendorId,{vendorId:p.vendorId,sku:p.sku,stock:p.stockQuantity,seasonal:/christmas|holiday decor|festive|prank gift/i.test(p.title)});
  }
  // Year-round stock-qualified first; seasonal targets remain available at the end.
  return [...unique.values()].sort((a,b)=>Number(a.seasonal)-Number(b.seasonal)||Number(b.stock>=10)-Number(a.stock>=10)||b.stock-a.stock||a.vendorId.localeCompare(b.vendorId)).slice(offset,offset+MAX_TARGETS);
}
function variantsFor(v,raw){
  const seen=new Set(), valid=[];
  for(const x of array(raw)){
    if(x?.pid!==v.pid||!text(x.vid)||!text(x.variantSku)||!A.cents(x.variantSellPrice))continue;
    if(seen.has(x.vid))throw Error('duplicate_supplier_variant');seen.add(x.vid);valid.push(x);
  }
  // Recheck known variant, then cheaper alternatives; a price is not stock evidence.
  return valid.sort((a,b)=>Number(b.vid===v.vid)-Number(a.vid===v.vid)||A.cents(a.variantSellPrice)-A.cents(b.variantSellPrice)||a.vid.localeCompare(b.vid)).slice(0,MAX_VARIANTS);
}
async function review(targets,call){
  if(!Array.isArray(targets)||targets.length>MAX_TARGETS||targets.some(x=>!x||!text(x.vendorId)||!text(x.sku))||new Set(targets.map(x=>x.vendorId)).size!==targets.length)throw Error('invalid_batch');
  const rows=new Map(),processedParents=new Set(),reasons={};let stopped=false,attempted=0;
  function mark(reason){reasons[reason]=(reasons[reason]||0)+1;}
  for(const t of targets){
    if(stopped){mark('not_checked_after_supplier_error');continue;}
    attempted++;
    try{
      const v=await call('/product/variant/queryByVid',{vid:t.vendorId});
      if(v?.vid!==t.vendorId||!text(v.pid)||v.variantSku!==t.sku){mark('variant_identity_unconfirmed');continue;}
      if(processedParents.has(v.pid)){mark('parent_already_checked');continue;}
      processedParents.add(v.pid);
      const parent=await call('/product/query',{pid:v.pid});
      if(parent?.pid!==v.pid||!text(parent.productSku)){mark('parent_identity_unconfirmed');continue;}
      const list=await call('/product/listV2',{page:1,size:20,keyWord:parent.productSku,features:'enable_category',countryCode:'CN',verifiedWarehouse:1,startWarehouseInventory:1});
      const matches=array(list.content).flatMap(x=>array(x.productList)).filter(p=>p?.id===v.pid);
      if(matches.length!==1){mark('parent_listing_not_exact');continue;}
      const p=matches[0],category=[p.oneCategoryName,p.twoCategoryName,p.threeCategoryName].filter(x=>typeof x==='string').join(' / ');
      if(String(p.saleStatus)!=='3'||String(p.authorityStatus)!=='1'||!text(category,500)||!A.retailCategory(category+' '+p.nameEn)){mark('parent_not_eligible');continue;}
      const alternatives=variantsFor(v,await call('/product/variant/query',{pid:v.pid}));
      if(!alternatives.length){mark('no_valid_variants');continue;}
      for(const a of alternatives){
        if(rows.has(a.vid)){mark('variant_already_checked');continue;}
        const title=a.variantNameEn||p.nameEn;
        if(!text(title,300)||!A.retailCategory(category+' '+title)){mark('category_not_suitable');continue;}
        const stocks=array(await call('/product/stock/queryByVid',{vid:a.vid})).filter(s=>s?.vid===a.vid&&s.countryCode==='CN'&&Number.isSafeInteger(stockQty(s.cjInventoryNum))&&stockQty(s.cjInventoryNum)>=0);
        if(stocks.length!==1){mark('warehouse_stock_unconfirmed');continue;}
        const stock=stockQty(stocks[0].cjInventoryNum);
        if(stock<10){mark('below_stock_threshold_no_freight_call');continue;}
        const result=A.cjShippingOptions(array(await call('/logistic/freightCalculate',{}, {startCountryCode:'CN',endCountryCode:'ZA',zip:POSTCODE,products:[{quantity:1,vid:a.vid}]})),21);
        if(!result.selected){mark('shipping_unknown');continue;}
        const now=new Date().toISOString(),scope={currency:'USD',country:'ZA',postalCode:POSTCODE,quantity:1,originCountry:'CN',quotedAt:now};
        const row={id:hash('cj\0'+a.vid),provider:'cj',sourceMode:'live',state:'review_required',publicationAllowed:false,orderable:false,vendorId:a.vid,sku:a.variantSku,title,category,imageUrl:a.variantImage||p.bigImage,unitCostCents:A.cents(a.variantSellPrice),currency:'USD',stockQuantity:stock,stockCapped:false,shippingStatus:'quoted',observedAt:now,shipping:{...result.selected,...scope},shippingOptions:result.options.map(s=>({...s,...scope}))};
        try{M.normalize(row,'cj','live');}catch{mark('invalid_candidate');continue;}
        rows.set(a.vid,row);mark('stock_and_freight_confirmed');
      }
    }catch(e){stopped=true;mark(/^supplier_http_\d{3}$/.test(e.message)?e.message:'supplier_or_schema_error');}
  }
  return {entries:[...rows.values()],attempted,reasons,stopped};
}
async function readPrivate(f,max=65536){
  const fd=await fs.open(f,require('node:fs').constants.O_RDONLY|require('node:fs').constants.O_NOFOLLOW);
  try{const st=await fd.stat();if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o077)||st.size>max)throw Error('unsafe_private_file');return fd.readFile('utf8');}finally{await fd.close();}
}
async function atomic(f,v){const tmp=f+'.'+randomUUID()+'.tmp';try{await fs.writeFile(tmp,JSON.stringify(v)+'\n',{flag:'wx',mode:0o600});await fs.rename(tmp,f);}finally{await fs.rm(tmp,{force:true});}}
async function main(){
  process.umask(0o077);
  const [input]=process.argv.slice(2);
  if(process.getuid()===0||process.argv.length!==3||!input||path.dirname(input)!==STAGE||!/^sourcing-157-targets-[0-9a-f-]{36}\.json$/.test(path.basename(input)))throw Error('invalid_service_invocation');
  const st=await fs.lstat(STAGE);if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077)||await fs.realpath(STAGE)!==STAGE)throw Error('unsafe_stage');
  const targets=JSON.parse(await readPrivate(input));
  const lock=path.join(STAGE,'.cj.lock'),fd=await fs.open(lock,'wx',0o600);
  try{
    const key=(await readPrivate(KEY,4096)).trim(),fingerprint=hash(key),tokenFile=path.join(STAGE,'.cj-token.json'),fetcher=bounded();let token;
    try{const c=JSON.parse(await readPrivate(tokenFile,16384));if(c.fingerprint===fingerprint&&Date.parse(c.expiry)>Date.now()+300000&&text(c.accessToken,4096))token=c.accessToken;}
    catch(e){if(e.code!=='ENOENT')throw Error('token_cache_review_required');}
    if(!token){const c=await A.cjToken(key,{fetcher});if(!Number.isFinite(Date.parse(c.expiry))||Date.parse(c.expiry)<=Date.now()+300000)throw Error('invalid_token_expiry');await atomic(tokenFile,{...c,fingerprint});token=c.accessToken;}
    const r=await review(targets,client(token,fetcher)),file='cj-expanded-'+randomUUID()+'.json';
    const snapshot={schema:1,provider:'cj',mode:'live',observedAt:new Date().toISOString(),scope:'private_review_batch_not_complete_catalogue',publicationAllowed:false,orderable:false,entries:r.entries};
    M.parseSnapshot(file,JSON.stringify(snapshot));await atomic(path.join(STAGE,file),snapshot);
    const candidates=r.entries.map(p=>M.normalize(p,'cj','live'));
    console.log(JSON.stringify({snapshot:file,attempted:r.attempted,requests:fetcher.count(),candidates:candidates.length,passesLogistics:candidates.filter(p=>screen(p).potential).length,reasons:r.reasons,stopped:r.stopped,publicationAllowed:false,orderable:false}));
  }finally{await fd.close();await fs.rm(lock,{force:true});}
}
if(require.main===module)main().catch(()=>{console.error('Targeted private sourcing stopped; review supplier account and lock. No checkout or publication.');process.exitCode=1;});
module.exports={bounded,client,selectTargets,variantsFor,review,MAX_TARGETS,MAX_VARIANTS,MAX_REQUESTS};
