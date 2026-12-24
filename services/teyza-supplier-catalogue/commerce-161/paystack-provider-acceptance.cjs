'use strict';
// Operator-only PAYSTACK TEST-mode acceptance using a disposable PostgreSQL DB.
// No actual customer payment, live credentials, or supplier orders. The test
// checkout URL is emitted once; operator completes it with Paystack test card.
const fs=require('node:fs'),{spawnSync}=require('node:child_process'),{randomUUID}=require('node:crypto'),{setTimeout:sleep}=require('node:timers/promises');
const {createPaystackSupplier}=require('../commerce-159/paystack-supplier-159.cjs');
const KEY='/opt/teyza-registration-payment/private/paystack-test-secret';
function secret(){
 const fd=fs.openSync(KEY,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
 try{const st=fs.fstatSync(fd);if(!st.isFile()||st.uid!==0||(st.mode&0o077)||st.size>4096)throw Error('Unsafe test secret');
  const k=fs.readFileSync(fd,'utf8').trim();if(!/^sk_test_[A-Za-z0-9_-]{8,512}$/.test(k))throw Error('Test secret required');return k;
 }finally{fs.closeSync(fd);}
}
function dbClient(name){
 if(!/^teyza_supplier_qa_[a-f0-9]{12}$/.test(name))throw Error('Disposable acceptance database required');
 return (sql,args={})=>{
  const av=['-u','postgres','--','psql','-X','-qAt','--dbname',name,'-v','ON_ERROR_STOP=1'];
  for(const [key,value] of Object.entries(args)){
   if(!/^[a-z_]+$/.test(key)||typeof value!=='string'||value.length>4000)throw Error('Invalid parameter');
   av.push('-v',key+'='+value);
  }
  const r=spawnSync('/usr/sbin/runuser',av,{input:'SET ROLE teyza_supplier_checkout_api;\n'+sql,encoding:'utf8',timeout:15000,maxBuffer:256*1024});
  if(r.status!==0)throw Error('Disposable supplier DB query rejected');
  return r.stdout.trim();
 };
}
async function main(){
 if(process.getuid()!==0||process.argv.length!==3)throw Error('Operator acceptance invocation required');
 const query=dbClient(process.argv[2]),provider=createPaystackSupplier({mode:'test',apiKey:secret(),callbackUrl:'https://teyza.co.za/order-payment-return.html'});
 const quote=randomUUID(),request=randomUUID(),hash='a'.repeat(64),uid='supplier-qa-fixture',email='teyza-supplier-qa@example.com',amount=2000;
 const rows=JSON.stringify([{productId:'b'.repeat(64),fingerprint:'c'.repeat(64),variantId:'fixture-variant',quantity:1,maxSupplierLandedCents:1000}]);
 const address=JSON.stringify({country:'ZA',postalCode:'4001',line1:'Fixture address only'});
 const id=query("SELECT teyza_supplier_commerce.save_cart_quote(:'quote'::uuid,:'uid','4001',:'hash',:'items'::jsonb,1500,200,300,2000,CURRENT_DATE+2,CURRENT_DATE+4,clock_timestamp()+interval '14 minutes');",{quote,uid,hash,items:rows});
 if(id!==quote)throw Error('Test cart quote not persisted');
 const raw=query("SELECT teyza_supplier_commerce.claim_order_payment(:'uid',:'quote'::uuid,:'req'::uuid,:'hash',:'address'::jsonb,:'email','test');",{uid,quote,req:request,hash,address,email});
 const order=JSON.parse(raw);
 if(order.claimed!==true||order.amount!==amount||order.mode!=='test'||order.currency!=='ZAR')throw Error('Test payment ownership invalid');
 try{
  const host=await provider.initialize(order,email);
  if(host.reference!==order.reference)throw Error('Test reference mismatch');
  const accepted=JSON.parse(query("SELECT teyza_supplier_commerce.record_checkout(:'reference','test',:'url');",{reference:host.reference,url:host.authorization_url}));
  if(accepted.state!=='checkout_open')throw Error('Test checkout URL not stored');
  console.log('PAYSTACK TEST CHECKOUT ONLY – no real money:');
  console.log(host.authorization_url);
  console.log('Open URL, use only official Paystack test card details. Waiting up to eight minutes for server verification...');
 }catch{
  query("SELECT teyza_supplier_commerce.record_checkout(:'reference','test',NULL);",{reference:order.reference});
  throw Error('Test checkout initialization failed or ambiguous; no retry attempted');
 }
 let verified=null;
 for(let i=0;i<48;i++){
  await sleep(10000);
  try{verified=await provider.verify(order);break;}catch(e){if(!e.retryable&&e.code!=='payment_not_successful')throw Error('Test verification rejected');}
 }
 if(!verified)throw Error('Test payment was not completed in the allotted time');
 const args={reference:verified.reference,amount:String(verified.amount),transaction:verified.id};
 const sql="SELECT teyza_supplier_commerce.record_verified_payment(:'reference','test',:'amount'::bigint,'ZAR',:'transaction');";
 const first=JSON.parse(query(sql,args)),repeat=JSON.parse(query(sql,args));
 if(first.state!=='test_paid'||repeat.state!=='test_paid'||first.orderId!==repeat.orderId)throw Error('Test payment verification/idempotency failed');
 console.log(JSON.stringify({paystackTestCheckout:'success',serverVerified:true,currency:'ZAR',amountCents:verified.amount,environment:'test',databaseState:first.state,duplicateVerification:'idempotent',customerCharged:false,supplierOrderSubmitted:false}));
 console.log('PAYSTACK TEST ACCEPTANCE PASSED');
}
if(require.main===module)main().catch(e=>{console.error('TEST ACCEPTANCE STOPPED: '+e.message);process.exitCode=1;});
