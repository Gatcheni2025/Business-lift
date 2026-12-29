'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),crypto=require('node:crypto'),fs=require('node:fs');
const {createCardPilot}=require('./trial-card-181.cjs');
const key=crypto.randomBytes(32),secret='sk_live_'+crypto.randomBytes(18).toString('hex');
const ticket='c'.repeat(64),code='ARC_demonstration',ts=new Date().toISOString();
const redirect='https://api.paystack.co/payments/card/authentication?accessCode='+code;
const input={ticket,tier:'trial181',confirm:true,first:'Fixture',last:'Tester',
 card:{cardholder_name:'Test Fixture',number:'0000000000000000',cvv:'000',expiry_month:'12',expiry_year:'2099'}};

test('live-format R0 verification is separated from recurring membership settlement',async()=>{
 const setup=crypto.randomUUID(),email='pilot@example.invalid',queries=[];
 let finished=false;
 const db={query:async(sql,params)=>{
  queries.push([sql,params]);
  if(sql.includes('card_start'))return {rows:[{value:{email,setup}}]};
  if(sql.includes('card_access'))return {rows:[{value:true}]};
  if(sql.includes('card_binding'))return {rows:[{value:{setup,email,complete:finished,consentedAt:Date.parse(ts)}}]};
  assert.match(sql,/trial181.card_finish/);finished=true;return {rows:[{value:true}]};
 }};
 const api=async(path,p)=>{
  assert.equal(path,'/customer/authorization/initialize');assert.equal(p.purpose,'ADD_CARD');
  assert.equal(p.currency,'ZAR');assert.equal(p.customer.email,email);assert.equal(p.recurring_consent,true);
  assert.equal(p.amount,undefined);assert.equal(p.callback_url,'https://teyza.co.za/membership/trial-test/event');
  return {action:'redirect',authorizationAccessCode:code,value:redirect};
 };
 const pilot=createCardPilot({db,api,secret,key});
 assert.equal(await pilot.begin({...input,confirm:false}),null);
 assert.equal(await pilot.begin({...input,tier:'plus'}),null);
 assert.equal(await pilot.begin(input),redirect);
 async function submit(changes={},sign=secret){
  const raw=Buffer.from(JSON.stringify({event:'zero_charge_authorization.success',data:{domain:'live',customer:{email},accessCode:code,
   currency:'ZAR',status:'success',channel:'zero_charge_authorization',amount:0,paid_at:ts,
   authorization:{channel:'card',active:true,reusable:true,authorization_code:'AUTH_fixture'},...changes}}));
  return pilot.event(raw,crypto.createHmac('sha512',sign).update(raw).digest('hex'));
 }
 for(const change of [{amount:9900},{domain:'test'},{currency:'USD'},{customer:{email:'other@example.invalid'}},{authorization:{active:false}}])
  assert.equal(await submit(change),false);
 assert.equal(await submit({},'wrong'),false);assert.equal(finished,false);
 assert.equal(await submit(),true);assert.equal(await submit(),true);
 assert.equal(queries.filter(([q])=>q.includes('card_finish')).length,1);
 assert.ok(!JSON.stringify(queries).includes(input.card.number)&&!JSON.stringify(queries).includes('AUTH_fixture'));
});
