const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createMerchantGateway,ROUTE}=require('./merchant-gateway.cjs');
const thread='00000000-0000-4000-8000-000000000002';
test('listing chat binds identity from the verified session and accepts the app payload',async()=>{
 const calls=[];
 const db={async query(sql,args){calls.push({sql,args});return {rows:[{response:{status:200,result:{messages:[]}}}]};}};
 const verify=async()=>({firebaseUid:'shopper',providerId:'google.com',providerSubject:'subject',email:'shopper@example.org',emailVerified:true});
 const route=createMerchantGateway({db,verify,enabled:true});
 async function call(action,data){
  const raw=Buffer.from(JSON.stringify({action,data}));
  return route({url:ROUTE,method:'POST',headers:{'content-type':'application/json','content-length':String(raw.length),authorization:'Bearer '+'a'.repeat(24)},readBytes:async()=>raw});
 }
 const message={threadId:thread,message:'Is collection available?',messageId:'m123'};
 assert.equal((await call('chat_send',message)).status,200);
 assert.deepEqual(calls[0].args,['shopper','google.com','subject','shopper@example.org','chat_send',JSON.stringify(message)]);
 assert.equal((await call('chat_send',{...message,asOwner:true})).status,400);
 assert.equal((await call('chat_open',{shopId:'directory-only'})).status,400);
 assert.equal(calls.length,1);
});
