'use strict';
// Private, read-only checkout evidence report. No order/cart/payment routes.
// Sources: CJ product docs /product/query, /product/variant/queryByVid,
// warehouse/list; supplier claims are evidence to review, not customs advice.
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),{DatabaseSync}=require('node:sqlite'),{createHash}=require('node:crypto'),{setTimeout:sleep}=require('node:timers/promises');
const STAGE='/var/lib/teyza-cj-pilot-144/staging',KEY='/var/lib/teyza-cj-pilot-144/cj-api.key',DB='/var/lib/teyza-supplier-manager/catalogue.sqlite',GRANT='/etc/teyza-public-estimates-160.json';
const hash=x=>createHash('sha256').update(x).digest('hex');
const text=(x,max=200)=>typeof x==='string'&&x.trim()&&x.length<=max;
const n=x=>typeof x==='number'&&Number.isFinite(x)?x:typeof x==='string'&&/^\d+(?:\.\d+)?$/.test(x)?+x:null;
const code=x=>text(x,100)?x.toLowerCase().replace(/[{}-]/g,''):null;
function readFile(f,max,owner){
 const fd=fs.openSync(f,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=fs.fstatSync(fd);if(!st.isFile()||(st.mode&0o077)||st.size>max||(owner!==undefined&&st.uid!==owner))throw Error('Unsafe private input');return fs.readFileSync(fd,'utf8');}
 finally{fs.closeSync(fd);}
}
function prepare(report){
 if(process.getuid()!==0)throw Error('Operator privileges required');
 const records=readFile(report,1024*1024).split('\n').filter(Boolean).map(JSON.parse);
 if(records[0]?.verifiedVariants!==records.length-1||records.length<2||records.length>101)throw Error('Invalid prior parent report');
 const grant=JSON.parse(readFile(GRANT,128000,0));
 if(grant.schema!==1||grant.enabled!==true||grant.importPending!==true||!Array.isArray(grant.entries)||grant.entries.length>50)throw Error('Invalid published estimate grant');
 const db=new DatabaseSync(DB,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  const targets=[];
  for(const e of grant.entries){
   if(Date.parse(e.expiresAt)<=Date.now())continue;
   const r=db.prepare('SELECT fingerprint,review,data FROM products WHERE key=?').get(e.key);
   if(!r||r.fingerprint!==e.fingerprint||['hold','rejected'].includes(r.review))continue;
   const p=JSON.parse(r.data),known=records.slice(1).find(v=>v.variant===p.vendorId&&v.sku===p.sku);
   if(p.provider!=='cj'||p.mode!=='live'||!known||hash('cj-parent\0'+known.parentId)!==e.parentGroup)continue;
   targets.push({key:p.key,fingerprint:r.fingerprint,vendorId:p.vendorId,sku:p.sku,parentId:known.parentId,title:p.title,category:p.category,unitUSDc:p.unitCostCents,shipping:p.shipping,stock:p.stockQuantity,observedAt:p.observedAt});
  }
  db.exec('COMMIT');console.log(JSON.stringify(targets));
 }finally{db.close();}
}
function matchedStocks(variant,warehouses){
 const inv=variant.inventories;
 if(!Array.isArray(inv)||!Array.isArray(warehouses))return [];
 const out=[];
 for(const i of inv){
  if(i.countryCode!=='CN'||String(i.verifiedWarehouse)!=='1'||!Array.isArray(i.stock))continue;
  for(const s of i.stock){
   if(!text(s.stockId)||!Number.isSafeInteger(n(s.inventory))||n(s.inventory)<10)continue;
   const matches=warehouses.filter(w=>w.countryCode==='CN'&&code(w.storageId)===code(s.stockId));
   if(matches.length!==1)continue;
   out.push({stockId:s.stockId,storageId:matches[0].storageId,warehouseName:matches[0].name,directStock:n(s.inventory)});
  }
 }
 return out;
}
async function inspect(targets,lookup,clock=Date.now){
 if(!Array.isArray(targets)||targets.length>50)throw Error('Target scope exceeded');
 const w=await lookup('/warehouse/list',{countryCode:'CN'});
 if(!Array.isArray(w?.list))throw Error('Warehouse list unavailable');
 const parents=new Map(),rows=[],unavailable=[];let stopped=false;
 for(const t of targets){
  try{
   const v=await lookup('/product/variant/queryByVid',{vid:t.vendorId,features:'enable_inventory'});
   if(v?.vid!==t.vendorId||v.pid!==t.parentId||v.variantSku!==t.sku){unavailable.push({product:t.title,reason:'variant_identity_changed'});continue;}
   if(!parents.has(t.parentId)){
    const p=await lookup('/product/query',{pid:t.parentId});
    if(p?.pid!==t.parentId){unavailable.push({product:t.title,reason:'parent_identity_unconfirmed'});continue;}
    parents.set(t.parentId,p);
   }
   const p=parents.get(t.parentId),stock=matchedStocks(v,w.list);
   const pack=n(p.packingWeight),weight=n(v.variantWeight),volume=n(v.variantVolume);
   rows.push({...t,observedAtNew:new Date(clock()).toISOString(),
     currentUsdPrice:n(v.variantSellPrice),currentVerifiedStock:stock,
     exactVariantWeightGrams:weight,variantVolumeMm3:volume,variantLengthMm:n(v.variantLength),variantWidthMm:n(v.variantWidth),variantHeightMm:n(v.variantHeight),
     parentPackingWeightGrams:pack&&weight&&pack>=weight?pack:null,
     cjCustomsCode:text(p.entryCode,30)?p.entryCode:null,customsDescription:text(p.entryNameEn,200)?p.entryNameEn:null,
     statedMaterial:Array.isArray(p.materialNameEnSet)?p.materialNameEnSet.filter(x=>text(x,100)).slice(0,20):text(p.materialNameEn,300)?p.materialNameEn:null,
     packingMaterials:Array.isArray(p.packingNameEnSet)?p.packingNameEnSet.filter(x=>text(x,100)).slice(0,20):null,
     productProperties:Array.isArray(p.productProEnSet)?p.productProEnSet.filter(x=>text(x,100)).slice(0,20):null,
     parentProductType:text(p.productType,100)?p.productType:null,processingCycle:text(p.deliveryCycle,60)?p.deliveryCycle:null,
     customsDutyAndVATConfirmed:false,parcelDimensionsConfirmed:false,paidResaleConfirmed:false});
  }catch{stopped=true;break;}
 }
 return {targetVariants:targets.length,returned:rows.length,exactWarehouseAndStock:rows.filter(x=>x.currentVerifiedStock.length).length,parents:parents.size,stopped,unavailable,rows,liveCheckoutEnabled:false};
}
async function runInspect(){
 if(process.getuid()===0)throw Error('Use existing CJ service account');
 const st=await fsp.lstat(STAGE);
 if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077)||await fsp.realpath(STAGE)!==STAGE)throw Error('Unsafe staging');
 let bytes=0;const chunks=[];for await(const c of process.stdin){bytes+=c.length;if(bytes>1024*1024)throw Error('Too much input');chunks.push(c);}
 const targets=JSON.parse(Buffer.concat(chunks).toString('utf8')),fd=await fsp.open(path.join(STAGE,'.cj.lock'),'wx',0o600);
 try{
  const c=JSON.parse(readFile(path.join(STAGE,'.cj-token.json'),16384,process.getuid()));
  const key=readFile(KEY,4096,process.getuid()).trim();
  if(c.fingerprint!==hash(key)||!text(c.accessToken,4096)||!Number.isFinite(Date.parse(c.expiry))||Date.parse(c.expiry)<=Date.now()+600000)throw Error('Existing private token not fresh');
  const allowed=new Set(['/warehouse/list','/product/query','/product/variant/queryByVid']);let count=0,last=0;
  const lookup=async(route,query)=>{
   if(!allowed.has(route)||++count>101)throw Error('Read-only request budget exceeded');
   const wait=last+1600-Date.now();if(wait>0)await sleep(wait);last=Date.now();
   const url=new URL('https://developers.cjdropshipping.com/api2.0/v1'+route);for(const [k,v] of Object.entries(query))url.searchParams.set(k,String(v));
   const r=await fetch(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(20000),headers:{Accept:'application/json','CJ-Access-Token':c.accessToken}});
   if(!r.ok)throw Error('Supplier lookup rejected');
   const parts=[];let total=0;for await(const x of r.body){total+=x.byteLength;if(total>8*1024*1024)throw Error('Response too large');parts.push(Buffer.from(x));}
   const j=JSON.parse(Buffer.concat(parts).toString('utf8'));if(j.code!==200||j.result!==true||j.data==null)throw Error('CJ rejected lookup');return j.data;
  };
  const report=await inspect(targets,lookup);
  console.log(JSON.stringify({...report,rows:undefined}));
  for(const row of report.rows)console.log(JSON.stringify(row));
 }finally{await fd.close();await fsp.rm(path.join(STAGE,'.cj.lock'),{force:true});}
}
if(require.main===module)(async()=>{
 if(process.argv[2]==='prepare'&&process.argv.length===4)prepare(process.argv[3]);else if(process.argv[2]==='inspect'&&process.argv.length===3)await runInspect();else throw Error('Invalid report invocation');
})().catch(()=>{console.error('Checkout evidence report stopped; no supplier orders or payments submitted.');process.exitCode=1;});
module.exports={matchedStocks,inspect};
