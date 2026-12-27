import test from 'node:test';
import assert from 'node:assert/strict';
import {recommend,calculate} from './growth-engine.mjs';
import {payload,createServer,validateAnswers} from './growth-server.mjs';
const base={name:'Example shop',category:'Hardware',town:'Durban',offer:'Tools',goal:'Reach builders',ownerNotes:'',area:'Durban',businessModel:'products',teyzaStatus:'new',audience:'Both',profile:'complete',discovery:'good',enquiry:'good',conversion:'good',retention:'good',costStatus:'positive',capacity:'ready',supply:'reliable',fulfilment:'clear',goalType:'visibility',challenge:'review',channels:['Referrals'],barriers:[],financial:false};
const input={id:'0d0e7d9e-868a-4d17-aba9-f73c44e97866',answers:base,consent:{assessment:true,reviewed:true,version:'growth-consent-v1'},contact:{}};
const r=x=>recommend({...base,...x});
test('recommendations match observed needs',()=>{
 assert.equal(r({discovery:'low',challenge:'visibility'}).primary.key,'visibility');
 assert.match(r({discovery:'low'}).solution.title,/listing/);
 assert.match(r({enquiry:'low'}).solution.title,/enquiries/);
 assert.match(r({conversion:'low'}).solution.title,/catalogue/);
 assert.match(r({conversion:'low',businessModel:'services'}).solution.title,/service profile/);
 assert.match(r({retention:'low'}).solution.title,/contact/);
 assert.match(r({goalType:'expansion',challenge:'expansion'}).solution.title,/eligible selling/);
 assert.equal(r({capacity:'limited',challenge:'expansion'}).solution.status,'Prepare first');
 assert.equal(r({costStatus:'unknown',challenge:'expansion'}).solution.status,'Prepare first');
 assert.equal(r({capacity:'unknown',challenge:'expansion'}).blocked,true);
});
test('financial safeguards and unknown costs',()=>{
 const c={financial:true,price:'150',materials:'100',packing:'10',processing:'5',deliveryCost:'0',otherDirect:'0',expense:'120'};
 assert.equal(calculate(c).contribution,35);assert.equal(calculate(c).additional,4);
 assert.equal(calculate({...c,packing:''}).status,'incomplete');
 assert.equal(r({...c,price:'115'}).blocked,true);
 assert.equal(r({...c,price:'100'}).blocked,true);
});
test('explicit purpose consent and data minimisation',()=>{
 assert.throws(()=>payload('create',{...input,consent:{...input.consent,reviewed:false}}));
 assert.throws(()=>payload('create',{...input,consent:{...input.consent,assessment:false}}));
 const record=payload('create',{...input,contact:{email:'owner@example.com',whatsapp:'0821234567'},answers:{...base,password:'ignore',otp:'123456'}});
 assert.deepEqual(record.contact,{});assert.equal(record.answers.password,undefined);assert.equal(record.answers.otp,undefined);
 assert.equal(record.consent.email,false);assert.equal(record.due_date,null);
 assert.throws(()=>payload('create',{...input,consent:{...input.consent,followup:true}}));
 assert.throws(()=>payload('create',{...input,consent:{...input.consent,email:true},contact:{email:'invalid'}}));
 const opt=payload('create',{...input,contact:{whatsapp:'0821234567'},consent:{...input.consent,whatsapp:true,followup:true},due_date:new Date(Date.now()+7*86400000).toISOString().slice(0,10)});
 assert.equal(opt.contact.whatsapp,'+27821234567');assert.equal(opt.consent.email,false);assert.ok(opt.due_date);
 assert.equal(payload('create',{...input,answers:{...base,teyzaStatus:'active'},consent:{...input.consent,signup:true}}).consent.signup,false);
 assert.throws(()=>payload('share',{id:input.id,channel:'marketing'}));
 assert.throws(()=>payload('follow',{id:input.id,outcome:'In progress',due_date:'2000-01-01'}));
 assert.equal(payload('follow',{id:input.id,outcome:'Follow-up closed',due_date:'2000-01-01'}).due_date,null);
});
test('HTTP denies unauthenticated and cross-origin access; server builds recommendation',async()=>{
 let calls=0;
 const server=createServer({query:async(hash,action,data)=>{calls++;assert.match(hash,/^[a-f0-9]{64}$/);return action==='list'?{status:200,rows:[]}:{status:200,record:data}}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const url='http://127.0.0.1:'+server.address().port+'/api/registration/v1/agent-growth';
  const send=(body,extra={})=>fetch(url,{method:'POST',headers:{Origin:'https://teyza.co.za','Content-Type':'application/json',...extra},body:JSON.stringify(body)});
  let res=await send({action:'list'});assert.equal(res.status,401);assert.equal(calls,0);
  res=await send({action:'list'},{Origin:'https://evil.example',Authorization:'Bearer vps1.'+'a'.repeat(43)});assert.equal(res.status,403);assert.equal(calls,0);
  const auth={Authorization:'Bearer vps1.'+'a'.repeat(43)};
  res=await send({action:'preview',answers:{...base,discovery:'low'}},auth);assert.equal(res.status,200);assert.match((await res.json()).recommendation.solution.title,/listing/);
  res=await send({action:'create',...input,recommendation:{fake:'untrusted'}},auth);assert.equal(res.status,200);const b=await res.json();assert.ok(b.record.recommendation.solution.title);assert.equal(b.record.recommendation.fake,undefined);
 }finally{await new Promise(resolve=>server.close(resolve))}
});
