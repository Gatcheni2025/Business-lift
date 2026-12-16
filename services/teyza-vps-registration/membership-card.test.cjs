'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),crypto=require('node:crypto'),fs=require('node:fs');
const {processor,server}=require('./membership-card.cjs');
const key=crypto.randomBytes(32),secret='sk_live_'+crypto.randomBytes(18).toString('hex');
const ticket='c'.repeat(64),code='ARC_demonstration',ts=new Date().toISOString();
const redirect='https://api.paystack.co/payments/card/authentication?accessCode='+code;
const input={ticket,tier:'listing',confirm:true,first:'Fixture',last:'Tester',
 card:{cardholder_name:'Test Fixture',number:'0000000000000000',cvv:'000',expiry_month:'12',expiry_year:'2099'}};
test('isolated card intake passes only ADD_CARD, stores only hashes and accepts the signed R0 result once',async()=>{
 const calls=[],queries=[],binding={tier:'listing',email:'test@example.invalid',intake:crypto.randomUUID(),purpose:'ADD_CARD',
  consentedAt:ts,firstCents:5900,renewalCents:5900,firstChargeOnApproval:true,recurringConsent:true};
 const db={query:async (sql,args)=>{
  queries.push(args);
  if(sql.includes('member_bind_zero')){binding.complete=true;return {rows:[{ok:true}]};}
  return {rows:[{value:sql.includes('card_start')?{setup:1,email:binding.email}:sql.includes('card_access')?true:binding}]};
 }};
 const api=async(path,b)=>{calls.push({path,b});return {action:'redirect',authorizationAccessCode:code,value:redirect}};
 const p=processor({db,key,secret,api});
 assert.equal(await p.begin({...input,confirm:false}),null);
 assert.equal(await p.begin({...input,email:'wrong@example.invalid',amount:5900}),redirect);
 assert.equal(calls.length,1);
 const {path,b}=calls[0];
 assert.equal(path,'/customer/authorization/initialize');assert.equal(b.purpose,'ADD_CARD');
 assert.equal(b.currency,'ZAR');assert.equal(b.recurring_consent,true);assert.equal(b.customer.email,binding.email);
 assert.ok(!('amount' in b)&&!('transaction' in b));
 const signed=async (amount,bad=false)=>{
  const raw=Buffer.from(JSON.stringify({event:'zero_charge_authorization.success',data:{domain:'live',accessCode:code,amount,
   currency:'ZAR',channel:'zero_charge_authorization',status:'success',paid_at:ts,customer:{email:binding.email},
   authorization:{authorization_code:'AUTH_fixture',active:true,reusable:true,channel:'card'}}}));
  return p.event(raw,crypto.createHmac('sha512',bad?'wrong':secret).update(raw).digest('hex'));
 };
 assert.equal(await signed(0,true),false);assert.equal(await signed(1000),false);
 assert.equal(await signed(0),true);assert.equal(await signed(0),true);
 assert.equal(queries.filter(a=>a.length===7).length,1);
 for(const s of [ticket,code,input.card.number,'AUTH_fixture'])assert.ok(!JSON.stringify(queries).includes(s));
 assert.equal(await processor({db,key,secret,api:async()=>({action:'redirect',authorizationAccessCode:code,value:'https://example.invalid/'})}).begin(input),null);
});
test('card page is private and rejects cross-origin forms',async t=>{
 const page=fs.readFileSync(__dirname+'/membership-card.html','utf8');
 new Function(page.split('<script nonce="NONCE_VALUE">')[1].split('</script>')[0]);
 const app=server({db:{},key,secret,page});await new Promise(ok=>app.listen(0,'127.0.0.1',ok));
 t.after(()=>app.close());
 const url='http://127.0.0.1:'+app.address().port+'/membership/card';
 const r=await fetch(url);
 assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
 assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 const html=await r.text();assert.match(html,/Verify at R0/);assert.ok(!html.includes('NONCE_VALUE'));
 assert.equal((await fetch(url+'/start',{method:'POST',headers:{'Content-Type':'application/json',origin:'https://example.invalid'},body:JSON.stringify(input)})).status,400);
});
