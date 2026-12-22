'use strict';
// Exact-variant reconfirmation in private staging, with no supplier order API.
const fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const A=require('./catalogue.cjs'),M=require('./manager.cjs');
const BASE='https://developers.cjdropshipping.com/api2.0/v1';
const hash=x=>createHash('sha256').update(x).digest('hex');
const text=(x,max=200)=>typeof x==='string'&&x.trim().length>0&&x.length<=max;
const array=x=>{if(!Array.isArray(x))throw Error('unexpected_supplier_schema');return x;};
const stockQty=x=>typeof x==='string'&&/^\d{1,9}$/.test(x)?Number(x):x;
const routes=new Set(['/product/variant/queryByVid','/product/query','/product/listV2','/product/stock/queryByVid','/logistic/freightCalculate']);
function client(token,{fetcher=fetch,delayMs=1400,maxRequests=150}={}){
 if(!text(token,4096))throw Error('invalid_token');
 let count=0,last=0;
 return async (route,query={},body)=>{
  if(!routes.has(route)||++count>maxRequests)throw Error('request_budget_or_route');
  if((route==='/logistic/freightCalculate')!==(body!==undefined))throw Error('invalid_method');
  const url=new URL(BASE+route);
  for(const [k,v] of Object.entries(query))url.searchParams.set(k,String(v));
  const wait=last+delayMs-Date.now();if(wait>0)await sleep(wait);last=Date.now();
  const r=await fetcher(url,{method:body?'POST':'GET',headers:{Accept:'application/json','CJ-Access-Token':token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error('supplier_http_'+r.status);
  const chunks=[];let length=0;
  for await(const chunk of r.body){length+=chunk.byteLength;if(length>8*1024*1024)throw Error('supplier_response_limit');chunks.push(Buffer.from(chunk));}
  const e=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(e.code!==200||e.result!==true||e.data==null)throw Error('supplier_envelope_rejected');
  return e.data;
 };
}
async function refreshOne(t,call,{postalCode='4001',targetDays=21}={}){
 if(!text(t.vendorId)||!text(t.sku)||!/^\d{4}$/.test(postalCode))throw Error('invalid_target');
 const vid=t.vendorId;
 const v=await call('/product/variant/queryByVid',{vid});
 if(v?.vid!==vid||!text(v.pid)||!text(v.variantSku)||!A.cents(v.variantSellPrice))return {reason:'variant_identity_or_price_unconfirmed'};
 // Product details provide the parent SPU. Listing confirms sale/public
 // eligibility separately. Query only the real parent; never substitute a hit.
 const parent=await call('/product/query',{pid:v.pid});
 if(parent?.pid!==v.pid||!text(parent.productSku))return {reason:'parent_identity_unconfirmed'};
 const results=await call('/product/listV2',{page:1,size:20,keyWord:parent.productSku,features:'enable_category',countryCode:'CN',verifiedWarehouse:1,startWarehouseInventory:1});
 const matches=array(results.content).flatMap(x=>array(x.productList)).filter(p=>p?.id===v.pid);
 if(matches.length!==1)return {reason:'parent_listing_not_exact'};
 const p=matches[0];
 if(String(p.saleStatus)!=='3'||String(p.authorityStatus)!=='1')return {reason:'not_public_or_on_sale'};
 const category=[p.oneCategoryName,p.twoCategoryName,p.threeCategoryName].filter(x=>typeof x==='string').join(' / ');
 const title=v.variantNameEn||p.nameEn;
 if(!text(category,500)||!text(title,300)||!A.retailCategory(category+' '+title))return {reason:'category_not_suitable'};
 const rows=array(await call('/product/stock/queryByVid',{vid}));
 const stocks=rows.filter(s=>s?.vid===vid&&s.countryCode==='CN'&&Number.isSafeInteger(stockQty(s.cjInventoryNum))&&stockQty(s.cjInventoryNum)>0);
 if(stocks.length!==1)return {reason:'direct_warehouse_stock_unconfirmed'};
 const quotes=await call('/logistic/freightCalculate',{}, {startCountryCode:'CN',endCountryCode:'ZA',zip:postalCode,products:[{quantity:1,vid}]});
 const shipping=A.cjShippingOptions(array(quotes),targetDays);
 if(!shipping.selected)return {reason:'shipping_quote_unavailable'};
 const now=new Date().toISOString();
 const row={id:hash('cj\0'+vid),provider:'cj',sourceMode:'live',state:'review_required',publicationAllowed:false,orderable:false,vendorId:vid,sku:v.variantSku,title,category,imageUrl:v.variantImage||p.bigImage,unitCostCents:A.cents(v.variantSellPrice),currency:'USD',stockQuantity:stockQty(stocks[0].cjInventoryNum),stockCapped:false,shippingStatus:'quoted',observedAt:now,shipping:{...shipping.selected,currency:'USD',country:'ZA',postalCode,quantity:1,originCountry:'CN',quotedAt:now}};
 try{M.normalize(row,'cj','live');}catch{return {reason:'invalid_catalogue_candidate'};}
 return {row,reason:'refreshed'};
}
async function batch(targets,call,opts={}){
 if(!Array.isArray(targets)||targets.length<1||targets.length>30||targets.some(t=>!t||!text(t.vendorId)||!text(t.sku))||new Set(targets.map(t=>t.vendorId)).size!==targets.length)throw Error('invalid_targets');
 const entries=[],results=[];let stopped=false;
 for(const t of targets){
  const key=hash('cj\0live\0'+t.vendorId);
  if(stopped){results.push({key,reason:'not_checked_after_supplier_error'});continue;}
  try{const {row,reason}=await refreshOne(t,call,opts);if(row)entries.push(row);results.push({key,reason,...(row?{observedAt:row.observedAt}:{})});}
  catch(e){stopped=true;results.push({key,reason:/^supplier_http_[0-9]{3}$/.test(e.message)?e.message:'supplier_request_or_schema_error'});}
 }
 return {entries,results,stopped};
}
async function readPrivate(f,max=65536){
 const st=await fs.lstat(f);
 if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o077)||st.size>max)throw Error('unsafe_private_file');
 return fs.readFile(f,'utf8');
}
async function atomic(f,v){
 const temp=f+'.'+randomUUID()+'.tmp';
 try{await fs.writeFile(temp,JSON.stringify(v)+'\n',{flag:'wx',mode:0o600});await fs.rename(temp,f);}
 finally{await fs.rm(temp,{force:true});}
}
async function main(){
 process.umask(0o077);
 const [dir,keyfile,targetFile]=process.argv.slice(2);
 if(process.getuid()===0||dir!=='/var/lib/teyza-cj-pilot-144/staging'||keyfile!=='/var/lib/teyza-cj-pilot-144/cj-api.key'||!targetFile||process.argv.length!==5)throw Error('invalid_runtime');
 const st=await fs.lstat(dir);if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077)||await fs.realpath(dir)!==dir)throw Error('unsafe_stage');
 const targets=JSON.parse(await readPrivate(targetFile));
 const lock=path.join(dir,'.cj.lock'),fd=await fs.open(lock,'wx',0o600);
 try{
  const key=(await readPrivate(keyfile,4096)).trim(),fingerprint=hash(key),tokenFile=path.join(dir,'.cj-token.json');
  let token;
  try{const c=JSON.parse(await readPrivate(tokenFile,16384));if(c.fingerprint===fingerprint&&Date.parse(c.expiry)>Date.now()+300000&&text(c.accessToken,4096))token=c.accessToken;}
  catch(e){if(e.code!=='ENOENT')throw Error('token_cache_review_required');}
  if(!token){const issued=await A.cjToken(key);if(!Number.isFinite(Date.parse(issued.expiry))||Date.parse(issued.expiry)<=Date.now()+300000)throw Error('token_expiry_invalid');await atomic(tokenFile,{...issued,fingerprint});token=issued.accessToken;}
  const r=await batch(targets,client(token));
  const file='cj-expanded-'+randomUUID()+'.json',snapshot={schema:1,provider:'cj',mode:'live',observedAt:new Date().toISOString(),scope:'private_review_batch_not_complete_catalogue',publicationAllowed:false,orderable:false,entries:r.entries};
  M.parseSnapshot(file,JSON.stringify(snapshot));
  await atomic(path.join(dir,file),snapshot);
  await atomic(targetFile+'.result',{snapshot:file,refreshed:r.entries.length,results:r.results,stopped:r.stopped,observedAt:snapshot.observedAt});
  console.log(JSON.stringify({snapshot:file,attempted:targets.length,refreshed:r.entries.length,unconfirmed:targets.length-r.entries.length,stopped:r.stopped,publicationAllowed:false,orderable:false}));
 }finally{await fd.close();await fs.rm(lock,{force:true});}
}
if(require.main===module)main().catch(()=>{console.error('Exact CJ refresh stopped; check service account, private locks and supplier access. No publication.');process.exitCode=1;});
module.exports={client,refreshOne,batch};
