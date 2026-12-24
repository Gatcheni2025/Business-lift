'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {createCjLiveFulfilment,usdCents,orderNumber}=require('./cj-live-fulfilment-159.cjs');
const NOW=Date.UTC(2026,11,24,8,0,0),EXP=NOW+900000,ORDER='12345678-1234-4123-8123-aabbccddeeff',NUMBER='teyza-live-'+ORDER,TOKEN='fixture_not_a_real_token',PROVIDER='1234567890123456789',CODE='SD-FIXTURE-111',PARENT='CJ-FIXTURE-222',PAY='PAY-FIXTURE-333',BASE='https://developers.cjdropshipping.com/api2.0/v1';
const A={countryCode:'ZA',recipientName:'Synthetic Fixture',phone:'+27123456789',postalCode:'0001',province:'Gauteng',city:'Pretoria',line1:'1 Synthetic Test-only Road',line2:'Fixture unit'};
const ITEMS=[{vid:'V111',quantity:1,approved:true,unitSupplierUsdCents:1000},{vid:'V222',quantity:2,approved:true,unitSupplierUsdCents:500}];
const O={mode:'live',liveOrderApproved:true,supplierBalanceApproved:true,orderId:ORDER,items:ITEMS,address:A,fromCountryCode:'CN',warehouseStorageId:'WH-CN-FIXTURE',logisticName:'CJPacket Ordinary',offerFingerprint:'a'.repeat(64),addressHash:'b'.repeat(64),quoteExpiresAt:EXP,customerTotalCents:67919,customerPaymentRef:'teyza-supplier-'+ORDER,customerTransactionId:'987654321',maxSupplierUsdCents:3500,maxSupplierCnyCents:26000,usdToCnyMicros:7250000};
const USD=3200;
const stamp=n=>new Date(n).toISOString().slice(0,19).replace('T',' ');
// Real durable SQLite journal fixture (not the production Postgres implementation).
// Re-open file-backed DB to test process restarts; each mutation requires CAS.
function journal(db){
 db.exec(`CREATE TABLE IF NOT EXISTS cj_fixture(order_id TEXT PRIMARY KEY, version INTEGER, record TEXT, customer_ref TEXT UNIQUE, customer_tx TEXT UNIQUE, provider TEXT UNIQUE, parent TEXT UNIQUE, payid TEXT UNIQUE)`);
 return {get:async id=>{const x=db.prepare('SELECT record FROM cj_fixture WHERE order_id=?').get(id);return x?JSON.parse(x.record):null;},cas:async(id,expected,r)=>{
  const args=[r.version,JSON.stringify(r),r.customerPaymentRef,r.customerTransactionId,r.providerOrderId??null,r.parentId??null,r.payId??null];
  if(expected===null){const x=db.prepare('INSERT OR IGNORE INTO cj_fixture(version,record,customer_ref,customer_tx,provider,parent,payid,order_id) VALUES(?,?,?,?,?,?,?,?)').run(...args,id);return x.changes===1;}
  if(r.version!==expected+1)return false;const x=db.prepare('UPDATE cj_fixture SET version=?,record=?,customer_ref=?,customer_tx=?,provider=?,parent=?,payid=? WHERE order_id=? AND version=?').run(...args,id,expected);return x.changes===1;
 }};
}
const ok=data=>new Response(JSON.stringify({code:200,result:true,data}));
const cartLike=(data,code=true)=>new Response(JSON.stringify({...(code?{code:200}:{}),success:true,data}));
function orderLines(key){return ITEMS.map((x,i)=>({[key]:x.vid,quantity:x.quantity,price:x.unitSupplierUsdCents/100,sellPrice:x.unitSupplierUsdCents/100,storeLineItemId:NUMBER+'-'+(i+1)}));}
function fixture({db=new DatabaseSync(':memory:'),cfg={},modify=()=>{},freshModify=x=>x,paidModify=x=>x,provider={}}={}){
 const j=journal(db),calls=[];let now=NOW;
 const state={status:null,amount:32,paidAt:null,tracking:null,zip:'0001',...provider};
 const details=()=>({orderId:PROVIDER,orderNum:NUMBER,cjOrderCode:CODE,cjOrderId:['UNPAID','UNSHIPPED','SHIPPED','DELIVERED'].includes(state.status)?PARENT:null,isSandbox:0,orderStatus:state.status,orderAmount:state.amount,isComplete:1,currency:'USD',paymentDate:state.paidAt,fromCountryCode:'CN',storageId:'WH-CN-FIXTURE',shippingCountryCode:'ZA',shippingProvince:A.province,shippingCity:A.city,shippingCustomerName:A.recipientName,shippingAddress:A.line1,shippingAddress2:A.line2,shippingPhone:A.phone,shippingZip:state.zip,logisticName:O.logisticName,productList:orderLines('vid'),trackNumber:state.tracking,trackingProvider:'Synthetic carrier'});
 const fetchImpl=async(url,opts)=>{
  assert.equal(opts.redirect,'error');assert.ok(opts.signal instanceof AbortSignal);assert.equal(opts.headers['CJ-Access-Token'],TOKEN);
  const u=new URL(url);assert.equal(u.origin,'https://developers.cjdropshipping.com');const path=url.slice(BASE.length).split('?')[0],b=opts.body?JSON.parse(opts.body):null;calls.push({path,method:opts.method,body:b});
  const overridden=await modify({path,b,state,details,opts,j,calls});if(overridden!==undefined)return overridden;
  if(path==='/shopping/order/createOrderV3'){
   assert.equal((await j.get(ORDER)).state,'creating');assert.equal(opts.method,'POST');assert.equal(b.orderNumber,NUMBER);assert.equal(b.isSandbox,0);assert.equal(b.orderFlow,1);assert.equal(b.shopLogisticsType,2);assert.equal(b.payType,undefined);assert.equal(b.shippingCountryCode,'ZA');assert.equal(b.shippingZip,'0001');assert.equal(b.logisticName,O.logisticName);assert.deepEqual(b.products,ITEMS.map((x,i)=>({vid:x.vid,quantity:x.quantity,storeLineItemId:NUMBER+'-'+(i+1)})));state.status='CREATED';return ok({orderNumber:NUMBER,orderId:PROVIDER,logisticsMiss:false,interceptOrderReasons:[],productInfoList:orderLines('variantId')});
  }
  if(path==='/shopping/order/getOrderDetail'){assert.equal(opts.method,'GET');assert.ok([NUMBER,PROVIDER].includes(u.searchParams.get('orderId')));return ok(details());}
  if(path==='/shopping/order/list'){assert.equal(opts.method,'GET');assert.equal(u.searchParams.get('shipmentOrderId'),PARENT);return ok({total:1,list:[details()]});}
  if(path==='/shopping/order/addCart'){assert.equal((await j.get(ORDER)).state,'carting');assert.equal(state.status,'CREATED');assert.deepEqual(b,{cjOrderIdList:[CODE]});state.status='IN_CART';return cartLike({successCount:1,addSuccessOrders:[CODE],interceptOrders:[]});}
  if(path==='/shopping/order/addCartConfirm'){assert.equal((await j.get(ORDER)).state,'confirming');assert.equal(state.status,'IN_CART');assert.deepEqual(b,{cjOrderIdList:[CODE]});state.status='UNPAID';return cartLike({result:0,shipmentsId:PARENT,interceptOrders:[]});}
  if(path==='/shopping/order/saveGenerateParentOrder'){assert.equal((await j.get(ORDER)).state,'generating');assert.equal(state.status,'UNPAID');assert.deepEqual(b,{shipmentOrderId:PARENT});return cartLike({result:0,payId:PAY,orderMoney:32,payExpireTime:stamp(NOW+86400000),successOrders:[CODE],unMatchOrderCodes:[],unMatchProductCodes:[],interceptOrders:[]},false);}
  if(path==='/shopping/pay/payBalanceV2'){assert.equal((await j.get(ORDER)).state,'paying');assert.equal(state.status,'UNPAID');assert.deepEqual(b,{shipmentOrderId:PARENT,payId:PAY});state.status='UNSHIPPED';state.paidAt=stamp(now);return ok(PARENT);}
  assert.fail('unexpected provider endpoint in mock '+path);
 };
 const config={runtimeMode:'live',allowLiveCreate:true,allowLiveBalancePayment:true,accessToken:TOKEN,fetchImpl,journal:j,withAccountLock:async f=>f(),verifyCustomerPaid:async o=>paidModify({id:o.customerTransactionId,reference:o.customerPaymentRef,amount:o.customerTotalCents,currency:'ZAR',domain:'live',status:'success'}),revalidate:async o=>freshModify({approved:true,offerFingerprint:o.offerFingerprint,addressHash:o.addressHash,address:o.address,items:o.items.map(x=>({...x,approved:true,stock:100,warehouseVerified:true,warehouseCountryCode:'CN',warehouseStorageId:o.warehouseStorageId})),fromCountryCode:'CN',warehouseStorageId:o.warehouseStorageId,logisticName:o.logisticName,cjPayableUsdCents:USD,usdToCnyMicros:O.usdToCnyMicros,recheckedAt:now,expiresAt:Math.min(now+60000,o.quoteExpiresAt)}),clock:()=>now,...cfg};
 return {a:createCjLiveFulfilment(config),restart:()=>createCjLiveFulfilment(config),db,j,calls,state,setNow:x=>{now=x;}};
}
const pathCount=(f,path)=>f.calls.filter(c=>c.path.endsWith('/'+path)).length;
async function to(f,state){for(let i=0;i<18;i++){const r=await f.a.advance(O);if(r.state===state)return r;if(r.requiresReview)assert.fail('stopped before '+state+': '+r.state+' '+r.reason);}assert.fail('state not reached '+state);}

