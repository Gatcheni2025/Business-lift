'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const file=path.resolve(__dirname,'../../../web/app-first/public/js/business-growth-v3-advertising-payment.mjs');
const source=fs.readFileSync(file,'utf8').split('\n').filter(l=>!l.startsWith('import ')).join('\n');
const business='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',reference='TZG-'+'a'.repeat(32);
async function setup({service='sell',ready=true,wrongPrice=false,wrongBusiness=false,eligible=true,missingSell=false,prepareFail=false,mapPending=false,gpsAccuracy=20,blocks=2}={}){
 const elements=new Map(),calls=[],redirects=[];
 const $=id=>{if(!elements.has(id))elements.set(id,{value:'',checked:false,hidden:true,disabled:false,addEventListener(){}});return elements.get(id);};
 const user={uid:'owner',getIdToken:async()=>'fixture-token'};
 const owner={schema:1,registrationId:business,state:'approved',businessApproved:true,membershipActive:true,mapPublicationPending:mapPending,businessProfile:{name:'Fixture business',address:'Fixture shop address'}};
 let addressConfirmed=!mapPending;
 const drafts={schema:1,registrationId:business,checkoutReady:false,sell:missingSell?null:{revision:1,details:{interested:true}},
  advertise:{revision:1,details:{title:'Local offer',message:'Explore our local business.',mode:'once',capped:true,blocks,creativeId:business,offerPrice:'R25',area:'Durban'}}};
 const response=x=>({ok:true,json:async()=>x});
 const fetch=async(url,opts={})=>{
  calls.push({url,body:opts.body?JSON.parse(opts.body):null});
  if(url.endsWith('/final-status'))return response(owner);
  if(url.endsWith('/owner-operations')){
   if(opts.body){
    const x=JSON.parse(opts.body);
    assert.equal(x.revision,0);assert.deepEqual(x.draft,{registrationId:business,service:'sell',details:{interested:true}});
    if(prepareFail)return {ok:false,status:409};
    drafts.sell={revision:1,details:{interested:true}};
   }
   return response(drafts);
  }
  if(url.endsWith('/payment/health'))return response({ok:true,schema:1,provider:'paystack',checkoutReady:ready,sellingMonthlyCents:9900,advertisingSevenDaysCents:2900,termsVersion:'teyza-selling-r99-monthly-v1'});
  const b=JSON.parse(opts.body);
  if(url.endsWith('/commerce/v1/ad-builder'))return response({ok:true,...drafts,imageBase64:'YWJjZA==',campaign:null});
  if(url.endsWith('/commerce/v1/location')){if(b.capture?.method==='confirm_address'&&b.capture.confirm===true)addressConfirmed=true;return response({ok:true,registrationId:business,state:addressConfirmed?'not_required':'capture_required',reason:null});}
  if(b.action==='payment_status')return response({ok:true,registrationId:business,sellingCheckoutEligible:eligible,advertisingCheckoutEligible:eligible,payment:null});
  if(b.action==='payment_start')return response({ok:true,registrationId:business,payment:{registrationId:wrongBusiness?'other':business,service,reference,currency:'ZAR',state:'pending',amountCents:wrongPrice?1:service==='sell'?9900:2900*blocks,authorizationUrl:'https://checkout.paystack.com/fixture',renewalState:'awaiting_payment'}});
  throw Error('Unexpected fetch');
 };
 const context={navigator:{geolocation:{getCurrentPosition:success=>success({coords:{latitude:-29.85,longitude:31.02,accuracy:gpsAccuracy},timestamp:Date.now()})}},document:{getElementById:$},location:{search:'?business='+business+'&service='+service,assign:v=>redirects.push(v)},URL,URLSearchParams,AbortSignal,fetch,auth:{currentUser:user},ready:Promise.resolve(),onAuthStateChanged(){},
  signInWithPopup(){},signOut(){},GoogleAuthProvider:function(){},OAuthProvider:function(){},FacebookAuthProvider:function(){}};
 const app=await vm.runInNewContext('(async()=>{'+source+'\nreturn {load,startPayment,renderPayment,requestLocation,price,setStep,validDesign,saveCreative};})()',context);
 await app.load(user);
 if(service==='advertise'&&!mapPending)app.setStep(5);
 return {app,$,calls,redirects};
}
test('locked checkout keeps existing drafts available and never requests payment',async()=>{
 const f=await setup({ready:false});assert.equal(f.$('paymentPanel').hidden,true);f.$('paymentConsent').checked=true;
 await f.app.startPayment();assert.equal(f.calls.filter(x=>x.body?.action==='payment_start').length,0);
});
test('selling consent is explicit; exact R99 and correct owner redirect only',async()=>{
 const f=await setup();assert.equal(f.$('paymentPanel').hidden,false);
 assert.match(f.$('paymentConsentText').textContent,/R99 monthly/);await f.app.startPayment();assert.equal(f.redirects.length,0);
 f.$('paymentConsent').checked=true;await f.app.startPayment();const start=f.calls.find(x=>x.body?.action==='payment_start');
 assert.equal(start.body.data.recurringConsent,true);assert.equal(start.body.data.termsVersion,'teyza-selling-r99-monthly-v1');
 assert.equal(f.redirects[0],'https://checkout.paystack.com/fixture');
});
test('advertising checkout matches saved R29 blocks, unsaved edits cannot be charged',async()=>{
 const f=await setup({service:'advertise'});assert.match(f.$('paymentConsentText').textContent,/R58.00/);
 f.$('blocks').value='3';f.$('paymentConsent').checked=true;await f.app.startPayment();assert.equal(f.redirects.length,0);
 f.$('blocks').value='2';await f.app.startPayment();assert.equal(f.redirects.length,1);
});
test('wrong amount or business never redirects to checkout',async()=>{
 for(const options of [{wrongPrice:true},{wrongBusiness:true}]){
  const f=await setup(options);f.$('paymentConsent').checked=true;await f.app.startPayment();assert.equal(f.redirects.length,0);
 }
});

