'use strict';
// Private, read-only CJ quotation broker. No order, account, payment, auth-token
// generation or arbitrary URL routes. Checkout receives projections only.
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');
const http=require('node:http'),{createHash}=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const STAGE='/var/lib/teyza-cj-pilot-144/staging',KEY='/var/lib/teyza-cj-pilot-144/cj-api.key';
const DEFAULT_SOCKET='/run/teyza-cj-quote/quote.sock',BASE='https://developers.cjdropshipping.com/api2.0/v1';
const GET='/product/variant/queryByVid',POST='/logistic/freightCalculateTip',SIMPLE='/logistic/freightCalculate';
const BROKER_PATH='/quote-lookup',MAX_IN=32768,MAX_OUT=2*1024*1024,CONFIRM_TTL=120000;
const MIN_DELAY=1600,MAX_PER_60S=30,MAX_PER_10MIN=110;
const exact=(o,k)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&
 [Object.prototype,null].includes(Object.getPrototypeOf(o))&&Object.keys(o).length===k.length&&k.every(a=>Object.hasOwn(o,a));
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const str=(s,min,max)=>typeof s==='string'&&s===s.trim()&&s.length>=min&&s.length<=max&&!/[\x00-\x1f\x7f]/.test(s);
const id=s=>str(s,1,200)&&/^[A-Za-z0-9_.{}-]+$/.test(s);
const code=s=>id(s)?s.toLowerCase().replace(/[{}-]/g,''):null;
const list=(a,min,max,fn)=>Array.isArray(a)&&a.length>=min&&a.length<=max&&a.every(fn)&&new Set(a).size===a.length;
const sameList=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((x,i)=>x===b[i]);
const properties=a=>list(a,1,10,x=>str(x,1,60)&&/^[A-Za-z0-9_. -]+$/.test(x));
const provinces=new Set(['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape']);
const safeToken=s=>typeof s==='string'&&s.length>=16&&s.length<=4096&&!/[\x00-\x20\x7f]/.test(s);
const fail=()=>Error('CJ quotation unavailable');
function number(n){return typeof n==='number'&&Number.isFinite(n)?n:typeof n==='string'&&/^\d{1,15}(?:\.\d{1,6})?$/.test(n)?Number(n):null;}
function cents(value){
 const s=typeof value==='number'&&Number.isFinite(value)?String(value):value;
 if(typeof s!=='string'||!/^\d{1,8}(?:\.\d{1,2})?$/.test(s))return null;
 const [whole,frac='']=s.split('.');const n=Number(whole)*100+Number(frac.padEnd(2,'0'));
 return int(n,0,100000000)?n:null;
}
function validateLookup(route,params){
 if(route===GET){
  if(!exact(params,['query'])||!exact(params.query,['vid','features'])||
   !id(params.query.vid)||params.query.features!=='enable_inventory')throw fail();
  return {method:'GET',query:{vid:params.query.vid,features:'enable_inventory'}};
 }
 if(route===SIMPLE){
  if(!exact(params,['body'])||!exact(params.body,['startCountryCode','endCountryCode','zip','storageIdList','shippingMode','products']))throw fail();
  const d=params.body;if(d.startCountryCode!=='CN'||d.endCountryCode!=='ZA'||typeof d.zip!=='string'||!/^\d{4}$/.test(d.zip)||d.zip==='0000'||!list(d.storageIdList,1,1,id)||d.shippingMode!==2||!Array.isArray(d.products)||d.products.length!==1||!exact(d.products[0],['vid','quantity'])||!id(d.products[0].vid)||d.products[0].quantity!==1)throw fail();
  return {method:'POST',body:JSON.parse(JSON.stringify(d)),simple:true};
 }
 if(route!==POST||!exact(params,['body'])||!exact(params.body,['reqDTOS'])||
  !Array.isArray(params.body.reqDTOS)||params.body.reqDTOS.length!==1)throw fail();
 const d=params.body.reqDTOS[0],keys=['srcAreaCode','destAreaCode','zip','province','city','recipientAddress1','recipientAddress2','shippingMode','storageIdList','weight','wrapWeight','volume','totalGoodsAmount','productProp','skuList','freightTrialSkuList'];
 if(!exact(d,keys)||d.srcAreaCode!=='CN'||d.destAreaCode!=='ZA'||typeof d.zip!=='string'||!/^\d{4}$/.test(d.zip)||
  !provinces.has(d.province)||!str(d.city,2,80)||!str(d.recipientAddress1,3,150)||!str(d.recipientAddress2,0,150)||
  d.shippingMode!==2||!list(d.storageIdList,1,1,id)||!list(d.skuList,1,1,id)||
  !int(d.weight,1,50000000)||!int(d.wrapWeight,d.weight,5000000)||!int(d.volume,1,500000000)||
  !int(cents(d.totalGoodsAmount),1,100000000)||!properties(d.productProp)||
  !Array.isArray(d.freightTrialSkuList)||d.freightTrialSkuList.length!==1)throw fail();
 const v=d.freightTrialSkuList[0];
 if(!exact(v,['sku','vid','skuQuantity','skuWeight','skuVolume','hscode','productPropList','productTypeList'])||
  !id(v.vid)||v.sku!==d.skuList[0]||!int(v.skuQuantity,1,100)||!int(v.skuWeight,1,500000)||
  !int(v.skuVolume,1,500000000)||typeof v.hscode!=='string'||!/^\d{6,20}$/.test(v.hscode)||
  !properties(v.productPropList)||!sameList(v.productPropList,d.productProp)||!sameList(v.productTypeList,['0'])||
  d.weight!==v.skuWeight*v.skuQuantity)throw fail();
 // Return new serialized data so caller mutation during I/O cannot change validation.
 const body=JSON.parse(JSON.stringify(params.body));
 if(Buffer.byteLength(JSON.stringify(body))>MAX_IN)throw fail();
 return {method:'POST',body};
}
function variantProjection(v,vid){
 if(v===null||typeof v!=='object'||v.vid!==vid||!id(v.vid)||!id(v.variantSku)||!id(v.pid)||
  !int(cents(v.variantSellPrice),1,100000000)||!int(number(v.variantWeight),1,500000)||
  !int(number(v.variantVolume),1,500000000000)||!Array.isArray(v.inventories)||v.inventories.length>100)throw fail();
 const inventories=[],stockIds=new Set();
 for(const i of v.inventories){
  // Non-CN/non-verified stocks are not exposed or used.
  if(i?.countryCode!=='CN'||String(i.verifiedWarehouse)!=='1')continue;
  if(!Array.isArray(i.stock)||i.stock.length>100)throw fail();
  const stock=[];
  for(const s of i.stock){
   const sid=code(s?.stockId),qty=number(s?.inventory);
   if(!sid||stockIds.has(sid)||!int(qty,0,1000000000))throw fail();
   stockIds.add(sid);stock.push({stockId:s.stockId,inventory:qty});
  }
  inventories.push({countryCode:'CN',verifiedWarehouse:1,stock});
 }
 return {vid:v.vid,variantSku:v.variantSku,pid:v.pid,variantSellPrice:cents(v.variantSellPrice)/100,
  variantWeight:number(v.variantWeight),variantVolume:number(v.variantVolume),inventories};
}
function confirmFreight(body,confirmed){
 const d=body.reqDTOS[0],v=d.freightTrialSkuList[0];
 if(!confirmed||confirmed.vid!==v.vid||confirmed.variantSku!==v.sku||
  confirmed.variantWeight!==v.skuWeight||confirmed.variantVolume!==v.skuVolume*1000||
  cents(d.totalGoodsAmount)!==cents(confirmed.variantSellPrice)*v.skuQuantity)throw fail();
 const matching=confirmed.inventories.flatMap(i=>i.stock).filter(i=>code(i.stockId)===code(d.storageIdList[0]));
 if(matching.length!==1||matching[0].inventory<v.skuQuantity)throw fail();
}
function freightProjection(data){
 if(!Array.isArray(data)||data.length>100)throw fail();
 const out=[];
 for(const v of data){
  if(!v||typeof v!=='object'||!str(v?.option?.enName,1,100)||typeof v.arrivalTime!=='string'||!/^\d{1,3}(?:\s*-\s*\d{1,3})?$/.test(v.arrivalTime)||
   v.srcArea?.shortCode!=='CN'||v.destArea?.shortCode!=='ZA'||!Array.isArray(v.allRuleTips)||
   v.allRuleTips.length>100||!int(cents(v.totalPostageFee),0,100000000)||
   (v.dump!==false&&v.dump!==true&&v.dump!==undefined))continue;
  const t=cents(v.taxesFee??0),c=cents(v.clearanceOperationFee??0),a=cents(v.tariff??0);
  if([t,c,a].some(x=>x===null))continue;
  out.push({arrivalTime:v.arrivalTime,option:{enName:v.option.enName},optionId:id(v.optionId)?v.optionId:null,
   totalPostageFee:cents(v.totalPostageFee)/100,srcArea:{shortCode:'CN'},destArea:{shortCode:'ZA'},
   taxesFee:t/100,clearanceOperationFee:c/100,tariff:a/100,
   allRuleTips:v.allRuleTips.length?['Supplier warning']:[],error:v.error?'Supplier warning':'',
   errorEn:v.errorEn?'Supplier warning':'',message:v.message?'Supplier warning':'',dump:v.dump===true});
 }
 if(out.length===0)throw fail();
 return out;
}
function simpleProjection(rows){
 if(!Array.isArray(rows)||rows.length>100)throw fail();
 const out=[];
 for(const v of rows){
  if(!v||!str(v.logisticName,1,100)||typeof v.logisticAging!=='string'||!/^\d{1,3}(?:\s*-\s*\d{1,3})?$/.test(v.logisticAging)||cents(v.totalPostageFee)==null)continue;
  // No cached tariff estimate and no claim that destination duties are covered.
  out.push({logisticName:v.logisticName,logisticAging:v.logisticAging.replace(/\s+/g,''),totalPostageFee:cents(v.totalPostageFee)/100});
 }
 if(!out.length)throw fail();return out;
}
async function bodyJson(stream,max){
 const parts=[];let n=0;
 if(!stream)throw fail();
 for await(const c of stream){const b=Buffer.from(c);n+=b.length;if(n>max)throw fail();parts.push(b);}
 try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw fail();}
}
function makeCachedTokenReader({readPrivate,clock=Date.now,keyPath=KEY,tokenPath=path.join(STAGE,'.cj-token.json')}={}){
 if(typeof readPrivate!=='function'||typeof clock!=='function')throw fail();
 return async()=>{
  try{
   const key=(await readPrivate(keyPath,4096)).trim(),cache=JSON.parse(await readPrivate(tokenPath,16384));
   const expires=Date.parse(cache.expiry);
   if(!key||cache.fingerprint!==createHash('sha256').update(key).digest('hex')||
    !safeToken(cache.accessToken)||typeof cache.expiry!=='string'||!Number.isFinite(expires)||expires<=clock()+600000)throw fail();
   return cache.accessToken;
  }catch{throw fail();}
 };
}
function makeCjQuoteBroker({fetcher=fetch,readToken,withLock,clock=Date.now,sleeper=sleep}={}){
 for(const fn of [fetcher,readToken,withLock,clock,sleeper])if(typeof fn!=='function')throw fail();
 let busy=false,last=0;const requested=[],confirmed=new Map();
 return async function lookup(route,params){
  const req=validateLookup(route,params),vid=req.method==='GET'?req.query.vid:req.simple?req.body.products[0].vid:req.body.reqDTOS[0].freightTrialSkuList[0].vid;
  const start=clock();if(!int(start,1,Number.MAX_SAFE_INTEGER)||busy)throw fail();
  let proofExpiry=Infinity;
  for(const [k,v] of confirmed)if(v.expiry<=start)confirmed.delete(k);
  if(req.method==='GET')confirmed.delete(vid); // never use pre-existing evidence after failed recheck
  else{
   const evidence=confirmed.get(vid);if(!evidence||evidence.expiry<=start)throw fail();
   if(req.simple){
    const d=req.body,matching=evidence.variant.inventories.flatMap(i=>i.stock).filter(i=>code(i.stockId)===code(d.storageIdList[0]));
    if(matching.length!==1||matching[0].inventory<10)throw fail();
   }else confirmFreight(req.body,evidence.variant);
   proofExpiry=evidence.expiry;
   confirmed.delete(vid); // one freight quote per exact observed variant
  }
  busy=true;
  try{
   return await withLock(async()=>{
    // Hold the existing importer lock before waiting. This also spaces calls
    // from a recently-finished refresh process, not just this broker instance.
    await sleeper(Math.max(MIN_DELAY,last+MIN_DELAY-clock()));
    const now=clock();
    if(!int(now,1,Number.MAX_SAFE_INTEGER)||now<start||now<last||now>=proofExpiry)throw fail();
    while(requested.length&&requested[0]<=now-600000)requested.shift();
    if(requested.length>=MAX_PER_10MIN||requested.filter(x=>x>now-60000).length>=MAX_PER_60S)throw fail();
    const token=await readToken();if(!safeToken(token)||clock()>=proofExpiry)throw fail();
    requested.push(now);last=now;
    const url=new URL(BASE+route);
    if(req.method==='GET'){url.searchParams.set('vid',req.query.vid);url.searchParams.set('features','enable_inventory');}
    const r=await fetcher(url,{method:req.method,redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{Accept:'application/json','CJ-Access-Token':token,...(req.method==='POST'?{'Content-Type':'application/json'}:{})},
      ...(req.method==='POST'?{body:JSON.stringify(req.body)}:{})});
    if(!r?.ok||r.status!==200||r.redirected===true||(r.url&&r.url!==url.href))throw fail();
    const j=await bodyJson(r.body,MAX_OUT);if(j?.code!==200||j.result!==true||j.data==null)throw fail();
    const projected=req.method==='GET'?variantProjection(j.data,vid):req.simple?simpleProjection(j.data):freightProjection(j.data);
    const encoded=JSON.stringify(projected);if(Buffer.byteLength(encoded)>MAX_OUT||encoded.includes(token))throw fail();
    if(req.method==='GET'){
     if(confirmed.size>=128)confirmed.delete(confirmed.keys().next().value);
     confirmed.set(vid,{variant:JSON.parse(encoded),expiry:clock()+CONFIRM_TTL});
    }
    return projected;
   });
  }catch{if(req.method==='GET')confirmed.delete(vid);throw fail();}finally{busy=false;}
 };
}
async function safeStage(){
 if(typeof process.getuid!=='function'||process.getuid()===0)throw fail();
 const st=await fsp.lstat(STAGE);
 if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o077)||await fsp.realpath(STAGE)!==STAGE)throw fail();
}
async function runtimePrivateRead(file,max){
 if(file!==KEY&&file!==path.join(STAGE,'.cj-token.json'))throw fail();
 const fd=await fsp.open(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=await fd.stat();if(!st.isFile()||st.nlink!==1||st.uid!==process.getuid()||(st.mode&0o077)||st.size<1||st.size>max)throw fail();
  const b=Buffer.alloc(max+1);let n=0;while(n<b.length){const r=await fd.read(b,n,b.length-n,null);if(r.bytesRead===0)break;n+=r.bytesRead;}if(n>max)throw fail();return b.subarray(0,n).toString('utf8');}
 finally{await fd.close();}
}
async function withStageLock(fn){
 await safeStage();const file=path.join(STAGE,'.cj.lock');
 const fd=await fsp.open(file,'wx',0o600);const owned=await fd.stat();
 try{return await fn();}
 finally{
  try{const now=await fsp.lstat(file);if(now.dev===owned.dev&&now.ino===owned.ino&&now.isFile())await fsp.unlink(file);}
  catch(e){if(e?.code!=='ENOENT')throw fail();}finally{await fd.close();}
 }
}
function makeRuntimeBroker(){
 return makeCjQuoteBroker({readToken:makeCachedTokenReader({readPrivate:runtimePrivateRead}),withLock:withStageLock});
}
function validSocketPath(p){return typeof p==='string'&&path.isAbsolute(p)&&p===path.resolve(p)&&!p.includes('\0')&&Buffer.byteLength(p)<100;}
function makeHttpHandler(lookup){
 if(typeof lookup!=='function')throw fail();
 const send=(res,status,x)=>{const raw=JSON.stringify(x);res.writeHead(status,{'Content-Type':'application/json','Content-Length':Buffer.byteLength(raw),'Cache-Control':'no-store',Connection:'close'});res.end(raw);};
 return async(req,res)=>{
  req.on('error',()=>{if(!res.destroyed)res.destroy();});
  try{
   const length=Number(req.headers['content-length']);
   if(req.method!=='POST'||req.url!==BROKER_PATH||req.headers['content-type']!=='application/json'||req.headers['transfer-encoding']!==undefined||
    !/^\d+$/.test(req.headers['content-length']||'')||!int(length,1,MAX_IN))throw fail();
   const parts=[];let total=0;
   for await(const c of req){total+=c.byteLength;if(total>length||total>MAX_IN)throw fail();parts.push(Buffer.from(c));}
   if(total!==length)throw fail();
   const source=Buffer.concat(parts).toString('utf8'),j=JSON.parse(source);
   // Canonical JSON produced by socketLookup excludes duplicate keys and
   // ambiguous encodings without trusting JSON.parse's last-key-wins behavior.
   if(JSON.stringify(j)!==source||!exact(j,['route','params']))throw fail();
   validateLookup(j.route,j.params);
   const data=await lookup(j.route,j.params);
   if(Buffer.byteLength(JSON.stringify(data))>MAX_OUT)throw fail();
   if(!res.destroyed)send(res,200,{schema:1,data});
  }catch{if(!res.destroyed&&!res.headersSent)send(res,409,{schema:1,error:'CJ quotation unavailable'});}
 };
}
async function listenCjQuoteBroker({lookup,socketPath=DEFAULT_SOCKET,expectedGid}={}){
 if(typeof lookup!=='function'||!validSocketPath(socketPath)||typeof process.getuid!=='function')throw fail();
 const dir=path.dirname(socketPath),owner=await fsp.lstat(dir);
 if(!owner.isDirectory()||owner.uid!==process.getuid()||owner.gid!==(expectedGid??process.getgid())||
  (owner.mode&0o777)!==0o750||await fsp.realpath(dir)!==dir)throw fail();
 // Do not unlink an unknown or stale socket. The operator must stop/clean the
 // verified service explicitly before restarting.
 try{await fsp.lstat(socketPath);throw fail();}catch(e){if(e?.code!=='ENOENT')throw fail();}
 const server=http.createServer({maxHeaderSize:4096,requestTimeout:10000,headersTimeout:5000,keepAliveTimeout:1000},makeHttpHandler(lookup));
 server.maxConnections=8;server.maxRequestsPerSocket=1;server.setTimeout(42000,s=>s.destroy());
 server.on('clientError',(_e,s)=>s.destroy());
 const before=process.umask(0o117);
 try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(socketPath,resolve);});}
 finally{process.umask(before);}
 try{
  await fsp.chmod(socketPath,0o660);const st=await fsp.lstat(socketPath);
  if(!st.isSocket()||st.uid!==owner.uid||st.gid!==owner.gid||(st.mode&0o777)!==0o660)throw fail();
 }catch{server.close();throw fail();}
 return server;
}
function makeSocketLookup({socketPath=DEFAULT_SOCKET}={}){
 if(!validSocketPath(socketPath))throw fail();
 return async(route,params)=>{
  validateLookup(route,params);const body=JSON.stringify({route,params});
  if(Buffer.byteLength(body)>MAX_IN)throw fail();
  try{
   const s=await fsp.lstat(socketPath);if(!s.isSocket()||(s.mode&0o777)!==0o660)throw fail();
   return await new Promise((resolve,reject)=>{
    // socketPath only (no host/port fallback). A bad path fails closed.
    const r=http.request({socketPath,path:BROKER_PATH,method:'POST',agent:false,timeout:40000,maxHeaderSize:4096,
      headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),Connection:'close'}},async res=>{
      try{const j=await bodyJson(res,MAX_OUT+4096);if(res.statusCode!==200||!exact(j,['schema','data'])||j.schema!==1)throw fail();resolve(j.data);}
      catch{reject(fail());}
     });
    r.once('error',()=>reject(fail()));r.setTimeout(40000,()=>r.destroy(fail()));r.end(body);
   });
  }catch{throw fail();}
 };
}
if(require.main===module)(async()=>{
 if(process.argv.length!==2||process.getuid()===0)throw fail();
 await safeStage();
 await listenCjQuoteBroker({lookup:makeRuntimeBroker()});
})().catch(()=>{console.error('CJ quotation broker unavailable; no order or payment permitted.');process.exitCode=1;});
module.exports={makeCjQuoteBroker,makeCachedTokenReader,makeRuntimeBroker,listenCjQuoteBroker,makeSocketLookup,makeHttpHandler,validateLookup,DEFAULT_SOCKET};
