'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const {createNativeShopRoute}=require('./native-shop-route.cjs');
const bearer='vps1.'+'A'.repeat(43),hash=createHash('sha256').update(bearer).digest('hex'),id='00000000-0000-4000-8000-000000000001';
test('native shop rejects disabled, invalid bearer and caller-supplied identity before database',async()=>{
 let hits=0;const db={query:async()=>{hits++;throw Error('unexpected');}};
 assert.equal((await createNativeShopRoute({db})({bearer,action:'merchant_products',data:{}})).status,503);
 const route=createNativeShopRoute({db,enabled:true});
 assert.equal((await route({bearer:'invalid',action:'merchant_products',data:{}})).status,401);
 assert.equal((await route({bearer,action:'merchant_products',data:{registrationId:id}})).status,400);
 assert.equal((await route({bearer,action:'order_list',data:{asOwner:false}})).status,400);
 assert.equal((await route({bearer,action:'growth_start',data:{}})).status,404);
 assert.equal(hits,0);
});
test('catalogue uses only password session digest and server-derived product id',async()=>{
 const calls=[];const db={query:async(sql,args)=>{calls.push([sql,args]);return {rows:[{response:{status:200,result:{products:[],sellingActive:true,registrationId:id}}}]};}};
 const route=createNativeShopRoute({db,enabled:true});
 assert.equal((await route({bearer,action:'merchant_products',data:{}})).body.schema,1);
 assert.deepEqual(calls[0][1],[hash,null,null,null]);
 const product={name:'Bread',category:'Food',priceCents:1000,stock:10,published:true};
 assert.equal((await route({bearer,action:'merchant_product_save',data:{id:null,revision:0,product}})).status,200);
 assert.equal(calls[1][1][0],hash);assert.notEqual(calls[1][1][1],null);
 assert.equal((await route({bearer,action:'merchant_product_save',data:{id:null,revision:0,product:{...product,priceCents:0}}})).status,400);
 assert.equal(calls.length,2);
});
test('orders are owner-only and database denial is propagated',async()=>{
 const calls=[];const route=createNativeShopRoute({enabled:true,db:{query:async(sql,args)=>{calls.push([sql,args]);return {rows:[{response:{status:403}}]};}}});
 assert.equal((await route({bearer,action:'order_list',data:{asOwner:true}})).status,403);
 assert.equal((await route({bearer,action:'order_update',data:{orderId:id,status:'confirmed'}})).status,403);
 assert.deepEqual(calls[0][1],[hash]);assert.deepEqual(calls[1][1],[hash,id,'confirmed']);
});
