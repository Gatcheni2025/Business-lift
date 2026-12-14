'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {createPublicEvidence,createServer,PREFIX}=require('./public-evidence-gateway-owner-documents.cjs');
const {sealNormalizedImage}=require('./real-evidence-crypto.cjs');
const a={firebaseUid:'owner-a',provider:'google',providerId:'google.com',providerSubject:'sub-a',email:'a@example.invalid',emailVerified:true};
const b={...a,firebaseUid:'owner-b',providerSubject:'sub-b',email:'b@example.invalid'};
const token='a'.repeat(30),tokenB='b'.repeat(30),registrationId=crypto.randomUUID(),key=crypto.randomBytes(32);
const jpeg=Buffer.from([255,216,255,224,1,255,217]);
const context={intakeId:crypto.randomUUID(),assetId:crypto.randomUUID(),contextHash:'a'.repeat(64),kind:'selfie',keyVersion:1};
const envelope=sealNormalizedImage(jpeg,context,key);
const encrypted={registrationId,slot:'selfie',...context,iv:envelope.iv.toString('hex'),tag:envelope.tag.toString('hex'),ciphertext:envelope.ciphertext.toString('base64'),bytes:envelope.bytes};
function fixture({tamper=false}={}){
 const queries=[];
 const db={query:async(q,args)=>{
  queries.push({q,args});
  assert(q.includes('public_owner_profile_documents'));
  if(args[0]!==a.firebaseUid)return {rows:[{response:{status:403}}]};
  if(args[4]==='list')return {rows:[{response:{status:200,result:{schema:1,registrationId,documents:[{slot:'selfie',kind:'selfie',available:true}]}}}]};
  if(args[4]!=='selfie')return {rows:[{response:{status:404}}]};
  return {rows:[{response:{status:200,result:tamper?{...encrypted,tag:'0'.repeat(32)}:encrypted}}]};
 }};
 const unexpected=async()=>{throw Error('Unexpected payment or upload');};
 const handler=createPublicEvidence({db,verify:async t=>t===token?a:t===tokenB?b:null,processImage:unexpected,encryptionKey:key,enabled:true,retentionReady:true,adminReviewReady:true,membershipReady:true,finalReady:true,paymentsReady:true,paymentService:{start:unexpected,lookup:unexpected}});
 const request=(slot,t=token,extra={})=>handler({url:PREFIX+'/final-status',method:'GET',headers:{...(t?{authorization:'Bearer '+t}:{}),'x-teyza-owner-document':slot,...extra},readBytes:unexpected});
 return {handler,request,queries};
}
test('Private document reads require the verified identity, reject cross-owner access and unrecognized selectors',async()=>{
 const f=fixture();
 assert.equal((await f.request('list',null)).status,401);
 assert.equal((await f.request('list',token, {origin:'https://other.example'})).status,403);
 assert.equal((await f.request('other-owner-id')).status,400);
 assert.equal(f.queries.length,0);
 assert.equal((await f.request('selfie',tokenB)).status,403);
 const list=await f.request('list');
 assert.equal(list.status,200);assert.equal(list.body.registrationId,registrationId);
 assert.deepEqual(f.queries.at(-1).args,[a.firebaseUid,a.providerId,a.providerSubject,a.email,'list']);
 assert.equal((await f.request('legal')).status,404);
 const result=await f.request('selfie');
 assert.equal(result.status,200);assert.deepEqual(Buffer.from(result.body.imageBase64,'base64'),jpeg);
 assert.deepEqual(Object.keys(result.body).sort(),['schema','registrationId','slot','kind','mime','imageBase64'].sort());
 const bad=await fixture({tamper:true}).request('selfie');
 assert.equal(bad.status,503);assert.equal(Object.hasOwn(bad.body,'imageBase64'),false);
});
test('Private document HTTP responses prohibit caching',async()=>{
 const f=fixture(),server=createServer(f.handler);
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 try{
  const r=await fetch('http://127.0.0.1:'+server.address().port+PREFIX+'/final-status',{headers:{authorization:'Bearer '+token,'x-teyza-owner-document':'selfie'}});
  assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
  assert.equal((await r.json()).mime,'image/jpeg');
 }finally{await new Promise(resolve=>server.close(resolve));}
});
