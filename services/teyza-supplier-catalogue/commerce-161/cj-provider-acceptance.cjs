'use strict';
// Operator-only actual CJ sandbox acceptance. No production cart, balance,
// payment, fulfilment or shipping endpoints; all simulated mutations require
// a fresh verified sandbox identity. https://developers.cjdropshipping.com/en/api/start/sandbox.html
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto'),{setTimeout:sleep}=require('node:timers/promises');
const {DatabaseSync}=require('node:sqlite');
const {createCjSandboxFulfilment}=require('../commerce-159/cj-sandbox-fulfilment-159.cjs');
const STAGE='/var/lib/teyza-cj-pilot-144/staging',KEY='/var/lib/teyza-cj-pilot-144/cj-api.key',DB='/var/lib/teyza-supplier-manager/catalogue.sqlite',GRANT='/etc/teyza-public-estimates-160.json';
const ORIGIN='https://developers.cjdropshipping.com/api2.0/v1';
const hash=x=>createHash('sha256').update(x).digest('hex');
function readPrivate(file,max,owner){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const s=fs.fstatSync(fd);if(!s.isFile()||(s.mode&0o077)||s.size>max||(owner!==undefined&&s.uid!==owner))throw Error('Unsafe private input');return fs.readFileSync(fd,'utf8');}finally{fs.closeSync(fd);}
}
function parseLogisticsEvidence(raw){
 const records=raw.split('\n').filter(Boolean).map(JSON.parse);
 // Earlier operator report prefixed the logistics JSONL with two credential
 // presence booleans, never the credentials. Recognize exactly that header.
 const h=records[0];
 if(h&&Object.keys(h).length===2&&typeof h.protectedPaystackLiveKeyPresent==='boolean'&&typeof h.protectedTestKeyPresent==='boolean')records.shift();
 if(records[0]?.returned!==records.length-1||records.length<2||records.length>51||records[0].stopped!==false||records[0].liveCheckoutEnabled!==false)throw Error('Invalid logistics evidence');
 return records.slice(1);
}
function prepare(report){
 if(process.getuid()!==0)throw Error('Operator privileges required');
 const records=parseLogisticsEvidence(readPrivate(report,1024*1024));
 const grant=JSON.parse(readPrivate(GRANT,128000,0)),now=Date.now();
 if(grant.schema!==1||grant.enabled!==true||!Array.isArray(grant.entries))throw Error('Estimate permission missing');
 const db=new DatabaseSync(DB,{readOnly:true});
 try{
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=5000; BEGIN');
  const rows=records.filter(r=>{
   const e=grant.entries.find(x=>x.key===r.key&&x.fingerprint===r.fingerprint&&Date.parse(x.expiresAt)>now);
   const ship=r.shipping;
   if(!e||!r.currentVerifiedStock?.some(x=>x.directStock>=10)||Math.round(r.currentUsdPrice*100)!==r.unitUSDc||r.currentUsdPrice<=0||!ship||ship.country!=='ZA'||ship.postalCode!=='4001'||ship.quantity!==1||ship.maximumDays>21||typeof ship.carrier!=='string'||![r.observedAtNew,r.observedAt,ship.quotedAt].every(x=>Number.isFinite(Date.parse(x))&&Date.parse(x)<=now&&now-Date.parse(x)<86400000))return false;
   const current=db.prepare('SELECT fingerprint,review,data FROM products WHERE key=?').get(r.key);
   if(!current||current.fingerprint!==r.fingerprint||['hold','rejected'].includes(current.review))return false;
   const p=JSON.parse(current.data);
   return p.provider==='cj'&&p.mode==='live'&&p.vendorId===r.vendorId&&p.sku===r.sku;
  });
  const row=rows.sort((a,b)=>Number(b.parentPackingWeightGrams>0)-Number(a.parentPackingWeightGrams>0)||a.shipping.costCents/a.unitUSDc-b.shipping.costCents/b.unitUSDc)[0];
  if(!row)throw Error('No current eligible sandbox variant');
  const warehouse=row.currentVerifiedStock.find(x=>x.directStock>=10&&typeof x.storageId==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(x.storageId));
  if(!warehouse)throw Error('No verified warehouse for freight probe');
  console.log(JSON.stringify({probe:{sku:row.sku,storageId:warehouse.storageId,storedShippingUsdCents:row.shipping.costCents,packingWeightGrams:row.parentPackingWeightGrams},mode:'test',orderId:randomUUID(),items:[{approved:true,vid:row.vendorId,quantity:1}],address:{countryCode:'ZA',recipientName:'TEYZA Sandbox Test',phone:'+27110000000',postalCode:'4001',province:'KwaZulu-Natal',city:'Durban',line1:'SANDBOX ONLY DO NOT SHIP'},fromCountryCode:'CN',logisticName:row.shipping.carrier}));
 }finally{db.close();}
}
async function runSandbox(input,{accessToken,fetchImpl,log=()=>{},pause=sleep,resumeExisting=false}){
 let last=0,n=0;
 let confirmedId=null,confirmedCode=null,confirmedStatus=null,confirmedParent=null,singleSandboxParent=null;
 const bounded=async(url,opts)=>{
  const u=new URL(url),route=u.pathname.replace('/api2.0/v1','');
  if(u.origin!==new URL(ORIGIN).origin||++n>24)throw Error('Sandbox request scope exceeded');
  const body=opts.body?JSON.parse(opts.body):null;
  const allowed=(!resumeExisting&&opts.method==='POST'&&route==='/shopping/order/createOrderV3'&&body?.isSandbox===1)
   ||(opts.method==='GET'&&route==='/shopping/order/getOrderDetail'&&u.searchParams.has('orderId'))
   ||(opts.method==='GET'&&route==='/shopping/order/list'&&confirmedParent&&u.searchParams.get('shipmentOrderId')===confirmedParent&&u.searchParams.get('pageSize')==='2'&&u.searchParams.get('pageNum')==='1')
   ||(opts.method==='POST'&&['/shopping/order/addCart','/shopping/order/addCartConfirm'].includes(route)&&confirmedId&&Array.isArray(body?.cjOrderIdList)&&body.cjOrderIdList.length===1&&body.cjOrderIdList[0]===(confirmedCode??confirmedId)&&confirmedStatus===(route.endsWith('addCart')?'CREATED':'IN_CART'))
   ||(opts.method==='POST'&&['/shopping/sandbox/simulatePay','/shopping/sandbox/updateStatus','/shopping/sandbox/updateTrackNumber'].includes(route)&&confirmedId&&((body?.orderId&&(body.orderId===confirmedId||body.orderId===confirmedCode)&&!body.shipmentOrderId)||(route==='/shopping/sandbox/simulatePay'&&singleSandboxParent&&body?.shipmentOrderId===singleSandboxParent&&!body.orderId)));
  if(!allowed)throw Error('Non-sandbox route refused');
  const wait=last+1800-Date.now();if(wait>0)await pause(wait);last=Date.now();
  return fetchImpl(url,opts);
 };
 const adapter=createCjSandboxFulfilment({accessToken,fetchImpl:bounded,timeoutMs:20000});
 let providerOrderId=null;
 if(!resumeExisting){
  const created=await adapter.create(input);providerOrderId=created.providerOrderId;
  log({sandboxCreateAcknowledged:true,orderNumber:created.orderNumber,needsReview:created.needsReview});
  if(created.needsReview)throw Error('Sandbox create requires review; reconcile saved input, do not create again');
 }
 async function reconcile(stage,expectedTrack){
  let detail;
  try{detail=await adapter.reconcile(input,providerOrderId);}
  catch(e){if(e.diagnostics)log({sandboxReconciliationDiagnostic:e.diagnostics});throw e;}
  log({sandboxConfirmed:detail.sandboxConfirmed,stage:detail.stage,providerStatus:detail.providerStatus,needsReview:detail.needsReview,existingOrder:resumeExisting,providerOrderId:detail.providerOrderId,providerOrderCode:detail.providerOrderCode,parentOrderId:detail.parentOrderId});
  if(!detail.sandboxConfirmed||detail.needsReview||detail.stage!==stage||detail.actualSupplierPaid!==false||detail.actualFulfilled!==false||(expectedTrack&&detail.trackingNumber!==expectedTrack))throw Error('Sandbox state rejected: '+detail.providerStatus);
  providerOrderId=detail.providerOrderId;confirmedId=detail.providerOrderId;confirmedCode=detail.providerOrderCode;confirmedStatus=detail.providerStatus;confirmedParent=detail.parentOrderId;singleSandboxParent=null;
  return detail;
 }
 async function mutation(route,extra,byParent=false){
  if(!confirmedId)throw Error('Sandbox identity not confirmed');
  const resp=await bounded(ORIGIN+'/shopping/sandbox/'+route,{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'CJ-Access-Token':accessToken,Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({...byParent?{shipmentOrderId:singleSandboxParent}:{orderId:confirmedCode??confirmedId},...extra})});
  if(!resp.ok)throw Error('Sandbox simulation HTTP failure');
  let total=0;const chunks=[];for await(const c of resp.body){total+=c.length;if(total>131072)throw Error('Sandbox response too large');chunks.push(Buffer.from(c));}
  const j=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(j.code!==200||j.result!==true||j.data!==true){const e=Error('Sandbox simulation rejected: '+(Number.isSafeInteger(j.code)?j.code:'unknown'));e.providerCode=j.code;throw e;}
  confirmedId=null;confirmedCode=null;confirmedStatus=null;confirmedParent=null;singleSandboxParent=null; // each mutation needs a new provider reconciliation
 }
 // A V3 create is only CREATED. CJ's documented addCart and
 // addCartConfirm transition the exact sandbox item to UNPAID and give it a
 // sub-order code. Neither endpoint transfers money; do not call balance/pay.
 async function cartMutation(route){
  const id=confirmedCode??confirmedId,verifiedInternalId=confirmedId,resp=await bounded(ORIGIN+'/shopping/order/'+route,{method:'POST',redirect:'error',signal:AbortSignal.timeout(65000),headers:{'CJ-Access-Token':accessToken,Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({cjOrderIdList:[id]})});
  confirmedId=null;confirmedCode=null;confirmedStatus=null;confirmedParent=null;singleSandboxParent=null;
  if(!resp.ok)throw Error('Sandbox cart HTTP failure');
  let total=0;const chunks=[];for await(const c of resp.body){total+=c.length;if(total>131072)throw Error('Sandbox cart response too large');chunks.push(Buffer.from(c));}
  const j=JSON.parse(Buffer.concat(chunks).toString('utf8')),d=j.data;
  const empty=x=>x==null||Array.isArray(x)&&x.length===0;
  const safe=j.success===true&&j.code===200&&d&&typeof d==='object';
  const ids=Array.isArray(d?.addSuccessOrders)?d.addSuccessOrders:[];
  const intercept=Array.isArray(d?.interceptOrders)?d.interceptOrders:[];
  const exact=ids.length===1&&(ids[0]===id||ids[0]===verifiedInternalId);
  log({sandboxCartOperation:route,success:safe,providerCode:Number.isSafeInteger(j.code)?j.code:null,result:Number.isSafeInteger(d?.result)?d.result:null,matchedSingleOrder:exact,returnedCount:ids.length,interceptCount:intercept.length});
  if(!safe)throw Error('Sandbox cart rejected: '+(Number.isSafeInteger(j.code)?j.code:'unknown'));
  if(route==='addCart'){
   if((ids.length!==0&&!exact)||!empty(d.interceptOrders))throw Error('Sandbox cart requires review'); // empty result may be skipped; detail must confirm IN_CART
   return null;
  }
  if(d.result!==0||typeof d.shipmentsId!=='string'||!/^[-A-Za-z0-9_]{1,100}$/.test(d.shipmentsId)||!empty(d.interceptOrders)||!empty(d.unMatchOrderCodes)||!empty(d.unMatchProductCodes))throw Error('Sandbox cart confirmation requires review');
  return d.shipmentsId;
 }
 let current=await reconcile('sandbox_unpaid');
 if(current.providerStatus==='CREATED'){
  await cartMutation('addCart');current=await reconcile('sandbox_unpaid');
  if(current.providerStatus!=='IN_CART')throw Error('Sandbox cart not confirmed');
 }
 if(current.providerStatus==='IN_CART'){
  const parent=await cartMutation('addCartConfirm');current=await reconcile('sandbox_unpaid');
  if(current.providerStatus!=='UNPAID'||current.parentOrderId!==parent)throw Error('Sandbox confirmation identity mismatch');
 }
 if(current.providerStatus!=='UNPAID'||!current.parentOrderId)throw Error('Sandbox order not in payable test state');
 // The Sandbox API accepts a parent ID too. Use it only if the
 // child route explicitly returned 803 and a fresh query still shows
 // UNPAID, plus a parent list proves our exact sandbox child is its only member.
 try{await mutation('simulatePay',{});}catch(e){
  if(e.providerCode!==803)throw e;
  current=await reconcile('sandbox_unpaid');
  if(current.providerStatus!=='UNPAID'||!confirmedParent)throw Error('Sandbox parent fallback refused');
  const query=new URLSearchParams({pageNum:'1',pageSize:'2',shipmentOrderId:confirmedParent});
  const r=await bounded(ORIGIN+'/shopping/order/list?'+query,{method:'GET',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'CJ-Access-Token':accessToken,Accept:'application/json'}});
  if(!r.ok)throw Error('Sandbox parent verification HTTP failure');
  let n=0;const parts=[];for await(const x of r.body){n+=x.length;if(n>1024*1024)throw Error('Sandbox parent response too large');parts.push(Buffer.from(x));}
  const j=JSON.parse(Buffer.concat(parts).toString('utf8')),l=j.data?.list;
  if(j.code!==200||j.result!==true||j.data.total!==1||!Array.isArray(l)||l.length!==1||l[0].isSandbox!==1||l[0].orderId!==confirmedId||l[0].orderNum!==current.orderNumber||l[0].cjOrderId!==confirmedParent||l[0].orderStatus!=='UNPAID')throw Error('Single sandbox parent membership not confirmed');
  singleSandboxParent=confirmedParent;
  log({sandboxParentSingleVerified:true});
  await mutation('simulatePay',{},true);
 }
 await reconcile('sandbox_simulated_paid');
 await mutation('updateStatus',{targetStatus:400});
 await reconcile('sandbox_simulated_paid');
 const track='TEYZA-SBX-'+input.orderId.replace(/-/g,'');
 await mutation('updateTrackNumber',{trackNumber:track});
 await reconcile('sandbox_simulated_paid');
 await mutation('updateStatus',{targetStatus:500});
 await reconcile('sandbox_simulated_shipped',track);
 await mutation('updateStatus',{targetStatus:600});
 const result=await reconcile('sandbox_simulated_delivered',track);
 return {cjSandboxAccepted:true,sandboxConfirmed:true,mode:'test',createOrder:true,reconciledExisting:resumeExisting,simulatedPayment:true,simulatedTracking:true,simulatedDelivery:true,actualSupplierPaid:false,actualFulfilled:false,providerOrderId:result.providerOrderId,orderNumber:result.orderNumber};
}

