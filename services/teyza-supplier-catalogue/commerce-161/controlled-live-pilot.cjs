'use strict';
// Operator-only, one real payment and one SKU. Uses a private durable database
// that is never reachable by the public HTTP worker. No production activation.
// Invoking requires explicit approved ZAR amount, USD ceiling, delivery consent.
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process'),{randomUUID,createHash}=require('node:crypto'),{setTimeout:sleep}=require('node:timers/promises');
const {createPaystackSupplier}=require('../commerce-159/paystack-supplier-159.cjs'),{createCjLiveFulfilment}=require('../commerce-159/cj-live-fulfilment-159.cjs');
const {address,addressHash}=require('../commerce-160/cart-quote.cjs'),{quotePlan}=require('./paid-pilot-preflight.cjs');
const STAGE='/var/lib/teyza-cj-pilot-144/staging',CJKEY='/var/lib/teyza-cj-pilot-144/cj-api.key',PAYKEY='/opt/teyza-registration-payment/private/paystack-secret';
const CJ='https://developers.cjdropshipping.com/api2.0/v1',CAP=1500;
const hash=x=>createHash('sha256').update(x).digest('hex');
const int=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
function readPrivate(file,max,owner=0){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==owner||(st.mode&0o077)||st.size>max)throw Error('Private evidence permissions invalid');return fs.readFileSync(fd,'utf8');}finally{fs.closeSync(fd);}
}
function writeOnce(p,obj){fs.writeFileSync(p,JSON.stringify(obj)+'\n',{flag:'wx',mode:0o600});}
function validateApproved(original,current,buyer,amount){
 if(!original||!current||original.schema!==1||current.schema!==1||!uuid(original.pilotId)||current.pilotId!==original.pilotId||
  !int(amount,100,1000000)||amount!==original.proposedPilotCustomerChargeCents||current.proposedPilotCustomerChargeCents>amount||
  original.approvedSupplierCapUsdCents!==CAP||current.approvedSupplierCapUsdCents!==CAP||!int(current.supplierPayableUsdCents,1,CAP)||
  !int(current.supplierUnitUsdCents,1,CAP)||current.supplierUnitUsdCents>current.supplierPayableUsdCents||
  ['productId','fingerprint','sku','vendorId','parentId','warehouseStorageId','postalCode','quantity','carrier'].some(k=>original[k]!==current[k])||
  current.quantity!==1||current.finalChargeApproved!==false||original.finalChargeApproved!==false||
  current.actualSupplierOrderCreated!==false||current.livePaymentInitialized!==false||!Number.isFinite(Date.parse(current.quoteExpiresAt))||Date.parse(current.quoteExpiresAt)<=Date.now()+30000||
  buyer?.operatorApproved!==true||buyer?.consentToActualDelivery!==true||!/^\S+@\S+\.\S+$/.test(buyer.email||'')||buyer.email.length>254)throw Error('Controlled pilot approval or fresh quote invalid');
 const a=address(buyer.address);
 if(a.postalCode!==current.postalCode)throw Error('Delivery postcode differs from approved quote');
 return a;
}
function dbClient(name,role){
 if(!/^teyza_supplier_livepilot_[a-f0-9]{12}$/.test(name)||!['teyza_supplier_checkout_api','teyza_supplier_fulfilment_api'].includes(role))throw Error('Private pilot database or role invalid');
 return (sql,args={})=>{
  const av=['-u','postgres','--','psql','-X','-qAt','--dbname',name,'-v','ON_ERROR_STOP=1'];
  for(const [k,v] of Object.entries(args)){if(!/^[a-z_]+$/.test(k)||typeof v!=='string'||v.length>32000)throw Error('Invalid SQL parameter');av.push('-v',k+'='+v);}
  const r=spawnSync('/usr/sbin/runuser',av,{input:'SET ROLE '+role+';\n'+sql,encoding:'utf8',timeout:15000,maxBuffer:256*1024});
  if(r.status!==0)throw Error('Private ledger operation failed');return r.stdout.trim();
 };
}
function parse(v){return v?JSON.parse(v):null;}
function paystack(){
 const k=readPrivate(PAYKEY,4096).trim();if(!/^sk_live_[A-Za-z0-9_-]{8,512}$/.test(k))throw Error('Live Paystack key unavailable');
 return createPaystackSupplier({mode:'live',apiKey:k,callbackUrl:'https://teyza.co.za/api/commerce/v1/supplier-return'});
}
function lockCJ(fn){
 const st=fs.lstatSync(STAGE);if(!st.isDirectory()||(st.mode&0o077)||fs.realpathSync(STAGE)!==STAGE||st.uid===0)throw Error('Supplier staging directory invalid');
 const file=path.join(STAGE,'.cj.lock'),fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
 const owned=fs.fstatSync(fd);
 return (async()=>{
  try{
   fs.fchownSync(fd,st.uid,st.gid);
   const t=JSON.parse(readPrivate(path.join(STAGE,'.cj-token.json'),16384,st.uid)),expiry=Date.parse(t.expiry);
   if(t.fingerprint!==hash(readPrivate(CJKEY,4096,st.uid).trim())||!Number.isFinite(expiry)||expiry<Date.now()+600000||typeof t.accessToken!=='string')throw Error('CJ token stale');
   const secret=t.accessToken.trim();if(!/^[\x21-\x7e]{8,4096}$/.test(secret))throw Error('CJ token header invalid');
   let last=0,calls=0,held=true;
   const allowed=new Set(['/product/variant/queryByVid','/logistic/freightCalculate','/shopping/order/createOrderV3','/shopping/order/getOrderDetail','/shopping/order/list','/shopping/order/addCart','/shopping/order/addCartConfirm','/shopping/order/saveGenerateParentOrder','/shopping/pay/payBalanceV2']);
   const bounded=async(url,opts)=>{
    const u=new URL(url),route=u.pathname.replace('/api2.0/v1','');
    if(!held||u.origin!==new URL(CJ).origin||!allowed.has(route)||++calls>75||opts.redirect!=='error')throw Error('CJ pilot transport scope refused');
    const wait=last+1800-Date.now();if(wait>0)await sleep(wait);last=Date.now();return fetch(url,opts);
   };
   const lookup=async(route,{query,body})=>{
    if(!['/product/variant/queryByVid','/logistic/freightCalculate'].includes(route))throw Error('Pilot quote route refused');
    const u=new URL(CJ+route);for(const [k,v] of Object.entries(query??{}))u.searchParams.set(k,v);
    const r=await bounded(u.toString(),{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'CJ-Access-Token':secret,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
    if(!r.ok)throw Error('CJ pilot quote HTTP failure');
    let n=0;const parts=[];for await(const c of r.body){n+=c.length;if(n>4*1024*1024)throw Error('CJ response too large');parts.push(Buffer.from(c));}
    const j=JSON.parse(Buffer.concat(parts).toString('utf8'));if(j.code!==200||j.result!==true)throw Error('CJ live recheck rejected');return j.data;
   };
   try{return await fn({secret,bounded,lookup,withAccountLock:async work=>{if(!held)throw Error('CJ exclusive stage lock lost');return work();}});}
   finally{held=false;}
  }finally{try{const x=fs.lstatSync(file);if(x.dev===owned.dev&&x.ino===owned.ino)fs.unlinkSync(file);}finally{fs.closeSync(fd);}}
 })();
}
function dates(transit){
 const m=transit.match(/^(\d+)(?:-(\d+))?$/);if(!m)throw Error('Transit estimate unavailable');
 const from=+m[1],to=+(m[2]??m[1]);if(from<1||to<from||to>21)throw Error('Transit estimate exceeds scope');
 const day=n=>{const d=new Date();d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
 return [day(from),day(to)]; // transit only; processing and arrival not promised
}
function receipt(p,partial){
 writeOnce(path.join(p,'live-pilot-result-'+randomUUID()+'.json'),partial);
 console.log(JSON.stringify(partial));
}
async function run(){
 if(process.getuid()!==0||process.argv.length!==5)throw Error('Operator-only controlled pilot invocation required');
 const dir=process.argv[2],db=process.argv[3],amount=Number(process.argv[4]);
 if(!/^\/root\/teyza-paid-pilot-161-[A-Za-z0-9]{6}$/.test(dir)||!/^teyza_supplier_livepilot_[a-f0-9]{12}$/.test(db))throw Error('Invalid isolated pilot path');
 const st=fs.lstatSync(dir);if(!st.isDirectory()||st.uid!==0||(st.mode&0o077)||fs.realpathSync(dir)!==dir)throw Error('Unsafe pilot evidence directory');
 const original=JSON.parse(readPrivate(path.join(dir,'quote.json'),32768)),fresh=JSON.parse(readPrivate(path.join(dir,'quote-before-payment.json'),32768)),buyer=JSON.parse(readPrivate(path.join(dir,'approved-delivery.json'),32768));
 const a=validateApproved(original,fresh,buyer,amount);
 const pay=paystack(),ledger=dbClient(db,'teyza_supplier_checkout_api'),fulfil=dbClient(db,'teyza_supplier_fulfilment_api');
 const quote=randomUUID(),request=randomUUID(),uid='controlled-pilot-'+fresh.pilotId,addrHash=addressHash(a),exp=fresh.quoteExpiresAt;
 const [from,to]=dates(fresh.transitDays);
 const shipping=Math.ceil(fresh.supplierFreightUsdCents*fresh.fxBudgetCentsPerUSD/100),reserve=fresh.merchantImportReserveCents,sub=amount-shipping-reserve;
 if(!int(sub,1,amount)||!int(reserve,0,amount))throw Error('Private pilot checkout breakdown invalid');
 const items=JSON.stringify([{productId:fresh.productId,fingerprint:fresh.fingerprint,variantId:fresh.vendorId,sku:fresh.sku,parentId:fresh.parentId,quantity:1,maxSupplierLandedCents:amount,supplierUnitUsdCents:fresh.supplierUnitUsdCents,supplierPayableUsdCents:fresh.supplierPayableUsdCents,warehouseStorageId:fresh.warehouseStorageId,logisticName:fresh.carrier,supplierBalanceApproved:true}]);
 const id=ledger("SELECT teyza_supplier_commerce.save_cart_quote(:'q'::uuid,:'u',:'postal',:'hash',:'items'::jsonb,:'sub'::bigint,:'shipping'::bigint,:'reserve'::bigint,:'amount'::bigint,:'from'::date,:'to'::date,:'expires'::timestamptz);",{q:quote,u:uid,postal:a.postalCode,hash:addrHash,items,sub:String(sub),shipping:String(shipping),reserve:String(reserve),amount:String(amount),from,to,expires:exp});
 if(id!==quote)throw Error('Pilot cart persistence rejected');
 const p=parse(ledger("SELECT teyza_supplier_commerce.claim_order_payment(:'u',:'q'::uuid,:'req'::uuid,:'hash',:'address'::jsonb,:'email','live');",{u:uid,q:quote,req:request,hash:addrHash,address:JSON.stringify(a),email:buyer.email}));
 if(!p||p.claimed!==true||p.amount!==amount||p.currency!=='ZAR'||p.mode!=='live')throw Error('Private checkout claim invalid');
 writeOnce(path.join(dir,'live-payment-reference.json'),{reference:p.reference,orderId:p.orderId,amountCents:amount,currency:'ZAR',environment:'live',pilotDatabase:db});
 let host;
 try{
  host=await pay.initialize(p,buyer.email);
  if(host.reference!==p.reference)throw Error('Paystack reference mismatch');
  const accepted=parse(ledger("SELECT teyza_supplier_commerce.record_checkout(:'ref','live',:'url');",{ref:p.reference,url:host.authorization_url}));
  if(accepted.state!=='checkout_open')throw Error('Hosted link persistence rejected');
 }catch(e){ledger("SELECT teyza_supplier_commerce.record_checkout(:'ref','live',NULL);",{ref:p.reference});throw Error('Live initialization uncertain; never repeat payment initialization blindly');}
 console.log('CONTROLLED REAL PAYSTACK PILOT – '+(amount/100).toFixed(2)+' ZAR. Only Mandla may complete the approved payment.');
 console.log(host.authorization_url);
 console.log('Waiting for provider verification; no supplier order is submitted until payment verifies.');
 let verified=null;
 for(let i=0;i<48;i++){await sleep(10000);try{verified=await pay.verify(p);break;}catch(e){if(!e.retryable&&e.code!=='payment_not_successful')throw Error('Provider verification rejected');}}
 if(!verified)throw Error('Payment not verified within time; preserve reference, reconcile before any further attempt');
 const args={ref:verified.reference,amount:String(verified.amount),tx:verified.id};
 const sql="SELECT teyza_supplier_commerce.record_verified_payment(:'ref','live',:'amount'::bigint,'ZAR',:'tx');";
 const first=parse(ledger(sql,args)),repeat=parse(ledger(sql,args));
 if(first.orderId!==p.orderId||repeat.orderId!==p.orderId||first.state!==repeat.state)throw Error('Real payment ledger mismatch');
 receipt(dir,{pilotPaystackLiveVerified:true,mode:'live',amountCents:verified.amount,currency:verified.currency,reference:verified.reference,ledgerState:first.state,duplicateVerification:'idempotent',supplierOrderCreated:false});
 if(first.state!=='paid')throw Error('Paid order held for manual review; no supplier order or debit');
 const input={mode:'live',liveOrderApproved:true,supplierBalanceApproved:true,orderId:p.orderId,items:[{vid:fresh.vendorId,quantity:1,approved:true,unitSupplierUsdCents:fresh.supplierUnitUsdCents}],address:{countryCode:'ZA',recipientName:a.recipient,phone:a.phone,postalCode:a.postalCode,province:a.province,city:a.city,line1:a.line1,line2:a.line2},offerFingerprint:fresh.fingerprint,addressHash:addrHash,quoteExpiresAt:Date.parse(exp),customerTotalCents:amount,customerPaymentRef:p.reference,customerTransactionId:String(verified.id),maxSupplierUsdCents:fresh.supplierPayableUsdCents,fromCountryCode:'CN',warehouseStorageId:fresh.warehouseStorageId,logisticName:fresh.carrier};
 writeOnce(path.join(dir,'live-supplier-input.json'),input);
 await lockCJ(async({secret,bounded,lookup,withAccountLock})=>{
  const journal={get:async id=>parse(fulfil("SELECT teyza_supplier_commerce.fulfilment_journal_get(:'id'::uuid);",{id})),cas:async(id,version,next)=>{
   const sql=version==null?"SELECT teyza_supplier_commerce.fulfilment_journal_cas(:'id'::uuid,NULL,:'record'::jsonb);":"SELECT teyza_supplier_commerce.fulfilment_journal_cas(:'id'::uuid,:'version'::int,:'record'::jsonb);";
   return fulfil(sql,{id,record:JSON.stringify(next),...(version==null?{}:{version:String(version)})})==='t';
  }};
  const adapter=createCjLiveFulfilment({runtimeMode:'live',allowLiveCreate:true,allowLiveBalancePayment:true,accessToken:secret,fetchImpl:bounded,journal,withAccountLock,
   verifyCustomerPaid:async()=>pay.verify(p),revalidate:async()=>{
    const updated=await quotePlan(fresh,lookup);
    if(updated.supplierUnitUsdCents!==fresh.supplierUnitUsdCents||updated.supplierPayableUsdCents!==fresh.supplierPayableUsdCents)throw Error('Pilot supplier cost changed; manual review required');
    return {approved:true,offerFingerprint:fresh.fingerprint,addressHash:addrHash,address:input.address,items:[{vid:fresh.vendorId,quantity:1,approved:true,unitSupplierUsdCents:updated.supplierUnitUsdCents,stock:updated.directStock,warehouseVerified:true,warehouseCountryCode:'CN',warehouseStorageId:fresh.warehouseStorageId}],fromCountryCode:'CN',warehouseStorageId:fresh.warehouseStorageId,logisticName:fresh.carrier,cjPayableUsdCents:updated.supplierPayableUsdCents,recheckedAt:Date.now(),expiresAt:Math.min(Date.parse(updated.quoteExpiresAt),Date.parse(exp))};
   }});
  for(let i=0;i<18;i++){
   const r=await adapter.advance(input);
   const safe={state:r.state,requiresReview:r.requiresReview===true,reason:r.reason??null,providerOrderId:r.providerOrderId??null,supplierPaid:r.supplierPaid===true,actualFulfilled:r.actualFulfilled===true};
   receipt(dir,safe);
   if(r.supplierPaid===true){console.log('CONTROLLED REAL SUPPLIER PAYMENT VERIFIED; SHIPMENT/DELIVERY STILL PENDING. PUBLIC CHECKOUT REMAINS DISABLED.');return;}
   if(r.requiresReview===true)throw Error('Supplier order held for review; do not retry payment blindly');
  }
  throw Error('Controlled pilot stages incomplete; reconcile preserved journal');
 });
}
if(require.main===module)run().catch(e=>{const safe=e?.message??'unknown error';console.error('CONTROLLED PILOT STOPPED: '+safe);process.exitCode=1;});
module.exports={validateApproved};
