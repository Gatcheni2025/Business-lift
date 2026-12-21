'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createNativeStorefrontIngress}=require('./native-storefront-ingress.cjs');
const token='vps1.'+'a'.repeat(43),pic=Buffer.alloc(130);
pic.set([255,216,255]);pic.set([255,217],128);
const body={op:'logo',revision:'empty:',imageBase64:pic.toString('base64'),consent:true};
const result={status:200,result:{editable:true,logoRevision:'empty:',coverRevision:'empty',aboutRevision:'empty'}};
function fixture(response=result){
 const calls=[],scans=[];
 const handler=createNativeStorefrontIngress({db:{query:async (q,p)=>{calls.push(p);return {rows:[{response}]};}},scan:async (b,m)=>{scans.push([b,m]);return pic;},other:async()=>({status:418})});
 const send=(data,headers={})=>{const b=Buffer.from(JSON.stringify(data));return handler({url:'/api/commerce/v1',method:'POST',headers:{'x-teyza-native-profile':'1',authorization:'Bearer '+token,'content-type':'application/json','content-length':String(b.length),...headers},readBytes:async()=>b});};
 return {calls,scans,send};
}
test('legacy requests unchanged',async()=>{const f=fixture();assert.equal((await f.send(body,{'x-teyza-native-profile':undefined})).status,418);assert.equal(f.calls.length,0);});
test('wrong bearer or origin denied before database',async()=>{const f=fixture();assert.equal((await f.send(body,{authorization:'Bearer invalid'})).status,401);assert.equal((await f.send(body,{origin:'https://other.invalid'})).status,403);assert.equal(f.calls.length,0);});
test('unapproved owner does not reach scanner',async()=>{const f=fixture({status:403});assert.equal((await f.send(body)).status,403);assert.equal(f.scans.length,0);});
test('stale revision, invalid photo or consent denied',async()=>{const f=fixture();assert.equal((await f.send({...body,revision:'stale'})).status,409);assert.equal((await f.send({...body,consent:false})).status,400);assert.equal((await f.send({...body,imageBase64:'YQ=='})).status,400);assert.equal(f.scans.length,0);});
test('owner uploads public logo and cover with scanned image and hashed session',async()=>{const f=fixture();assert.equal((await f.send(body)).status,200);assert.equal((await f.send({...body,op:'cover',revision:'empty'})).status,200);assert.equal(f.scans.length,2);assert.equal(f.calls.length,4);assert.match(f.calls[0][0],/^[a-f0-9]{64}$/);assert.equal(f.calls[1][1],'logo');assert.deepEqual(f.calls[1][4],pic);assert.equal(f.calls[3][1],'cover');});
test('read and description, no client-selected registration',async()=>{const f=fixture();assert.equal((await f.send({op:'read'})).status,200);assert.equal((await f.send({op:'about',revision:'empty',aboutBusiness:'Local fixture business'})).status,200);assert.equal((await f.send({...body,registrationId:'other'})).status,400);assert.equal(f.calls.length,2);});
