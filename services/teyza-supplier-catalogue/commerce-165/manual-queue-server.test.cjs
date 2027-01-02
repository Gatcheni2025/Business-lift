'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{makeQueueHandler}=require('./manual-queue-server.cjs');
const secret='a'.repeat(64),orderId='12345678-1234-4123-8123-aabbccddeeff';
const good={'x-teyza-queue-key':secret,'x-teyza-queue-operator':'operator'};
function respond(){let status,body,headers;return {writeHead:(s,h)=>{status=s;headers=h;},end:x=>body=x,get result(){return {status,body,headers};}};}
function req(method,url,headers,body=''){return {method,url,headers,async *[Symbol.asyncIterator](){yield Buffer.from(body);}};}
test('no order data without protected internal key; escapes queue HTML and rejects CSRF',async()=>{
 let updates=0;const db={query:async sql=>{if(sql.includes('delivery_desk'))return {rows:[{requests:[]}]};if(sql.includes('manual_queue'))return {rows:[{rows:[{orderId,state:'awaiting_supplier',items:[{title:'<script>malicious</script>',sku:'GG1',quantity:3},{title:'Keyboard',sku:'GG2',quantity:1}],amountCents:12300,deliveryAddress:{}}]}]};updates++;return {rows:[{ok:true}]};}},h=makeQueueHandler({db,secret});
 let r=respond();await h(req('GET','/admin/supplier-orders',{}),r);assert.equal(r.result.status,403);
 r=respond();await h(req('GET','/admin/supplier-orders',good),r);assert.equal(r.result.status,200);assert.ok(r.result.body.includes('&lt;script&gt;'));assert.ok(!r.result.body.includes('<script>'));assert.ok(r.result.body.includes('GG1 × 3'));assert.ok(r.result.body.includes('GG2 × 1'));
 r=respond();await h(req('POST','/admin/supplier-orders',{...good,origin:'https://evil.invalid','content-type':'application/x-www-form-urlencoded'},'id=x'),r);assert.equal(r.result.status,403);assert.equal(updates,0);
});
