'use strict';
// Exact existing CJ browse-only preview repair. No new listing approval, price
// publication, checkout/payment/fulfilment changes or automatic grant extension.
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');
const {createHash,randomUUID}=require('node:crypto'),{setTimeout:sleep}=require('node:timers/promises');
const {DatabaseSync}=require('node:sqlite'),A=require('../catalogue.cjs'),M=require('../manager.cjs');
const DB='/var/lib/teyza-supplier-manager/catalogue.sqlite',GRANT='/etc/teyza-public-preview-157.json';
const STAGE='/var/lib/teyza-cj-pilot-144/staging',KEY='/var/lib/teyza-cj-pilot-144/cj-api.key';
const IMG='/var/lib/teyza-public-catalogue-151/images/';
const hash=x=>createHash('sha256').update(x).digest('hex');
const int=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const qty=v=>typeof v==='string'&&/^\d{1,9}$/.test(v)?Number(v):v;
function normalizedFingerprint(p){return M.hash(JSON.stringify({...p,observedAt:undefined,shipping:p.shipping?{...p.shipping,quotedAt:undefined}:null}));}
function sameProduct(a,b){
 return ['key','provider','mode','vendorId','sku','title','category','imageUrl','currency'].every(k=>a[k]===b[k]);
}
function protectedGrant(){
 const fd=fs.openSync(GRANT,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==0||(st.mode&0o077)||st.size>128000)throw Error('Unsafe grant');return fs.readFileSync(fd,'utf8');}
 finally{fs.closeSync(fd);}
}
function imageOK(file){
 if(typeof file!=='string'||!/^[a-f0-9]{64}\.(jpg|jpeg|png|webp)$/.test(file))return false;
 try{const f=IMG+file,st=fs.lstatSync(f);return st.isFile()&&!st.isSymbolicLink()&&st.uid===0&&(st.mode&0o022)===0&&st.size<=8*1024*1024&&hash(fs.readFileSync(f))===file.split('.')[0];}catch{return false;}
}
function root(){if(process.getuid()!==0)throw Error('Operator account required');}
function prepare(){
 root();const raw=protectedGrant(),g=JSON.parse(raw);
 if(g.schema!==1||g.enabled!==true||!Array.isArray(g.entries)||g.entries.length<1||g.entries.length>10)throw Error('Expected small existing preview grant');
 const db=new DatabaseSync(DB,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  const targets=g.entries.map(a=>{
    if(Date.parse(a.expiresAt)<=Date.now()||!imageOK(a.imageFile)||!a.listingEvidence||!a.imageRightsEvidence)throw Error('Grant not current');
    const r=db.prepare('SELECT fingerprint,review,data FROM products WHERE key=?').get(a.key);
    if(!r||r.fingerprint!==a.fingerprint||!['pending','prepared'].includes(r.review))throw Error('Preview identity changed or held');
    const p=JSON.parse(r.data);
    if(p.provider!=='cj'||p.mode!=='live'||p.currency!=='USD'||p.key!==a.key||
       !/^\d{4}$/.test(p.shipping?.postalCode||'')||normalizedFingerprint(p)!==r.fingerprint)throw Error('Unexpected product evidence');
    return {a,p};
  });db.exec('COMMIT');console.log(JSON.stringify({grantHash:hash(raw),targets}));
 }finally{db.close();}
}
async function recheck(p,call,clock=Date.now){
 const v=await call('/product/variant/queryByVid',{query:{vid:p.vendorId}});
 if(v?.vid!==p.vendorId||v.variantSku!==p.sku||typeof v.pid!=='string'||!v.pid||
   (v.variantNameEn&&v.variantNameEn!==p.title)||(v.variantImage&&v.variantImage!==p.imageUrl))throw Error('Variant identity or image changed');
 const cost=A.cents(v.variantSellPrice);if(!cost)throw Error('Supplier price unconfirmed');
 const stocks=await call('/product/stock/queryByVid',{query:{vid:p.vendorId}});
 if(!Array.isArray(stocks))throw Error('Stock unconfirmed');
 const good=stocks.filter(s=>s.vid===p.vendorId&&s.countryCode==='CN');
 if(good.length!==1||!int(qty(good[0].cjInventoryNum),10,1000000000))throw Error('Insufficient fresh CN stock');
 const stock=qty(good[0].cjInventoryNum),freight=await call('/logistic/freightCalculate',{body:{
    startCountryCode:'CN',endCountryCode:'ZA',zip:p.shipping.postalCode,products:[{vid:p.vendorId,quantity:1}]}});
 const shipping=A.cjShippingOptions(freight,21);
 if(!shipping.targetMet||!shipping.selected)throw Error('No eligible delivery');
 const now=new Date(clock()).toISOString(),scope={currency:'USD',country:'ZA',postalCode:p.shipping.postalCode,quantity:1,originCountry:'CN',quotedAt:now};
 const candidate={id:hash('cj\0'+p.vendorId),provider:'cj',sourceMode:'live',state:'review_required',publicationAllowed:false,orderable:false,
   vendorId:p.vendorId,sku:p.sku,title:p.title,category:p.category,imageUrl:p.imageUrl,unitCostCents:cost,currency:'USD',
   stockQuantity:stock,stockCapped:false,shippingStatus:'quoted',observedAt:now,shipping:{...shipping.selected,...scope},
   shippingOptions:shipping.options.map(x=>({...x,...scope}))};
 const n=M.normalize(candidate,'cj','live');
 if(!sameProduct(p,n))throw Error('Product changed');
 return candidate;
}
async function readPrivate(file,max){
 const fd=await fsp.open(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=await fd.stat();if(!st.isFile()||st.uid!==process.getuid()||(st.mode&0o077)||st.size>max)throw Error('Unsafe file');return fd.readFile('utf8');}
 finally{await fd.close();}
}
async function refresh(){
 if(process.getuid()===0)throw Error('Run as existing unprivileged CJ account');
 const dir=await fsp.lstat(STAGE);
 if(!dir.isDirectory()||dir.uid!==process.getuid()||(dir.mode&0o077)||await fsp.realpath(STAGE)!==STAGE)throw Error('Unsafe stage');
 const chunks=[];let len=0;for await(const c of process.stdin){len+=c.length;if(len>128000)throw Error('Input too large');chunks.push(c);}
 const plan=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(!Array.isArray(plan.targets)||plan.targets.length<1||plan.targets.length>10)throw Error('Invalid plan');
 const lock=path.join(STAGE,'.cj.lock'),fd=await fsp.open(lock,'wx',0o600);
 try{
  const token=JSON.parse(await readPrivate(path.join(STAGE,'.cj-token.json'),16384)),key=(await readPrivate(KEY,4096)).trim();
  if(token.fingerprint!==hash(key)||typeof token.accessToken!=='string'||!token.accessToken||
     !Number.isFinite(Date.parse(token.expiry))||Date.parse(token.expiry)<=Date.now()+300000)throw Error('Existing CJ token not fresh');
  const routes=new Map([['/product/variant/queryByVid','GET'],['/product/stock/queryByVid','GET'],['/logistic/freightCalculate','POST']]);
  let count=0,last=0;
  const call=async(route,{query={},body}={})=>{
    const method=body===undefined?'GET':'POST';
    if(routes.get(route)!==method||++count>30)throw Error('Read-only route/budget rejected');
    const wait=last+1600-Date.now();if(wait>0)await sleep(wait);last=Date.now();
    const url=new URL('https://developers.cjdropshipping.com/api2.0/v1'+route);
    for(const [k,v] of Object.entries(query))url.searchParams.set(k,String(v));
    const r=await fetch(url,{method,redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{Accept:'application/json','CJ-Access-Token':token.accessToken,...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    if(!r.ok)throw Error('Supplier response rejected');
    let len=0;const chunks=[];for await(const c of r.body){len+=c.byteLength;if(len>4*1024*1024)throw Error('Response too large');chunks.push(Buffer.from(c));}
    const j=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(j?.code!==200||j.result!==true||j.data==null)throw Error('CJ lookup rejected');
    return j.data;
  };
  const entries=[];
  for(const {p} of plan.targets)entries.push(await recheck(p,call));
  const name='cj-expanded-'+randomUUID()+'.json',data={schema:1,provider:'cj',mode:'live',observedAt:new Date().toISOString(),scope:'private_review_batch_not_complete_catalogue',publicationAllowed:false,orderable:false,entries};
  M.parseSnapshot(name,JSON.stringify(data));
  const tmp=path.join(STAGE,name+'.tmp');
  try{await fsp.writeFile(tmp,JSON.stringify(data)+'\n',{flag:'wx',mode:0o600});await fsp.rename(tmp,path.join(STAGE,name));}finally{await fsp.rm(tmp,{force:true});}
  console.log(JSON.stringify({name,entries}));
 }finally{await fd.close();await fsp.rm(lock,{force:true});}
}
function finish(planPath,resultPath,newGrantPath){
 root();
 const plan=JSON.parse(fs.readFileSync(planPath,'utf8')),result=JSON.parse(fs.readFileSync(resultPath,'utf8')),raw=protectedGrant();
 if(hash(raw)!==plan.grantHash)throw Error('Preview approvals changed during refresh');
 const g=JSON.parse(raw),db=new DatabaseSync(DB,{readOnly:true});
 if(result.entries.length!==plan.targets.length||!/^cj-expanded-[a-f0-9-]{36}\.json$/.test(result.name))throw Error('Unexpected refresh result');
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  if(db.prepare('SELECT state FROM source_status WHERE filename=?').get(result.name)?.state!=='accepted')throw Error('Private snapshot not accepted');
  const entries=plan.targets.map(({p,a})=>{
    if(Date.parse(a.expiresAt)<=Date.now()||!imageOK(a.imageFile))throw Error('Image or approval expired');
    const candidate=result.entries.find(q=>q.vendorId===p.vendorId),n=M.normalize(candidate,'cj','live');
    const r=db.prepare('SELECT fingerprint,review,data FROM products WHERE key=?').get(p.key);
    if(!r||!['pending','prepared'].includes(r.review)||!sameProduct(p,n)||r.fingerprint!==normalizedFingerprint(n))throw Error('Manager refresh not confirmed');
    const current=JSON.parse(r.data);
    if(!sameProduct(p,current)||!M.isFresh(current.observedAt)||!M.isFresh(current.shipping?.quotedAt)||current.stockQuantity<10||current.shipping?.maximumDays>21)throw Error('Current evidence not eligible');
    return {...a,fingerprint:r.fingerprint};
  });
  db.exec('COMMIT');fs.writeFileSync(newGrantPath,JSON.stringify({...g,entries})+'\n',{mode:0o600,flag:'wx'});
  console.log('Validated refreshed preview grants: '+entries.length+' (original rights and expiry retained)');
 }finally{db.close();}
}
if(require.main===module)(async()=>{
 const [mode,...args]=process.argv.slice(2);if(mode==='prepare'&&!args.length)prepare();else if(mode==='refresh'&&!args.length)await refresh();else if(mode==='finish'&&args.length===3)finish(...args);else throw Error('Invalid invocation');
})().catch(e=>{console.error('Preview refresh stopped: '+(e?.message||'unknown error').replace(/https?:\/\/[^\s]+/g,'[redacted]'));process.exitCode=1;});
module.exports={recheck,sameProduct,normalizedFingerprint};
