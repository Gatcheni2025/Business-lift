'use strict';
// Bounded catalogue/stock/freight sourcing only. No payment, purchase or publication.
const fs=require('node:fs/promises'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const A=require('./catalogue.cjs'),M=require('./manager.cjs');
const KEYWORDS=['laptop sleeve','packing cubes','travel toiletry bag','crossbody bag','makeup brush set','desk cable organizer'];
const limits={maxPages:1,maxProducts:6,maxVariants:1};
const STAGE='/var/lib/teyza-cj-pilot-144/staging';
const KEY='/var/lib/teyza-cj-pilot-144/cj-api.key';
const routes=new Map([['/api2.0/v1/authentication/getAccessToken','POST'],['/api2.0/v1/product/listV2','GET'],['/api2.0/v1/product/variant/query','GET'],['/api2.0/v1/product/stock/queryByVid','GET'],['/api2.0/v1/logistic/freightCalculate','POST']]);
function boundedFetcher(fetcher=fetch,{delayMs=1400,maxRequests=115}={}){
 let count=0,last=0;
 const call=async(raw,opts={})=>{
  const url=new URL(raw);
  if(url.origin!=='https://developers.cjdropshipping.com'||url.username||url.password||url.hash||routes.get(url.pathname)!==opts.method||++count>maxRequests)throw Error('Sourcing route or request budget rejected');
  const wait=last+delayMs-Date.now();if(wait>0)await sleep(wait);last=Date.now();
  return fetcher(url,{...opts,redirect:'error'});
 };
 call.count=()=>count;return call;
}
function screen(p,{now=Date.now(),minStock=10,maxDays=21,maxFreightBps=7000}={}){
 const reasons=[];
 if(p.provider!=='cj'||p.mode!=='live'||!M.isFresh(p.observedAt,now))reasons.push('source_or_stock_stale');
 if(!Number.isSafeInteger(p.stockQuantity)||p.stockQuantity<minStock)reasons.push('low_stock');
 const s=p.shipping;
 if(!s||s.postalCode!=='4001'||s.quantity!==1||!M.isFresh(s.quotedAt,now)||!Number.isSafeInteger(s.maximumDays)||s.maximumDays<1)reasons.push('shipping_unconfirmed');
 else if(s.maximumDays>maxDays)reasons.push('delivery_above_target');
 const ratio=s&&Number.isSafeInteger(s.costCents)&&s.costCents>=0&&Number.isSafeInteger(p.unitCostCents)&&p.unitCostCents>0?Math.ceil(s.costCents/(s.costCents+p.unitCostCents)*10000):null;
 if(ratio===null||ratio>maxFreightBps)reasons.push('shipping_cost_high_or_unconfirmed');
 if(!A.retailCategory(p.title+' '+p.category))reasons.push('category_rejected');
 // Still requires human product safety and intellectual-property review.
 return {potential:reasons.length===0,blockers:reasons,freightSharePercent:ratio===null?null:ratio/100};
}
async function discover(token,{fetcher,search=A.syncCJ,keywords=KEYWORDS}={}){
 const rows=new Map(),batches=[];let stopped=false;
 for(const keyword of keywords){
  try{
   const results=await search({accessToken:token,keyword,postalCode:'4001',province:'KwaZulu-Natal',warehouseCountry:'CN',targetDeliveryDays:21,minPriorityStock:10,delayMs:0,fetcher,...limits});
   for(const p of results){
    M.normalize(p,'cj','live');
    const old=rows.get(p.vendorId);
    if(!old||Date.parse(p.observedAt)>=Date.parse(old.observedAt))rows.set(p.vendorId,p);
   }
   batches.push({keyword,observations:results.length});
  }catch(e){batches.push({keyword,failed:true});stopped=true;break;}
 }
 return {entries:[...rows.values()],batches,stopped};
}
async function readPrivate(f,max=65536){
 const fd=await fs.open(f,require('node:fs').constants.O_RDONLY|require('node:fs').constants.O_NOFOLLOW);
 try{const st=await fd.stat();if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o077)||st.size>max)throw Error('unsafe private input');return fd.readFile('utf8');}
 finally{await fd.close();}
}
async function atomic(f,v){
 const temp=f+'.'+randomUUID()+'.tmp';
 try{await fs.writeFile(temp,JSON.stringify(v)+'\n',{flag:'wx',mode:0o600});await fs.rename(temp,f);}
 finally{await fs.rm(temp,{force:true});}
}
async function main(){
 process.umask(0o077);
 if(process.getuid()===0||process.argv.length!==2)throw Error('Use existing unprivileged sourcing account');
 const st=await fs.lstat(STAGE);if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077)||await fs.realpath(STAGE)!==STAGE)throw Error('Unsafe stage');
 const lock=path.join(STAGE,'.cj.lock'),fd=await fs.open(lock,'wx',0o600);
 try{
  const key=(await readPrivate(KEY,4096)).trim();if(!key)throw Error('Missing private key');
  const fingerprint=createHash('sha256').update(key).digest('hex'),tokenFile=path.join(STAGE,'.cj-token.json');
  const fetcher=boundedFetcher();let token;
  try{const c=JSON.parse(await readPrivate(tokenFile,16384));if(c.fingerprint===fingerprint&&Date.parse(c.expiry)>Date.now()+300000&&typeof c.accessToken==='string'&&c.accessToken.length>0&&c.accessToken.length<=4096)token=c.accessToken;}
  catch(e){if(e.code!=='ENOENT')throw Error('Token cache needs review');}
  if(!token){const t=await A.cjToken(key,{fetcher});if(!Number.isFinite(Date.parse(t.expiry))||Date.parse(t.expiry)<=Date.now()+300000)throw Error('Invalid token expiry');await atomic(tokenFile,{...t,fingerprint});token=t.accessToken;}
  const result=await discover(token,{fetcher}),file='cj-expanded-'+randomUUID()+'.json';
  const snapshot={schema:1,provider:'cj',mode:'live',observedAt:new Date().toISOString(),scope:'private_review_batch_not_complete_catalogue',publicationAllowed:false,orderable:false,entries:result.entries};
  M.parseSnapshot(file,JSON.stringify(snapshot));
  await atomic(path.join(STAGE,file),snapshot);
  const normalized=result.entries.map(p=>M.normalize(p,'cj','live'));
  const report={snapshot:file,attemptedKeywords:result.batches,stopped:result.stopped,requests:fetcher.count(),candidates:normalized.length,passesLogistics:normalized.filter(p=>screen(p).potential).length,publicationAllowed:false,orderable:false};
  // stdout is an operator-only summary; no secrets, supplier URLs or keys.
  console.log(JSON.stringify(report));
 }finally{await fd.close();await fs.rm(lock,{force:true});}
}
if(require.main===module)main().catch(()=>{console.error('Private sourcing stopped: check account access, lock and rate limit; no publication or purchase.');process.exitCode=1;});
module.exports={screen,boundedFetcher,discover,KEYWORDS,limits};