test('runtime and both opt-in flags required; fresh authenticated paid ZAR transaction and approval before ANY provider request',async()=>{
 for(const cfg of [{runtimeMode:'disabled'},{allowLiveCreate:false},{allowLiveBalancePayment:false}]){const f=fixture({cfg});try{await assert.rejects(()=>f.a.advance(O),/live_cj_fulfilment_disabled/);assert.equal(f.calls.length,0);}finally{f.db.close();}}
 for(const input of [{...O,mode:'test'},{...O,supplierBalanceApproved:false},{...O,liveOrderApproved:false}]){const f=fixture();try{await assert.rejects(()=>f.a.advance(input),/not_approved/);assert.equal(f.calls.length,0);}finally{f.db.close();}}
 for(const change of [p=>({...p,amount:1}),p=>({...p,status:'pending'}),p=>({...p,reference:'other'}),p=>({...p,domain:'test'}),p=>({...p,currency:'USD'}),p=>({...p,id:'wrong'})]){const f=fixture({paidModify:change});try{const r=await f.a.advance(O);assert.equal(r.reason,'customer_payment_not_verified');assert.equal(f.calls.length,0);}finally{f.db.close();}}
});
test('verified stock exact unit prices/address/hashes, fresh quote/expiry and USD/CNY approved cap prevent writes on mismatch',async()=>{
 for(const change of [r=>({...r,approved:false}),r=>({...r,offerFingerprint:'c'.repeat(64)}),r=>({...r,address:{...r.address,postalCode:'4001'}}),r=>({...r,items:r.items.map((x,i)=>i===0?{...x,stock:0}:x)}),r=>({...r,items:r.items.map((x,i)=>i===0?{...x,unitSupplierUsdCents:1001}:x)}),r=>({...r,items:r.items.map(x=>({...x,warehouseVerified:false}))}),r=>({...r,items:r.items.map(x=>({...x,warehouseCountryCode:'US'}))}),r=>({...r,warehouseStorageId:'other'}),r=>({...r,items:r.items.map(x=>({...x,warehouseStorageId:'other'}))}),r=>({...r,cjPayableUsdCents:3501}),r=>({...r,usdToCnyMicros:7000000}),r=>({...r,recheckedAt:NOW-300001}),r=>({...r,expiresAt:NOW})]){const f=fixture({freshModify:change});try{const r=await f.a.advance(O);assert.equal(r.requiresReview,true);assert.equal(f.calls.length,0);}finally{f.db.close();}}
 const f=fixture();try{const r=await f.a.advance({...O,maxSupplierCnyCents:23000});assert.equal(r.reason,'supplier_amount_exceeds_cny_approval');assert.equal(f.calls.length,0);}finally{f.db.close();}
 assert.equal(usdCents('32.10'),3210);assert.throws(()=>usdCents('1.001'),/invalid_cj_usd_amount/);
});
test('full official fake merchant flow commits one claim per mutation; only exact live provider GET after balance ack marks supplier paid; tracking distinct',async()=>{
 const f=fixture();try{
  const a=await to(f,'balance_ack');assert.equal(a.supplierPaid,false);assert.equal(pathCount(f,'payBalanceV2'),1);
  const p=await f.restart().advance(O);assert.equal(p.state,'supplier_paid');assert.equal(p.supplierPaid,true);assert.equal(p.actualFulfilled,false);
  for(const path of ['createOrderV3','addCart','addCartConfirm','saveGenerateParentOrder','payBalanceV2'])assert.equal(pathCount(f,path),1);
  assert.equal((await f.restart().advance(O)).supplierPaid,true);assert.equal(pathCount(f,'payBalanceV2'),1);
  f.state.status='SHIPPED';f.state.tracking='TRACK-FIXTURE-1';const t=await f.a.tracking(O);assert.equal(t.supplierShipped,true);assert.equal(t.actualFulfilled,false);
  f.state.status='DELIVERED';assert.equal((await f.a.tracking(O)).actualFulfilled,true);
  assert.ok(f.calls.every(c=>c.path!='/shopping/pay/payBalance'&&c.path!='/shopping/order/createOrderV2'));
 }finally{f.db.close();}
});
test('ambiguous balance timeout after provider debit reconciles by verified exact GET, never duplicate balance POST',async()=>{
 const f=fixture({modify:async({path,state,j})=>{if(path.endsWith('/payBalanceV2')){assert.equal((await j.get(ORDER)).state,'paying');state.status='UNSHIPPED';state.paidAt=stamp(NOW);throw Error('synthetic provider timeout');}}});try{
  const p=await to(f,'paying');assert.equal(p.supplierPaid,false);assert.equal(pathCount(f,'payBalanceV2'),1);
  const r=await f.restart().advance(O);assert.equal(r.supplierPaid,true);assert.equal(pathCount(f,'payBalanceV2'),1);await f.restart().advance(O);assert.equal(pathCount(f,'payBalanceV2'),1);
 }finally{f.db.close();}
});
test('ambiguous balance timeout with provider still UNPAID remains read-only manual reconciliation; quote expiry does not hide late debit',async()=>{
 const f=fixture({modify:async({path})=>{if(path.endsWith('/payBalanceV2'))throw Error('timeout');}});try{
  const p=await to(f,'paying');assert.equal(p.supplierPaid,false);const r=await f.restart().advance(O);assert.equal(r.requiresReview,true);assert.equal(r.supplierPaid,false);assert.equal(pathCount(f,'payBalanceV2'),1);
  f.setNow(EXP+60000);f.state.status='UNSHIPPED';f.state.paidAt=stamp(EXP+60000);const late=await f.restart().advance(O);assert.equal(late.supplierPaid,true);assert.equal(pathCount(f,'payBalanceV2'),1);
 }finally{f.db.close();}
});
test('unexpected provider parent members, changed generated amount/cap, missing postcode echo or expired quote never releases real payment',async()=>{
 const f1=fixture({modify:async({path,details})=>{if(path.endsWith('/list'))return ok({total:2,list:[details(),details()]});}});try{const x=await to(f1,'confirm_ack');assert.equal(x.requiresReview,false);assert.equal((await f1.a.advance(O)).reason,'cj_parent_membership_mismatch');assert.equal(pathCount(f1,'payBalanceV2'),0);}finally{f1.db.close();}
 const f2=fixture({modify:async({path})=>{if(path.endsWith('/saveGenerateParentOrder'))return cartLike({result:0,payId:PAY,orderMoney:33,payExpireTime:stamp(NOW+86400000),successOrders:[CODE],interceptOrders:[]});}});try{const x=await to(f2,'manual_review');assert.equal(x.reason,'cj_payment_amount_or_expiry_changed');assert.equal(pathCount(f2,'payBalanceV2'),0);}finally{f2.db.close();}
 const f3=fixture({provider:{zip:undefined}});try{await to(f3,'payment_ready');const r=await f3.a.advance(O);assert.equal(r.reason,'cj_postcode_echo_unavailable_manual_payment_required');assert.equal(pathCount(f3,'payBalanceV2'),0);}finally{f3.db.close();}
 const f4=fixture();try{await to(f4,'payment_ready');f4.setNow(EXP+1);assert.equal((await f4.a.advance(O)).reason,'approved_quote_recheck_failed');assert.equal(pathCount(f4,'payBalanceV2'),0);}finally{f4.db.close();}
});
test('ambiguous create uses deterministic custom reference read-only reconcile, not duplicate create',async()=>{
 const f=fixture({modify:async({path,b,state,j})=>{if(path.endsWith('/createOrderV3')){assert.equal(b.orderNumber,NUMBER);assert.equal((await j.get(ORDER)).state,'creating');state.status='CREATED';throw Error('timeout');}}});try{const first=await f.a.advance(O);assert.equal(first.state,'creating');assert.equal(first.requiresReview,true);const found=await f.restart().advance(O);assert.equal(found.state,'created');assert.equal(pathCount(f,'createOrderV3'),1);}finally{f.db.close();}
});
test('actual provider assigned warehouse must match fresh approved subwarehouse; missing/changed warehouse blocks before balance',async()=>{
 const f=fixture({modify:async({path,details})=>{if(path.endsWith('/getOrderDetail'))return ok({...details(),storageId:'OTHER-WAREHOUSE'});}});try{await to(f,'create_ack');const r=await f.a.advance(O);assert.equal(r.reason,'cj_order_detail_mismatch');assert.equal(pathCount(f,'payBalanceV2'),0);}finally{f.db.close();}
});
test('CAS failure before write and immutable snapshot changed after claim cannot mutate provider',async()=>{
 const f=fixture();try{await f.a.advance(O);await assert.rejects(()=>f.a.advance({...O,customerTotalCents:1}),/journal_order_conflict/);assert.equal(pathCount(f,'createOrderV3'),1);}finally{f.db.close();}
 const f2=fixture({cfg:{journal:{get:async()=>null,cas:async()=>false}}});try{await assert.rejects(()=>f2.a.advance(O),/journal_state_conflict/);assert.equal(f2.calls.length,0);}finally{f2.db.close();}
});
