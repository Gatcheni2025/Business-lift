import test from 'node:test';
import assert from 'node:assert/strict';
import {capabilities,registrationGateReady,normalizeMobile,safeCheckout,selectedFile,serviceNames,businessPayload,planPayload,checkedSnapshot,createRegistrationApi} from './registration-form-model.mjs';
const ready={schema:1,enabled:true,capabilities:Object.fromEntries(capabilities.map(k=>[k,true]))};
test('No data collection on partial or unavailable registration readiness',async()=>{
 assert.equal(registrationGateReady(ready),true);
 for(const key of capabilities)assert.equal(registrationGateReady({...ready,capabilities:{...ready.capabilities,[key]:false}}),false);
 let requests=0;
 const api=createRegistrationApi({fetchImpl:async()=>{requests++;return new Response(JSON.stringify({schema:1,enabled:false}));},getSession:()=>({uid:'fixture',getIdToken:async()=>{throw Error('must not request token');}})});
 await assert.rejects(()=>api.request('draft',{body:{}}));
 assert.equal(await api.gate(),false);
 await assert.rejects(()=>api.request('draft',{body:{}}));assert.equal(requests,1);
});
test('Authenticated registration calls stay same-origin and reject identity change',async()=>{
 let uid='fixture';const calls=[];
 const api=createRegistrationApi({getSession:()=>({uid,getIdToken:async()=>'fixture-token'}),
  fetchImpl:async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify(url.endsWith('/readiness')?ready:{schema:1}));}});
 assert.equal(await api.gate(),true);
 await api.request('draft',{body:{}});
 assert.equal(calls[1].url,'/api/registration/v1/draft');assert.equal(calls[1].options.headers.Authorization,'Bearer fixture-token');assert.equal(calls[1].options.redirect,'error');
 await assert.rejects(()=>api.request('https://other.example/submit',{body:{}}));
 const changing=createRegistrationApi({getSession:()=>({uid,getIdToken:async()=>{uid='different';return 'fixture-token';}}),
  fetchImpl:async()=>new Response(JSON.stringify(ready))});
 assert.equal(await changing.gate(),true);await assert.rejects(()=>changing.request('draft',{body:{}}),/account changed/);
});
test('Phone, private evidence, service list and membership input constraints',()=>{
 assert.equal(normalizeMobile('071 234 5678'),'+27712345678');assert.throws(()=>normalizeMobile('+15551234567'));
 assert.throws(()=>selectedFile({type:'text/plain',size:12}));assert.throws(()=>selectedFile({type:'image/png',size:11000000}));
 assert.deepEqual(serviceNames('Groceries, Airtime'),['Groceries','Airtime']);assert.throws(()=>serviceNames('Groceries, groceries'));
 assert.deepEqual(planPayload({mode:'voucher',listingAccepted:true,sellingInterest:true}),{mode:'voucher',listingAccepted:true,sellingInterest:true,advertisingInterest:false});
 assert.throws(()=>planPayload({mode:'card',listingAccepted:false}));
 const base={name:'Example market',category:'spaza',businessType:'spaza_shop',province:'KwaZulu-Natal',legalType:'individual',termsAccepted:true,locationPublicationConsent:true};
 assert.equal(businessPayload(base).name,'Example market');assert.throws(()=>businessPayload({...base,category:'retail'}));assert.throws(()=>businessPayload({...base,legalType:'company'}));
 assert.throws(()=>checkedSnapshot({registrationId:'x',revision:0}));
});
test('Card verification uses only the real hosted Paystack checkout',()=>{
 assert.equal(safeCheckout('https://checkout.paystack.com/example'),'https://checkout.paystack.com/example');
 for(const url of ['http://checkout.paystack.com/example','https://checkout.paystack.com.evil.example/example','https://evil.example','https://user@checkout.paystack.com/example','javascript:alert(1)'])assert.equal(safeCheckout(url),null);
});

test('Registration handoff carries only the provider and selects the correct official store',async()=>{
 const {registrationHandoffLinks:links}=await import('./registration-form-model.mjs');
 const android=links('google',{userAgent:'Mozilla Android'});
 assert.equal(android.app,'teyza://open/business-registration/login?provider=google');
 assert.equal(android.store,'https://teyza.co.za/a.html');
 assert.match(android.manualApp,/package=com\.asiyedriver\.asiye/);
 assert.equal(links('apple',{userAgent:'iPhone'}).store,'https://teyza.co.za/i.html');
 assert.equal(links('apple',{platform:'MacIntel',maxTouchPoints:5}).device,'ios');
 assert.equal(links('facebook',{userAgent:'Windows'}).store,null);
 assert.equal(links('google&approved=true',{userAgent:'Android'}),null);
});
test('Automatic handoff tries app, falls back only while visible, and stops when session changes',async()=>{
 const {registrationHandoffLinks,startRegistrationHandoff}=await import('./registration-form-model.mjs');
 function fixture(){
  const doc=new EventTarget(),win=new EventTarget(),calls=[],timers=new Map();
  doc.visibilityState='visible';let t=0,id=0,current=true;
  const options={doc,win,navigate:u=>calls.push(u),stillCurrent:()=>current,now:()=>t,
   schedule:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},clear:key=>timers.delete(key)};
  const tick=()=>{const next=timers.entries().next().value;if(!next)return;const [key,task]=next;timers.delete(key);t+=task.ms;task.fn();};
  return {doc,win,calls,options,tick,stopSession:()=>{current=false;}};
 }
 const links=registrationHandoffLinks('google',{userAgent:'Android'});
 let f=fixture();startRegistrationHandoff(links,f.options);f.tick();f.tick();assert.deepEqual(f.calls,[links.app,links.store]);
 f=fixture();startRegistrationHandoff(links,f.options);f.tick();f.doc.visibilityState='hidden';f.doc.dispatchEvent(new Event('visibilitychange'));f.doc.visibilityState='visible';f.tick();assert.deepEqual(f.calls,[links.app]);
 f=fixture();startRegistrationHandoff(links,f.options);f.stopSession();f.tick();assert.deepEqual(f.calls,[]);
 f=fixture();startRegistrationHandoff(registrationHandoffLinks('google',{userAgent:'Windows'}),f.options);f.tick();assert.deepEqual(f.calls,[]);
});