test('owner admission must be confirmed before starting a new purchase',async()=>{
 const f=await setup({eligible:false});assert.equal(f.$('paymentStart').hidden,true);assert.match(f.$('paymentSummary').textContent,/not yet cleared/);f.$('paymentConsent').checked=true;await f.app.startPayment();assert.equal(f.calls.filter(x=>x.body?.action==='payment_start').length,0);
});

test('saved address alone unlocks eligible advertising checkout; no map link, GPS or automatic payment',async()=>{
 const f=await setup({mapPending:true,eligible:true,service:'advertise'});
 assert.equal(f.$('locationCapture').hidden,false);
 assert.match(f.$('savedShopAddress').textContent,/Fixture shop address/);
 assert.equal(f.$('paymentStart').hidden,true);
 await f.app.requestLocation();assert.equal(f.calls.filter(x=>x.body?.capture?.confirm===true).length,0);
 f.$('locationConsent').checked=true;await f.app.requestLocation();
 const captures=f.calls.filter(x=>x.body?.capture?.confirm===true);assert.equal(captures.length,1);
 assert.deepEqual(captures[0].body.capture,{method:'confirm_address',confirm:true});
 f.app.setStep(5);assert.equal(f.$('paymentStart').hidden,false);
 assert.equal(f.calls.filter(x=>x.body?.action==='payment_start').length,0);
 f.$('paymentConsent').checked=true;await f.app.startPayment();assert.equal(f.redirects.length,1);
});

test('campaign slider and presets show exact fixed price and reset payment consent',async()=>{
 const f=await setup({service:'advertise'});
 assert.match(f.$('durationLabel').textContent,/14 days/);
 f.$('paymentConsent').checked=true;
 f.$('days28').onclick();
 assert.equal(f.$('blocks').value,'4');
 assert.equal(f.$('paymentConsent').checked,false);
 assert.match(f.$('price').textContent,/R116\.00 for 28 days/);
 f.$('blocks').value='52';f.app.price();
 assert.match(f.$('price').textContent,/R1508\.00 for 364 days/);
 f.$('paymentConsent').checked=true;await f.app.startPayment();
 assert.equal(f.calls.filter(x=>x.body?.action==='payment_start').length,0);
});
test('ongoing campaign remains an explicitly unbillable preference with optional duration',async()=>{
 const f=await setup({service:'advertise'});
 f.$('mode').value='continuous';f.$('capped').checked=false;f.app.price();f.app.renderPayment();
 assert.equal(f.$('blocksRow').hidden,true);assert.equal(f.$('ongoingNotice').hidden,false);
 assert.match(f.$('price').textContent,/R29\.00 every 7 days until cancelled/);
 assert.equal(f.$('paymentStart').hidden,false);assert.equal(f.$('paymentStart').disabled,true);
 f.$('capped').checked=true;f.$('blocks').value='4';f.app.price();f.app.renderPayment();
 assert.match(f.$('price').textContent,/maximum R116\.00 over 28 days/);
 f.$('paymentConsent').checked=true;await f.app.startPayment();
 assert.equal(f.calls.filter(x=>x.body?.action==='payment_start').length,0);
});
test('location pending overrides stale advertising eligibility in the browser',async()=>{
 const f=await setup({service:'advertise',mapPending:true,eligible:true});
 assert.equal(f.$('paymentStart').hidden,false);assert.equal(f.$('paymentStart').disabled,true);
 assert.equal(f.$('paymentLocationHelp').hidden,false);
 assert.match(f.$('paymentSummary').textContent,/Confirm your business address/);
 f.$('paymentConsent').checked=true;await f.app.startPayment();
 assert.equal(f.calls.filter(x=>x.body?.action==='payment_start').length,0);
});

