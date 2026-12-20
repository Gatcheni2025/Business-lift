'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createNativeShopIngress}=require('./native-shop-ingress.cjs');
const {createHash}=require('node:crypto');
const bearer='vps1.'+'A'.repeat(43);
function request(body={action:'merchant_products',data:{}},headers={}){
 const raw=Buffer.from(JSON.stringify(body));
 return {method:'POST',url:'/api/commerce/v1',headers:{authorization:'Bearer '+bearer,'content-type':'application/json','content-length':String(raw.length),...headers},readBytes:async()=>raw};
}
test('delegates all legacy requests unchanged, native request uses only digest',async()=>{
 const legacy=[],queries=[];
 const h=createNativeShopIngress({merchant:async r=>{legacy.push(r);return {status:200,body:{legacy:true}};},db:{query:async(sql,args)=>{queries.push([sql,args]);return {rows:[{response:{status:401}}]};}}});
 for(const r of [{method:'GET',url:'/api/commerce/v1/health'},request({}, {authorization:'Bearer legacytoken'}),{...request(),url:'/api/commerce/v1/other'}])assert.deepEqual(await h(r),{status:200,body:{legacy:true}});
 assert.equal(legacy.length,3);assert.equal(queries.length,0);
 assert.deepEqual(await h(request()),{status:401,body:{ok:false,schema:1,error:'Shop request unavailable.'}});
 assert.equal(queries[0][1][0],createHash('sha256').update(bearer).digest('hex'));
 assert.equal((await h(request({action:'growth_start',data:{}}))).status,404);
 assert.equal(queries.length,1);
});
test('rejects malformed native requests, origin, body and rate abuse without legacy fallback',async()=>{
 let calls=0;const h=createNativeShopIngress({clock:()=>0,merchant:()=>{throw Error('unexpected legacy');},db:{query:async()=>{calls++;return {rows:[{response:{status:401}}]};}}});
 for(const [r,status] of [[request({}, {authorization:'Bearer vps1.bad'}),401],[request({}, {origin:'https://evil.invalid'}),403],[request({}, {'transfer-encoding':'chunked'}),400],[request({}, {'content-length':'16001'}),400],[request({action:'merchant_products',data:{registrationId:'x'}}),400]])assert.equal((await h(r)).status,status);
 assert.equal(calls,0);
 for(let i=0;i<239;i++)assert.equal((await h(request())).status,401);
 assert.equal((await h(request())).status,429);
});
