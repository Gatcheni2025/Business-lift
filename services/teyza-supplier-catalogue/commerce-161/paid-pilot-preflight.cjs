'use strict';
// One merchant-controlled real fulfilment pilot, read-only preflight.
// No order/cart/Paystack/balance endpoints are admitted in this program.
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),{DatabaseSync}=require('node:sqlite'),{createHash,randomUUID}=require('node:crypto'),{setTimeout:sleep}=require('node:timers/promises');
const {parseLogisticsEvidence}=require('./cj-provider-acceptance.cjs');
const ORIGIN='https://developers.cjdropshipping.com/api2.0/v1',STAGE='/var/lib/teyza-cj-pilot-144/staging',KEY='/var/lib/teyza-cj-pilot-144/cj-api.key',DB='/var/lib/teyza-supplier-manager/catalogue.sqlite',GRANT='/etc/teyza-public-estimates-160.json';
const CAP=1500,FX_RESERVE=1900,IMPORT_RESERVE=15000,FEE_BPS=334,FEE_FIXED=115;
const hash=x=>createHash('sha256').update(x).digest('hex');
const norm=x=>typeof x==='string'&&/^[A-Za-z0-9{}_-]{1,200}$/.test(x)?x.toLowerCase().replace(/[{}-]/g,''):null;
const money=x=>{const s=typeof x==='number'?String(x):x;if(typeof s!=='string'||!/^\d{1,7}(?:\.\d{1,2})?$/.test(s))return null;const [a,b='']=s.split('.');return Number(a)*100+Number((b+'00').slice(0,2));};
function readPrivate(file,max,owner){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const s=fs.fstatSync(fd);if(!s.isFile()||(s.mode&0o077)||s.size>max||(owner!==undefined&&s.uid!==owner))throw Error('Unsafe private input');return fs.readFileSync(fd,'utf8');}finally{fs.closeSync(fd);}
}
function prepare(report,postcode,sku){
 if(process.getuid()!==0||!/^[0-9]{4}$/.test(postcode)||postcode==='0000'||typeof sku!=='string'||!/^[-A-Za-z0-9_]{1,80}$/.test(sku))throw Error('Valid approved pilot SKU and ZA postcode required');
 const records=parseLogisticsEvidence(readPrivate(report,1024*1024)),row=records.find(x=>x.sku===sku);
 if(!row||!row.currentVerifiedStock?.some(x=>x.directStock>=10))throw Error('Pilot SKU evidence missing');
 const grant=JSON.parse(readPrivate(GRANT,128000,0)),db=new DatabaseSync(DB,{readOnly:true});
 try{
  const e=grant.entries?.find(x=>x.key===row.key&&Date.parse(x.expiresAt)>Date.now()),r=db.prepare('SELECT fingerprint,review,data FROM products WHERE key=?').get(row.key);
  if(!e||!r||e.fingerprint!==r.fingerprint||['hold','rejected'].includes(r.review))throw Error('Pilot preview not currently approved');
  const p=JSON.parse(r.data);
  if(p.provider!=='cj'||p.mode!=='live'||p.sku!==sku||p.vendorId!==row.vendorId||p.unitCostCents<=0)throw Error('Pilot SKU changed');
  const w=row.currentVerifiedStock.find(x=>x.directStock>=10&&norm(x.stockId)&&norm(x.storageId)&&norm(x.stockId)===norm(x.storageId));
  if(!w)throw Error('Exact warehouse mapping missing');
  console.log(JSON.stringify({schema:1,pilotId:randomUUID(),productId:row.key,fingerprint:r.fingerprint,sku,vendorId:row.vendorId,parentId:row.parentId,stockId:w.stockId,warehouseStorageId:w.storageId,postalCode:postcode,quantity:1,carrier:row.shipping.carrier,approvedSupplierCapUsdCents:CAP,productTitle:p.title}));
 }finally{db.close();}
}
function validatePlan(p){
 if(!p||p.schema!==1||typeof p.sku!=='string'||!/^[-A-Za-z0-9_]{1,80}$/.test(p.sku)||p.quantity!==1||p.approvedSupplierCapUsdCents!==CAP||!/^[a-f0-9-]{36}$/.test(p.pilotId)||!norm(p.vendorId)||!norm(p.parentId)||!norm(p.stockId)||norm(p.stockId)!==norm(p.warehouseStorageId)||!/^[0-9]{4}$/.test(p.postalCode)||p.postalCode==='0000'||typeof p.carrier!=='string'||p.carrier.length>100)throw Error('Pilot scope refused');
}
async function quotePlan(p,lookup,clock=Date.now){
 validatePlan(p);
 const start=clock(),v=await lookup('/product/variant/queryByVid',{query:{vid:p.vendorId,features:'enable_inventory'}});
 if(v?.vid!==p.vendorId||v.pid!==p.parentId||v.variantSku!==p.sku)throw Error('Pilot variant identity changed');
 const unit=money(v.variantSellPrice);if(!Number.isSafeInteger(unit)||unit<1||unit>CAP)throw Error('Pilot unit price out of scope');
 const matches=(v.inventories??[]).filter(x=>x.countryCode==='CN'&&String(x.verifiedWarehouse)==='1').flatMap(x=>Array.isArray(x.stock)?x.stock:[]).filter(x=>norm(x.stockId)===norm(p.stockId));
 if(matches.length!==1||!Number.isSafeInteger(Number(matches[0].inventory))||Number(matches[0].inventory)<10)throw Error('No current verified warehouse stock');
 const data=await lookup('/logistic/freightCalculate',{body:{startCountryCode:'CN',endCountryCode:'ZA',zip:p.postalCode,storageIdList:[p.warehouseStorageId],shippingMode:2,products:[{vid:p.vendorId,quantity:1}]}});
 if(!Array.isArray(data))throw Error('No live freight quote');
 const quotes=data.filter(x=>x.logisticName===p.carrier&&typeof x.logisticAging==='string'&&/^\d{1,2}(?:-\d{1,2})?$/.test(x.logisticAging)&&Number(x.logisticAging.split('-').at(-1))<=21&&money(x.totalPostageFee)!==null);
 if(quotes.length!==1)throw Error('Exact live delivery option unconfirmed');
 const q=quotes[0],shipping=money(q.totalPostageFee),total=unit+shipping;
 if(total>CAP||total<1)throw Error('Fresh supplier amount exceeds approved USD 15 cap');
 // Merchant test budget, not an FX quote or assessed customs tariff. Teyza
 // covers actual additional import fees. No commercial benchmark is claimed.
 const budget=Math.ceil(total*FX_RESERVE/100)+IMPORT_RESERVE;
 const proposed=Math.ceil(((budget+FEE_FIXED)*10000/(10000-FEE_BPS))/500)*500;
 return {...p,quotedAt:new Date(start).toISOString(),quoteExpiresAt:new Date(start+900000).toISOString(),supplierUnitUsdCents:unit,supplierFreightUsdCents:shipping,supplierPayableUsdCents:total,transitDays:q.logisticAging,directStock:Number(matches[0].inventory),freightRequestId:q.requestId??null,freightFees:{baseUsdCents:money(q.logisticPrice),taxUsdCents:money(q.taxesFee),clearanceUsdCents:money(q.clearanceOperationFee),tariffUsdCents:money(q.tariff)},fxBudgetCentsPerUSD:FX_RESERVE,merchantImportReserveCents:IMPORT_RESERVE,proposedPilotCustomerChargeCents:proposed,actualCustomsConfirmed:false,finalChargeApproved:false,livePaymentInitialized:false,actualSupplierOrderCreated:false};
}
async function liveRead(){
 if(process.getuid()===0)throw Error('Use existing CJ service account');
 const st=await fsp.lstat(STAGE);
 if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077)||await fsp.realpath(STAGE)!==STAGE)throw Error('Unsafe staging directory');
 let size=0;const parts=[];for await(const x of process.stdin){size+=x.length;if(size>16384)throw Error('Pilot input too large');parts.push(x);}
 const p=JSON.parse(Buffer.concat(parts).toString('utf8'));validatePlan(p);
 const lock=await fsp.open(path.join(STAGE,'.cj.lock'),'wx',0o600);
 try{
  const token=JSON.parse(readPrivate(path.join(STAGE,'.cj-token.json'),16384,process.getuid())),expiry=Date.parse(token.expiry);
  if(token.fingerprint!==hash(readPrivate(KEY,4096,process.getuid()).trim())||!Number.isFinite(expiry)||expiry<Date.now()+600000||typeof token.accessToken!=='string')throw Error('Existing CJ token unavailable');
  const secret=token.accessToken.trim();if(!/^[\x21-\x7e]{8,4096}$/.test(secret))throw Error('Invalid cached token');
  let last=0,n=0;
  const result=await quotePlan(p,async(route,{query,body})=>{
   if(++n>2||!['/product/variant/queryByVid','/logistic/freightCalculate'].includes(route))throw Error('Read-only route refused');
   const delay=last+1800-Date.now();if(delay>0)await sleep(delay);last=Date.now();const url=new URL(ORIGIN+route);for(const [k,v] of Object.entries(query??{}))url.searchParams.set(k,v);
   const r=await fetch(url,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'CJ-Access-Token':secret,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
   if(!r.ok)throw Error('CJ quote HTTP failure');
   let n=0;const b=[];for await(const c of r.body){n+=c.length;if(n>4*1024*1024)throw Error('CJ quote too large');b.push(Buffer.from(c));}const j=JSON.parse(Buffer.concat(b).toString('utf8'));
   if(j.code!==200||j.result!==true)throw Error('CJ rejected read-only quote');
   if(Array.isArray(j.data))return j.data.map(x=>({...x,requestId:j.requestId}));return j.data;
  });
  console.log(JSON.stringify(result));
 }finally{await lock.close();await fsp.rm(path.join(STAGE,'.cj.lock'),{force:true});}
}
if(require.main===module)(async()=>{
 if(process.argv[2]==='prepare'&&process.argv.length===6)prepare(process.argv[3],process.argv[4],process.argv[5]);
 else if(process.argv[2]==='read'&&process.argv.length===3)await liveRead();else throw Error('Invalid pilot invocation');
})().catch(e=>{console.error('PAID PILOT PREPARATION STOPPED: '+e.message);process.exitCode=1;});
module.exports={quotePlan};
