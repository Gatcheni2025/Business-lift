'use strict';
// Controlled live admission, independent of webhook/verification availability.
// The immutable merchant and payment release remains installed.
const fs=require('node:fs'),path=require('node:path');
const ROOT='/opt/teyza-commerce/current';
const ADMISSION='/opt/teyza-commerce-live/admission.json';
const TERMS='teyza-selling-r99-monthly-v1',ROUTE='/api/commerce/v1/payment';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const fail=status=>Object.assign(Error('Commerce purchase unavailable'),{status});
function parseAdmission(raw){
 const x=JSON.parse(raw);
 if(!x||x.schema!==1||Object.keys(x).length!==3||
    !['sell','advertise'].every(k=>Array.isArray(x[k])&&x[k].length<=10000&&x[k].every(uuid)&&new Set(x[k]).size===x[k].length))throw fail(503);
 return x;
}
function readAdmission(file=ADMISSION){
 try{
  const s=fs.lstatSync(file);
  if(!s.isFile()||s.uid!==0||(s.mode&0o022)!==0||s.size>1000000)return null;
  return parseAdmission(fs.readFileSync(file,'utf8'));
 }catch{return null;}
}
function createLiveHandler({db,verify,growth,selling,secret,createPaymentRuntime,shopperCards=null,sellerBank=null,nativeCommerce=null,admission=readAdmission}){
 function allowed(service,reg){
  const x=admission();
  return !!(x&&Array.isArray(x[service])&&x[service].includes(reg));
 }
 function guard(service,adapter){
  return async(identity,data)=>{
   // Called only after the original runtime authenticated the owner and
   // matched the business. Recheck the owner and active listing before
   // consulting the root-operator admission list.
   const response=(await db.query('SELECT teyza_registration.commerce_payment_references($1,$2,$3,$4,$5) AS response',
     [identity.firebaseUid,identity.providerId,identity.providerSubject,identity.email,'live'])).rows[0]?.response;
   if(response?.status!==200||!uuid(response.result?.registrationId)||response.result?.listingActive!==true)throw fail(403);
   if(!allowed(service,response.result.registrationId))throw fail(409);
   return adapter.start(identity,data);
  };
 }
 const handler=createPaymentRuntime({db,verify,secret,shopperCards,sellerBank,nativeCommerce,environment:'live',enabled:true,liveAccepted:true,
    growth:{...growth,start:guard('advertise',growth)},
    selling:{...selling,start:guard('sell',selling)}});
 return async req=>{
  const result=await handler(req);
  if(req.method==='GET'&&req.url===ROUTE+'/health'&&result.status===200){
   const x=admission(),sell=!!x?.sell?.length,advertise=!!x?.advertise?.length;
   return {...result,body:{...result.body,checkoutReady:!!x,sellingCheckoutReady:sell,advertisingCheckoutReady:advertise}};
  }
  // The original owner-bound result never contains another owner's ID.
  // Keep verification, renewal and cancellation working even if admission
  // is removed, and expose the relevant purchase eligibility to the UI.
  if(req.method==='POST'&&req.url===ROUTE&&result.status===200&&!/^Bearer vps1\./.test(req.headers?.authorization||'')&&uuid(result.body?.registrationId)){
   const reg=result.body.registrationId;
   return {...result,body:{...result.body,sellingCheckoutEligible:allowed('sell',reg),advertisingCheckoutEligible:allowed('advertise',reg)}};
  }
  return result;
 };
}
async function main(){
 let db,bytes;
 try{
  const env=process.env;
  if(env.TEYZA_COMMERCE_PAYMENT_ENABLED!=='true'||env.TEYZA_COMMERCE_PAYMENT_ENVIRONMENT!=='live'||
     ['TEYZA_COMMERCE_LIVE_ACCEPTED','TEYZA_COMMERCE_WEBHOOK_FANOUT_ACCEPTED','TEYZA_COMMERCE_HISTORY_ACCEPTED'].some(k=>env[k]!=='true'))throw Error('Live acceptance missing');
  const dir=env.CREDENTIALS_DIRECTORY;
  if(!dir||!path.isAbsolute(dir))throw Error('Protected credentials unavailable');
  bytes=fs.readFileSync(path.join(dir,'paystack-secret'));
  const secret=bytes.toString('utf8').trim();
  const planCode=fs.readFileSync(path.join(dir,'selling-plan'),'utf8').trim(),listingPlanCode=fs.readFileSync(path.join(dir,'listing-plan'),'utf8').trim();
  const {Pool}=require('pg');
  const {createVerifier}=require(ROOT+'/owner-auth-compat.cjs');
  const {createPaymentRuntime,createServer,checkRole}=require(ROOT+'/commerce/payment-runtime.cjs');
  const {createGrowthCheckout}=require(ROOT+'/commerce/growth-checkout.cjs');
  const {createSellingCheckout,TERMS:terms}=require(ROOT+'/commerce/selling-checkout.cjs');
  if(terms!==TERMS)throw Error('Terms differ');
  db=new Pool({connectionString:'postgresql://teyza_commerce_payment@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql',max:4,connectionTimeoutMillis:4000,statement_timeout:8000});
  db.on('error',()=>process.stderr.write('Commerce payment database interrupted.\n'));
  await checkRole(db);
  const verify=createVerifier({apiKey:env.TEYZA_FIREBASE_WEB_API_KEY});
  const options={db,secret,environment:'live',enabled:true,liveAccepted:true};
  const nativeEnabled=env.TEYZA_NATIVE_COMMERCE_ACCEPTED==='true';
  const growth=createGrowthCheckout(options),selling=createSellingCheckout({...options,planCode,listingPlanCode,nativeEnabled});
  let nativeCommerce=null;
  if(nativeEnabled){
   const {createNativeCommerceRoute}=require(ROOT+'/agent-assist/native-commerce-route.cjs');
   const {createBillingMailClient,checkBillingMail}=require(ROOT+'/agent-assist/native-billing-mail.cjs');
   const r=(await db.query("SELECT teyza_registration.native_billing_status_route(repeat('0',64)) AS denied,has_function_privilege(current_user,'teyza_registration.native_selling_claim(text,uuid,text,text,text,boolean,boolean)','EXECUTE') AS claim")).rows[0];
   if(r?.denied?.status!==401||r.claim!==true)throw Error('Native payment role not verified');
   if(await checkBillingMail()!==true)throw Error('Private billing relay not ready');
   nativeCommerce=createNativeCommerceRoute({db,selling,sendBillingProof:createBillingMailClient(),ready:()=>true});
  }
  await selling.checkPlan();
  let shopperCards=null,sellerBank=null;
  if(env.TEYZA_SHOPPER_CARD_ACCEPTED==='true'){
   const {createShopperCardCheckout}=require('/opt/teyza-seller-banking/shopper-card-checkout.cjs');
   const fingerprintKey=fs.readFileSync(path.join(dir,'seller-settlement-fingerprint-key'));
   shopperCards=createShopperCardCheckout({db,secret,fingerprintKey,enabled:true});
  }
  if(env.TEYZA_SELLER_BANK_INTAKE_ACCEPTED==='true'){
   const {createSellerBankIntake}=require(ROOT+'/commerce/seller-bank-intake.cjs');
   const key=fs.readFileSync(path.join(dir,'seller-bank-intake-key'));
   sellerBank=createSellerBankIntake({db,secret,key,enabled:true});
  }
  const server=createServer(createLiveHandler({db,verify,growth,selling,secret,createPaymentRuntime,shopperCards,sellerBank,nativeCommerce}));
  server.on('error',()=>{bytes.fill(0);db.end().finally(()=>process.exit(1));});
  server.listen(18792,'127.0.0.1',()=>process.stdout.write('Live Paystack receiver ready; new purchases require root admission.\n'));
  const stop=()=>server.close(()=>{bytes.fill(0);db.end().finally(()=>process.exit(0));});
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
 }catch{bytes?.fill(0);if(db)await db.end();process.stderr.write('Live commerce payment startup rejected.\n');process.exitCode=1;}
}
if(require.main===module)void main();
module.exports={createLiveHandler,parseAdmission,readAdmission};