test('new seller with no saved request can go directly to R99 checkout after consent',async()=>{
 const f=await setup({missingSell:true});assert.equal(f.$('paymentStart').hidden,false);assert.equal(f.$('paymentStart').disabled,true);
 assert.equal(f.$('paymentStart').textContent,'Pay R99 with Paystack');
 await f.app.startPayment();assert.equal(f.calls.filter(x=>x.body?.draft||x.body?.action==='payment_start').length,0);
 f.$('paymentConsent').checked=true;await f.app.startPayment();
 const saved=f.calls.findIndex(x=>x.url.endsWith('/owner-operations')&&x.body?.draft);
 const started=f.calls.findIndex(x=>x.body?.action==='payment_start');
 assert.ok(saved>=0&&started>saved);assert.equal(f.calls[started].body.data.revision,1);assert.equal(f.calls[started].body.data.recurringConsent,true);
 assert.equal(f.redirects[0],'https://checkout.paystack.com/fixture');
});
test('no draft is created when ineligible; failed draft preparation never starts a charge',async()=>{
 for(const options of [{eligible:false,missingSell:true},{prepareFail:true,missingSell:true}]){
  const f=await setup(options);f.$('paymentConsent').checked=true;await f.app.startPayment();
  assert.equal(f.calls.filter(x=>x.body?.action==='payment_start').length,0);assert.equal(f.redirects.length,0);
  if(options.eligible===false)assert.equal(f.calls.filter(x=>x.body?.draft).length,0);
 }
});

test('seven-day advertising displays the correct fee and starts once-off checkout only on consent',async()=>{
 const f=await setup({service:'advertise',blocks:1});
 assert.equal(f.$('sampleAd').hidden,false);
 assert.equal(f.$('selling').hidden,true);
 assert.equal(f.$('paymentPanel').hidden,false);
 assert.equal(f.$('paymentStart').hidden,false);
 assert.equal(f.$('paymentStart').disabled,true);
 assert.equal(f.$('paymentStart').textContent,'Pay R29.00 with Paystack');
 assert.match(f.$('paymentConsentText').textContent,/R29\.00.*7 days/);
 await f.app.startPayment();assert.equal(f.redirects.length,0);
 f.$('paymentConsent').checked=true;f.app.renderPayment();assert.equal(f.$('paymentStart').disabled,false);
 await f.app.startPayment();
 const calls=f.calls.filter(x=>x.body?.action==='payment_start');
 assert.equal(calls.length,1);assert.equal(calls[0].body.data.service,'advertise');
 assert.equal(calls[0].body.data.recurringConsent,undefined);
 assert.equal(f.redirects[0],'https://checkout.paystack.com/fixture');
});
test('advertising health unavailable or account ineligible is visible, blocked and never shows selling price',async()=>{
 for(const options of [{ready:false},{eligible:false}]){
  const f=await setup({service:'advertise',blocks:1,...options});
  assert.equal(f.$('paymentPanel').hidden,false);
  assert.equal(f.$('paymentStart').hidden,false);
  assert.equal(f.$('paymentStart').disabled,true);
  assert.doesNotMatch(f.$('paymentStart').textContent,/R99/);
  assert.equal(f.$('refreshCampaign').hidden,false);
  assert.match(f.$('paymentSummary').textContent,/could not be confirmed|not yet cleared/);
  f.$('paymentConsent').checked=true;await f.app.startPayment();
  assert.equal(f.calls.filter(x=>x.body?.action==='payment_start').length,0);
 }
});
test('advertising sample is illustrative, separated from the payment fee and invisible in selling',async()=>{
 const f=await setup();assert.equal(f.$('sampleAd').hidden,true);
 const page=fs.readFileSync(path.resolve(__dirname,'../../../web/app-first/public/business-growth-v3-advertising-payment.html'),'utf8');
 const sample=page.split('id="sampleAd"')[1].split('</details></section>')[0];
 assert.match(sample,/R15 per loaf/);assert.match(sample,/R29\.00 for 7 days/);
 assert.doesNotMatch(sample,/R99/);assert.match(sample,/SPONSORED · SAMPLE/);
 assert.match(sample,/No sample ad is saved, charged or published/);
 assert.doesNotMatch(source,/price\.textContent='R99'/);assert.match(source,/price\.textContent='R15'/);
});
