'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {generateKeyPairSync,sign,createHash}=require('node:crypto');
const {createSocialBillingVerifier,GOOGLE,APPLE}=require('./native-billing-social.cjs');
const {createNativeCommerceRoute}=require('./native-commerce-route.cjs');
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'fixture',use:'sig',alg:'RS256'};
const now=1760000000,nonce='n'.repeat(43);
const sha=s=>createHash('sha256').update(s).digest('hex');
const encode=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt=claims=>{const data=encode({alg:'RS256',kid:'fixture'})+'.'+encode(claims);return data+'.'+sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');};
const google={iss:'https://accounts.google.com',aud:GOOGLE,sub:'fixture',email:'fixture@gmail.com',email_verified:true,iat:now,exp:now+3600};
const apple={iss:'https://appleid.apple.com',aud:APPLE,sub:'fixture',email:'fixture@icloud.com',email_verified:'true',iat:now,exp:now+3600,nonce:sha(nonce)};
function fixture(){return createSocialBillingVerifier({clock:()=>now*1000,fetchImpl:async()=>new Response(JSON.stringify({keys:[jwk]}),{headers:{'cache-control':'max-age=300'}})});}
test('direct Google and Apple tokens yield verified billing contacts; no Firebase exchange',async()=>{
 const verify=fixture();
 for(const [provider,claims] of [['google',google],['apple',apple]]){
  const token=jwt(claims),r=await verify({provider,nonce,issuedAt:now,idToken:token});
  assert.equal(r.email,claims.email);assert.equal(r.proofHash,sha('billing-social:'+token));
 }
});
test('reject wrong audience, stale token, unverified external email, wrong Apple nonce and relay',async()=>{
 const verify=fixture();
 for(const [provider,claims] of [
  ['google',{...google,aud:'other'}],['google',{...google,iat:now-301}],['google',{...google,email:'fixture@example.invalid'}],
  ['google',{...google,email_verified:false}],['apple',{...apple,nonce:'wrong'}],['apple',{...apple,email:'fixture@private.icloud.com'}],
  ['apple',{...apple,is_private_email:'true'}],
 ])await assert.rejects(verify({provider,nonce,issuedAt:now,idToken:jwt(claims)}),{status:403});
});
test('native route requires session-bound context before provider call, never accepts client email or initiates payment',async()=>{
 const bearer='vps1.'+'a'.repeat(43),calls=[];let blocked=false,verified=0;
 const handle=createNativeCommerceRoute({db:{query:async(q,args)=>{
  calls.push([q,args]);assert.equal(args[0],sha(bearer));
  return {rows:[{response:blocked?{status:401}:{status:200,result:{schema:1,issuedAt:now,billingEmailVerified:true}}}]};
 }},selling:Object.fromEntries(['startNative','statusNative','verifyNative','manageNative'].map(k=>[k,()=>{throw Error('unexpected payment');}])),
 sendBillingProof:()=>{throw Error('unexpected mail');},ready:()=>true,
 verifySocial:async input=>{verified++;assert.equal(input.issuedAt,now);return {email:'fixture@gmail.com',proofHash:sha('fixture')};}});
 const begin=await handle({action:'native_billing_social_begin',bearer,body:{provider:'google'}});
 assert.equal(begin.status,200);assert.equal(calls[0][1][2],sha(begin.result.nonce));
 const body={provider:'google',nonce:begin.result.nonce,idToken:'signed-fixture'};
 assert.equal((await handle({action:'native_billing_social_finish',bearer,body:{...body,email:'other@example.invalid'}})).status,400);
 blocked=true;assert.equal((await handle({action:'native_billing_social_finish',bearer,body})).status,401);assert.equal(verified,0);
 blocked=false;assert.equal((await handle({action:'native_billing_social_finish',bearer,body})).result.billingEmailVerified,true);
 assert.equal(verified,1);assert.deepEqual(calls.at(-1)[1].slice(3),['fixture@gmail.com',sha('fixture')]);
});
