'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {PROJECT,ISSUER,CERT_URL,createVerifier,resolveLinkedOwner}=require('./owner-auth-compat.cjs');
const {publicKey,privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
const now=Date.now(),seconds=Math.floor(now/1000),apiKey='AIza'+'a'.repeat(35);
const jsonPart=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function fixture(providerId='google.com'){
 const claims={aud:PROJECT,iss:ISSUER,sub:'uid-1',user_id:'uid-1',email:'owner@example.invalid',email_verified:true,
  auth_time:seconds-60,iat:seconds-10,exp:seconds+3500,
  firebase:{sign_in_provider:providerId,identities:{[providerId]:['provider-subject']}}};
 const user={localId:'uid-1',email:claims.email,emailVerified:true,disabled:false,validSince:String(seconds-100),
  providerUserInfo:[{providerId,federatedId:'provider-subject'}]};
 let calls=[];
 const fetchImpl=async(url,init)=>{
  calls.push({url,method:init.method});
  if(url===CERT_URL)return new Response(JSON.stringify({key1:publicKey.export({type:'spki',format:'pem'})}),{headers:{'Cache-Control':'public,max-age=300'}});
  assert.equal(new URL(url).hostname,'identitytoolkit.googleapis.com');
  assert.equal(new URL(url).pathname,'/v1/accounts:lookup');
  assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.equal(typeof JSON.parse(init.body).idToken,'string');
  return new Response(JSON.stringify({users:[user]}));
 };
 const verify=createVerifier({apiKey,fetchImpl,clock:()=>now});
 function token(patch={},head={},signing=privateKey){
  const message=jsonPart({alg:'RS256',kid:'key1',...head})+'.'+jsonPart({...claims,...patch});
  return message+'.'+crypto.sign('RSA-SHA256',Buffer.from(message),signing).toString('base64url');
 }
 return {verify,token,claims,user,calls};
}
test('Google Apple Facebook keep stable verified provider identities, use certificate cache and live lookup',async()=>{
 for(const [id,p] of [['google.com','google'],['apple.com','apple'],['facebook.com','facebook']]){
  const f=fixture(id);const first=await f.verify(f.token()),second=await f.verify(f.token());
  assert.equal(first.provider,p);assert.equal(first.providerSubject,'provider-subject');assert.deepEqual(first,second);
  assert.equal(f.calls.filter(c=>c.url===CERT_URL).length,1);assert.equal(f.calls.length,3);
  assert.equal(Object.hasOwn(first,'idToken'),false);
 }
});
test('Wrong issuer, audience, expiry, provider, unsigned or wrong signature are rejected before account lookup',async()=>{
 const f=fixture();
 for(const patch of [{aud:'other'},{iss:'https://other.invalid'},{exp:seconds-1},{auth_time:seconds+120},
  {email_verified:false},{firebase:{sign_in_provider:'anonymous',identities:{}}},{firebase:{tenant:'other'}},
  {firebase:{sign_in_provider:'google.com',identities:{'google.com':['one','two']}}}]){
  await assert.rejects(()=>f.verify(f.token(patch)),e=>e.status===401);
 }
 await assert.rejects(()=>f.verify(f.token({},{alg:'none'})),e=>e.status===401);
 const other=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
 await assert.rejects(()=>f.verify(f.token({},{},other.privateKey)),e=>e.status===401);
 assert(f.calls.every(c=>c.url===CERT_URL));
});
test('Revoked, disabled, changed provider and email fail closed',async()=>{
 for(const patch of [{disabled:true},{validSince:String(seconds+1)},{emailVerified:false},
  {email:'different@example.invalid'},{localId:'different'},{providerUserInfo:[]}]){
  const f=fixture();Object.assign(f.user,patch);await assert.rejects(()=>f.verify(f.token()),e=>e.status===401);
 }
});
test('Only an explicit provider identity mapping can produce an owner actor',async()=>{
 const f=fixture(),v=await f.verify(f.token());
 const db={query:async(q,args)=>{
  assert(q.includes('teyza.identity_links'));assert.deepEqual(args,['firebase:'+PROJECT+':google.com','provider-subject','owner@example.invalid']);
  return {rows:[{id:'00000000-0000-4000-8000-000000000003',email:v.email}]};
 }};
 const actor=await resolveLinkedOwner(db,v);
 assert.equal(actor.kind,'owner');assert.equal(actor.sessionVerified,true);assert.equal(actor.provider,'google');
 assert.equal(Object.hasOwn(actor,'role'),false);
 await assert.rejects(()=>resolveLinkedOwner({query:async()=>({rows:[]})},v),e=>e.status===409);
});
