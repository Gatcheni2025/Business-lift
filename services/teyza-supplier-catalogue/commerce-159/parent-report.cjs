'use strict';
// Operator-only read-only report: no orders, payments, publication or database writes.
// Uses the existing unprivileged CJ service's verified cached token, and
// locks its existing staging directory while doing bounded variant lookups.
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');
const {createHash}=require('node:crypto'),{setTimeout:sleep}=require('node:timers/promises');
const {DatabaseSync}=require('node:sqlite'),{retailCategory}=require('../catalogue.cjs');
const DB='/var/lib/teyza-supplier-manager/catalogue.sqlite';
const STAGE='/var/lib/teyza-cj-pilot-144/staging';
const KEY='/var/lib/teyza-cj-pilot-144/cj-api.key';
const LIMIT=110,ROOT='https://developers.cjdropshipping.com/api2.0/v1/product/variant/queryByVid';
const text=(s,max=200)=>typeof s==='string'&&s.trim()&&s.length<=max;
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const fresh=(s,now)=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&Date.parse(s)<=now&&now-Date.parse(s)<86400000;
function potential(p,now){
 return p?.provider==='cj'&&p.mode==='live'&&p.currency==='USD'&&text(p.vendorId)&&text(p.sku)&&
 text(p.title,300)&&text(p.category,500)&&retailCategory(p.title+' '+p.category)&&
 /^[a-f0-9]{64}$/.test(p.fingerprint||'')&&int(p.unitCostCents,1,100000000)&&
 int(p.stockQuantity,10,1000000000)&&fresh(p.observedAt,now)&&
 p.shipping?.currency==='USD'&&p.shipping.country==='ZA'&&p.shipping.quantity===1&&
 /^\d{4}$/.test(p.shipping.postalCode)&&int(p.shipping.costCents,0,100000000)&&
 int(p.shipping.maximumDays,1,21)&&fresh(p.shipping.quotedAt,now)&&!['hold','rejected'].includes(p.review);
}
function targets(rows,now){
 if(!Array.isArray(rows)||rows.length>20000)throw Error('Invalid input');
 const ids=new Set(),groups=new Map(),candidates=rows.filter(p=>potential(p,now));
 for(const p of candidates){
  if(ids.has(p.vendorId))throw Error('Duplicate candidate');
  ids.add(p.vendorId);
  const group=p.category.toLowerCase().split('/')[0].trim();
  if(!groups.has(group))groups.set(group,[]);
  groups.get(group).push(p);
 }
 // Prefer shorter delivery, then lower combined USD cost; round-robin categories.
 const lists=[...groups.values()];for(const g of lists)g.sort((a,b)=>a.shipping.maximumDays-b.shipping.maximumDays||
   (a.unitCostCents+a.shipping.costCents)-(b.unitCostCents+b.shipping.costCents)||b.stockQuantity-a.stockQuantity||a.vendorId.localeCompare(b.vendorId));
 const selected=[];while(selected.length<LIMIT&&lists.some(g=>g.length)){
  for(const g of lists){if(g.length&&selected.length<LIMIT)selected.push(g.shift());}
 }
 return {candidateVariants:rows.length,logisticallyPotential:candidates.length,selected};
}
async function identify(rows,lookup,now=Date.now()){
 const t=targets(rows,now),parents=new Map(),unconfirmed=[];let attempted=0,stopped=false;
 for(const p of t.selected){
  try{
   attempted++;const v=await lookup(p.vendorId);
   if(v?.vid!==p.vendorId||v.variantSku!==p.sku||!text(v.pid)){unconfirmed.push(p.vendorId);continue;}
   const rec={...p,parentId:v.pid,parentVerified:true,parentObservedAt:new Date(now).toISOString(),parentEvidence:'CJ variant lookup: '+p.vendorId};
   // Retain all checked variants under the verified supplier parent for price review.
   if(!parents.has(v.pid))parents.set(v.pid,[]);parents.get(v.pid).push(rec);
  }catch{stopped=true;break;}
 }
 return {candidateVariants:t.candidateVariants,logisticallyPotential:t.logisticallyPotential,attempted,
  verifiedDistinctParents:parents.size,verifiedVariants:[...parents.values()].flat().length,
  identityUnconfirmed:unconfirmed.length,stopped,notChecked:t.logisticallyPotential-attempted,
  parents:[...parents.entries()].map(([parentId,variants])=>({parentId,variants})),
  commercialApproval:false,publicationAllowed:false,orderable:false};
}
function exportRows(){
 if(process.getuid()!==0)throw Error('Operator privileges required');
 const db=new DatabaseSync(DB,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  const rows=db.prepare("SELECT fingerprint, data, review FROM products WHERE provider='cj' AND mode='live' ORDER BY key").all().map(row=>{
    const p=JSON.parse(row.data),s=p.shipping;
    return {provider:p.provider,mode:p.mode,currency:p.currency,vendorId:p.vendorId,sku:p.sku,title:p.title,category:p.category,
      fingerprint:row.fingerprint,unitCostCents:p.unitCostCents,stockQuantity:p.stockQuantity,observedAt:p.observedAt,
      review:row.review,shipping:s?{currency:s.currency,country:s.country,quantity:s.quantity,postalCode:s.postalCode,costCents:s.costCents,
      maximumDays:s.maximumDays,estimatedDays:s.estimatedDays,quotedAt:s.quotedAt}:null};
  });db.exec('COMMIT');process.stdout.write(JSON.stringify(rows));
 }finally{db.close();}
}
async function privateRead(f,max){
 const fd=await fsp.open(f,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=await fd.stat();if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o077)||st.size>max)throw Error('Unsafe private file');return fd.readFile('utf8');}
 finally{await fd.close();}
}
async function runIdentify(){
 if(process.getuid()===0)throw Error('Use CJ service account');
 const dir=await fsp.lstat(STAGE);
 if(!dir.isDirectory()||dir.uid!==process.getuid()||(dir.mode&0o077)||await fsp.realpath(STAGE)!==STAGE)throw Error('Unsafe staging directory');
 let bytes=0;const chunks=[];for await(const c of process.stdin){bytes+=c.length;if(bytes>4*1024*1024)throw Error('Input too large');chunks.push(c);}
 const rows=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 const lock=path.join(STAGE,'.cj.lock'),fd=await fsp.open(lock,'wx',0o600);
 try{
  const token=JSON.parse(await privateRead(path.join(STAGE,'.cj-token.json'),16384));
  const keyFingerprint=createHash('sha256').update((await privateRead(KEY,4096)).trim()).digest('hex');
  if(token.fingerprint!==keyFingerprint||!text(token.accessToken,4096)||
     Date.parse(token.expiry)<=Date.now()+600000||!Number.isFinite(Date.parse(token.expiry)))throw Error('Existing CJ token is no longer fresh; leave refresh to existing importer');
  let count=0,last=0;
  const lookup=async(vid)=>{
   if(!text(vid)||++count>LIMIT)throw Error('Request limit');
   const wait=last+1600-Date.now();if(wait>0)await sleep(wait);last=Date.now();
   const url=new URL(ROOT);url.searchParams.set('vid',vid);
   const r=await fetch(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(20000),
     headers:{Accept:'application/json','CJ-Access-Token':token.accessToken}});
   if(!r.ok)throw Error('Supplier request rejected');
   const chunks=[];let bytes=0;for await(const c of r.body){bytes+=c.byteLength;if(bytes>2*1024*1024)throw Error('Response too large');chunks.push(Buffer.from(c));}
   const e=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(e?.code!==200||e.result!==true||!e.data)throw Error('Supplier lookup rejected');
   return e.data;
  };
  const result=await identify(rows,lookup);
  // Deliberately omit any supplier URLs, keys, tokens, personal details, or price policy guesses.
  console.log(JSON.stringify({...result,parents:undefined}));
  for(const {parentId,variants} of result.parents){
   for(const p of variants){
    console.log(JSON.stringify({parentId,variant:p.vendorId,sku:p.sku,title:p.title,category:p.category,
     fingerprint:p.fingerprint,stock:p.stockQuantity,unitUSDc:p.unitCostCents,
     freightUSDc:p.shipping.costCents,transitDays:p.shipping.estimatedDays,postcode:p.shipping.postalCode,
     observedAt:p.observedAt,quotedAt:p.shipping.quotedAt,parentObservedAt:p.parentObservedAt,review:p.review}));
   }
  }
 }finally{await fd.close();await fsp.rm(lock,{force:true});}
}
if(require.main===module){
 (async()=>{
  if(process.argv.length!==3)throw Error('Invalid invocation');
  if(process.argv[2]==='export')exportRows();else if(process.argv[2]==='identify')await runIdentify();else throw Error('Invalid invocation');
 })().catch(()=>{console.error('Parent report unavailable: check existing CJ refresh, private token and staging lock; no order, payment or publication changed.');process.exitCode=1;});
}
module.exports={targets,identify};