async function freightProbe(input,{accessToken,fetchImpl}){
 const p=input.probe,vid=input.items?.[0]?.vid;
 if(!p||input.mode!=='test'||input.items?.length!==1||input.items[0].quantity!==1||input.address?.postalCode!=='4001'||typeof vid!=='string'||!/^[-A-Za-z0-9_]{1,50}$/.test(vid)||typeof p.storageId!=='string'||!/^[-A-Za-z0-9_]{1,100}$/.test(p.storageId))throw Error('Freight probe scope invalid');
 const body={startCountryCode:'CN',endCountryCode:'ZA',zip:'4001',storageIdList:[p.storageId],shippingMode:2,products:[{vid,quantity:1}]};
 const r=await fetchImpl(ORIGIN+'/logistic/freightCalculate',{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'CJ-Access-Token':accessToken,Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!r.ok)throw Error('Freight probe HTTP failure');
 let n=0;const parts=[];for await(const c of r.body){n+=c.length;if(n>1024*1024)throw Error('Freight probe response too large');parts.push(Buffer.from(c));}
 const j=JSON.parse(Buffer.concat(parts).toString('utf8'));
 if(j.code!==200||j.result!==true||!Array.isArray(j.data))throw Error('Freight probe rejected');
 const rows=j.data.filter(x=>x.logisticName===input.logisticName);
 const fields=['logisticName','logisticAging','logisticPrice','taxesFee','clearanceOperationFee','tariff','totalPostageFee'];
 const quotes=rows.slice(0,10).map(x=>Object.fromEntries(fields.map(k=>[k,Object.hasOwn(x,k)?x[k]:null])));
 return {freightProbeOnly:true,sku:p.sku,storageId:p.storageId,postalCode:'4001',quantity:1,currency:'USD',requestId:j.requestId??null,storedShippingUsdCents:p.storedShippingUsdCents,packingWeightGrams:p.packingWeightGrams,carrierMatches:rows.length,quotes,saImportCoverageConfirmed:false};
}

async function execute(){
 if(process.getuid()===0)throw Error('Use existing CJ service account');
 const st=await fsp.lstat(STAGE);if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077)||await fsp.realpath(STAGE)!==STAGE)throw Error('Unsafe staging');
 let bytes=0;const chunks=[];for await(const c of process.stdin){bytes+=c.length;if(bytes>8192)throw Error('Input too large');chunks.push(c);}
 const input=JSON.parse(Buffer.concat(chunks).toString('utf8')),fd=await fsp.open(path.join(STAGE,'.cj.lock'),'wx',0o600);
 try{
  const token=JSON.parse(readPrivate(path.join(STAGE,'.cj-token.json'),16384,process.getuid())),expiry=Date.parse(token.expiry);
  if(token.fingerprint!==hash(readPrivate(KEY,4096,process.getuid()).trim())||!Number.isFinite(expiry)||expiry<Date.now()+600000||typeof token.accessToken!=='string')throw Error('Cached CJ token invalid or stale');
  const accessToken=token.accessToken.trim();
  // Never disclose tokens; normalization mirrors how HTTP header values are sent.
  if(accessToken.length<8||accessToken.length>4096||!/^[\x21-\x7e]+$/.test(accessToken))throw Error('Cached CJ access token has unsupported header format');
  if(!['skip-freight','resume-existing'].includes(process.argv[3])){
   try{console.log(JSON.stringify(await freightProbe(input,{accessToken,fetchImpl:fetch})));}catch{console.log(JSON.stringify({freightProbeOnly:true,available:false,saImportCoverageConfirmed:false}));}
   await sleep(1800);
  }
  const r=await runSandbox(input,{accessToken,fetchImpl:fetch,log:x=>console.log(JSON.stringify(x)),resumeExisting:process.argv[3]==='resume-existing'});
  console.log(JSON.stringify(r));console.log('CJ SANDBOX ACCEPTANCE PASSED – NO REAL PAYMENT OR SHIPMENT');
 }finally{await fd.close();await fsp.rm(path.join(STAGE,'.cj.lock'),{force:true});}
}
if(require.main===module)(async()=>{
 if(process.argv[2]==='prepare'&&process.argv.length===4)prepare(process.argv[3]);else if(process.argv[2]==='execute'&&(process.argv.length===3||(process.argv.length===4&&['skip-freight','resume-existing'].includes(process.argv[3]))))await execute();else throw Error('Invalid invocation');
})().catch(e=>{console.error('SANDBOX ACCEPTANCE STOPPED: '+(e.code||e.message)+(Number.isSafeInteger(e.providerCode)?'; provider code='+e.providerCode:''));process.exitCode=1;});
module.exports={runSandbox,parseLogisticsEvidence,freightProbe};
