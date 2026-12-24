'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {createHash}=require('node:crypto');
const {makeCjQuoteBroker,makeCachedTokenReader,listenCjQuoteBroker,makeSocketLookup,makeHttpHandler,DEFAULT_SOCKET}=require('./cj-quote-broker.cjs');
const GET='/product/variant/queryByVid',POST='/logistic/freightCalculateTip',TOKEN='fixture-token-only-do-not-return';
const variant={vid:'v1',variantSku:'sku1',pid:'p1',variantSellPrice:4.2,variantWeight:150,variantVolume:400000,
 inventories:[{countryCode:'CN',verifiedWarehouse:1,stock:[{stockId:'{A1B2-C3D4}',inventory:10,private:'none'}]},
  {countryCode:'US',verifiedWarehouse:1,stock:[{stockId:'us-stock',inventory:100}]}],
 unexpectedPrivateField:'never returned'};
const freight={arrivalTime:'7-13',option:{enName:'Fixture tracked',unexpected:'never returned'},optionId:'carrier-a',
 totalPostageFee:17.38,srcArea:{shortCode:'CN'},destArea:{shortCode:'ZA'},allRuleTips:[],
 error:'',message:'',dump:false,taxesFee:0,clearanceOperationFee:0,tariff:0,unexpectedPrivateField:'never returned'};
const get=()=>({query:{vid:'v1',features:'enable_inventory'}});
function post(){return {body:{reqDTOS:[{srcAreaCode:'CN',destAreaCode:'ZA',zip:'4001',province:'KwaZulu-Natal',city:'Durban',
 recipientAddress1:'1 Fixture Road',recipientAddress2:'',shippingMode:2,storageIdList:['a1b2c3d4'],
 weight:150,wrapWeight:200,volume:500,totalGoodsAmount:4.2,productProp:['COMMON'],skuList:['sku1'],
 freightTrialSkuList:[{sku:'sku1',vid:'v1',skuQuantity:1,skuWeight:150,skuVolume:400,hscode:'420222',
 productPropList:['COMMON'],productTypeList:['0']}]}]}};}
const envelope=data=>new Response(JSON.stringify({code:200,result:true,data}),{status:200});
function fixture({getResult=variant,freightResult=[freight],fetcher,reader,withLock}={}){
 let now=Date.parse('2026-12-24T07:00:00Z'),locks=0,active=false;const seen=[];
 const f=async(url,opt)=>{
  assert.equal(active,true);assert.ok(opt.signal instanceof AbortSignal);assert.equal(opt.redirect,'error');
  assert.equal(opt.headers['CJ-Access-Token'],TOKEN);
  assert.equal(url.origin,'https://developers.cjdropshipping.com');
  seen.push({url:url.href,method:opt.method,body:opt.body,t:now});
  if(url.pathname.endsWith(GET)){
   assert.equal(opt.method,'GET');assert.equal(url.searchParams.get('features'),'enable_inventory');
   assert.equal(url.searchParams.get('vid'),'v1');assert.equal(opt.body,undefined);
   return envelope(getResult);
  }
  assert.equal(url.pathname,'/api2.0/v1'+POST);assert.equal(opt.method,'POST');
  assert.equal(url.search,'');assert.deepEqual(JSON.parse(opt.body),post().body);
  return envelope(freightResult);
 };
 const lookup=makeCjQuoteBroker({fetcher:fetcher||f,readToken:reader||(()=>TOKEN),
  withLock:withLock||(async fn=>{assert.equal(active,false);active=true;locks++;try{return await fn();}finally{active=false;}}),
  clock:()=>now,sleeper:async(ms)=>{assert.ok(ms>=1600);now+=ms;}});
 return {lookup,seen,advance:ms=>{now+=ms;},get locks(){return locks;}};
}
test('valid GET + POST with strict live variant evidence, no raw supplier data returned',async()=>{
 const f=fixture();
 const v=await f.lookup(GET,get());
 assert.equal(v.vid,'v1');assert.equal(v.variantSku,'sku1');assert.equal(v.inventories.length,1);
 assert.equal(v.inventories[0].stock[0].private,undefined);assert.equal(v.unexpectedPrivateField,undefined);
 const q=await f.lookup(POST,post());assert.equal(q[0].totalPostageFee,17.38);
 assert.equal(q[0].option.unexpected,undefined);assert.equal(q[0].unexpectedPrivateField,undefined);
 assert.equal(f.locks,2);assert.equal(f.seen.length,2);assert.ok(f.seen[1].t-f.seen[0].t>=1600);
 assert.equal(JSON.stringify([v,q]).includes(TOKEN),false);
 await assert.rejects(f.lookup(POST,post()),/unavailable/);assert.equal(f.seen.length,2);
});
test('unsupported routes, wrong features, duplicates, unknown fields, bad quantities and geography fail before fetch',async()=>{
 const f=fixture();
 for(const route of ['/shopping/order/createOrderV2','/authentication/getAccessToken','https://evil.example','/logistic/freightCalculate','/product/variant/queryByVid?evil=1']){
  await assert.rejects(f.lookup(route,get()),/unavailable/);
 }
 for(const query of [{vid:'v1',features:'other'},{vid:'a'.repeat(201),features:'enable_inventory'},{vid:'v1',features:'enable_inventory',extra:1}]){
  await assert.rejects(f.lookup(GET,{query}),/unavailable/);
 }
 const cases=[
  d=>d.storageIdList.push(d.storageIdList[0]),d=>d.skuList.push(d.skuList[0]),d=>d.freightTrialSkuList.push(d.freightTrialSkuList[0]),
  d=>d.productProp.push(d.productProp[0]),d=>d.freightTrialSkuList[0].productPropList.push('OTHER'),
  d=>d.freightTrialSkuList[0].skuQuantity=101,d=>d.zip='ZA4001',d=>d.destAreaCode='US',
  d=>d.recipientAddress1='x'.repeat(151),d=>d.city='Durban\ninjection',d=>d.phone='+27820000000',
  d=>d.totalGoodsAmount=0,d=>d.freightTrialSkuList[0].hscode='not-customs-code'
 ];
 for(const mutate of cases){const p=post();mutate(p.body.reqDTOS[0]);await assert.rejects(f.lookup(POST,p),/unavailable/);}
 assert.equal(f.seen.length,0);assert.equal(f.locks,0);
});
test('freight cannot bypass preceding live variant, direct CN warehouse inventory, stock and SKU price/dimensions',async()=>{
 const f=fixture();await assert.rejects(f.lookup(POST,post()),/unavailable/);
 await f.lookup(GET,get());
 const cases=[
  d=>d.storageIdList=['unknown-warehouse'],
  d=>{d.skuList=['different'];d.freightTrialSkuList[0].sku='different';},
  d=>{d.freightTrialSkuList[0].skuWeight=151;d.weight=151;},
  d=>d.freightTrialSkuList[0].skuVolume=401,d=>d.totalGoodsAmount=4.21,
  d=>{d.freightTrialSkuList[0].skuQuantity=11;d.weight=1650;d.wrapWeight=1800;d.totalGoodsAmount=46.2;}
 ];
 for(const mutate of cases){const p=post();mutate(p.body.reqDTOS[0]);await assert.rejects(f.lookup(POST,p),/unavailable/);}
 assert.equal(f.seen.length,1);
 // Duplicate returned stock identity fails closed.
 const dup=structuredClone(variant);dup.inventories[0].stock.push({...dup.inventories[0].stock[0],stockId:'a1b2c3d4'});
 await assert.rejects(fixture({getResult:dup}).lookup(GET,get()),/unavailable/);
 // Missing exact variant inventory remains non-orderable.
 const wrong=structuredClone(variant);wrong.inventories=wrong.inventories.slice(1);
 const g=fixture({getResult:wrong});await g.lookup(GET,get());await assert.rejects(g.lookup(POST,post()),/unavailable/);
});
test('live variant evidence expires independently of token expiry',async()=>{
 const f=fixture();await f.lookup(GET,get());f.advance(120001);
 await assert.rejects(f.lookup(POST,post()),/unavailable/);assert.equal(f.seen.length,1);
 const g=fixture();await g.lookup(GET,get());g.advance(119999);
 // Evidence must remain fresh after lock/rate delay, not only at admission.
 await assert.rejects(g.lookup(POST,post()),/unavailable/);assert.equal(g.seen.length,1);
});
test('cached token reader requires matching key fingerprint and sufficient expiry; errors never contain credentials',async()=>{
 const now=Date.parse('2026-12-24T07:00:00Z'),key='fixture-key-not-a-secret';
 const base={fingerprint:createHash('sha256').update(key).digest('hex'),expiry:new Date(now+1200000).toISOString(),accessToken:TOKEN};
 let cache={...base};const calls=[];
 const reader=makeCachedTokenReader({clock:()=>now,keyPath:'/fixture/key',tokenPath:'/fixture/token',
  readPrivate:async(file,max)=>{calls.push([file,max]);return file==='/fixture/key'?key:JSON.stringify(cache);}});
 assert.equal(await reader(),TOKEN);assert.deepEqual(calls,[['/fixture/key',4096],['/fixture/token',16384]]);
 for(const change of [{fingerprint:'wrong'},{expiry:new Date(now+599999).toISOString()},{expiry:'invalid'},{accessToken:'x\r\nheader'}]){
  cache={...base,...change};await assert.rejects(reader(),e=>e.message==='CJ quotation unavailable');
 }
 let fetches=0;const f=fixture({reader,fetcher:async()=>{fetches++;throw Error(TOKEN);}});
 await assert.rejects(f.lookup(GET,get()),/unavailable/);assert.equal(fetches,0);
});
test('remote errors, unexpected redirects, oversized body, malformed response and credential echoes are sanitized and stop',async()=>{
 for(const response of [
  new Response('x',{status:302,headers:{Location:'https://evil.example'}}),
  new Response('x',{status:503}),
  new Response('x'.repeat(2*1024*1024+1)),
  new Response('not json'),
  new Response(JSON.stringify({code:400,result:false,message:TOKEN})),
  envelope({...variant,pid:TOKEN})
 ]){
  const f=fixture({fetcher:async()=>response});await assert.rejects(f.lookup(GET,get()),e=>e.message==='CJ quotation unavailable');
 }
 const f=fixture({fetcher:async()=>{throw Error(TOKEN);}});
 await assert.rejects(f.lookup(GET,get()),e=>e.message==='CJ quotation unavailable');
});
test('rate budget and busy lock guard prevent unbounded supplier requests',async()=>{
 const f=fixture();for(let i=0;i<30;i++)await f.lookup(GET,get());
 await assert.rejects(f.lookup(GET,get()),/unavailable/);assert.equal(f.seen.length,30);
 f.advance(60001);assert.equal((await f.lookup(GET,get())).vid,'v1');
 let resolve;const stalled=fixture({fetcher:()=>new Promise(r=>{resolve=r;})});
 const first=stalled.lookup(GET,get());
 await new Promise(r=>setImmediate(r));
 await assert.rejects(stalled.lookup(GET,get()),/unavailable/);resolve(envelope(variant));await first;
});
function rawRequest(sock,body){
 return new Promise((resolve,reject)=>{
  const req=http.request({socketPath:sock,path:'/quote-lookup',method:'POST',agent:false,
   headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),Connection:'close'}},async r=>{
   const chunks=[];for await(const c of r)chunks.push(c);resolve({status:r.statusCode,data:JSON.parse(Buffer.concat(chunks).toString('utf8'))});
  });req.on('error',reject);req.end(body);
 });
}
test('temporary Unix socket HTTP server/client has restrictive permissions, one allowed route, no default network, and rejects duplicate JSON',async(t)=>{
 assert.equal(DEFAULT_SOCKET,'/run/teyza-cj-quote/quote.sock');
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'cj-broker-')),sock=path.join(dir,'quote.sock');
 await fsp.chmod(dir,0o750);
 const globalFetch=global.fetch;global.fetch=()=>{throw Error('DEFAULT NETWORK MUST NOT BE USED');};
 let server;
 try{
  const f=fixture();
  try{server=await listenCjQuoteBroker({lookup:f.lookup,socketPath:sock});}
  catch(e){if(process.env.TEYZA_FIXTURE_SOCKET_UNAVAILABLE==='1'&&e?.code==='EPERM'){t.skip('Explicit restricted local environment: Unix listen EPERM; normal CI must exercise socket');return;}throw e;}
  assert.equal(server.address(),sock);const st=await fsp.lstat(sock);assert.ok(st.isSocket());assert.equal(st.mode&0o777,0o660);
  const client=makeSocketLookup({socketPath:sock});const v=await client(GET,get());assert.equal(v.vid,'v1');
  const q=await client(POST,post());assert.equal(q[0].totalPostageFee,17.38);assert.equal(f.seen.length,2);
  const duplicate=await rawRequest(sock,'{"route":"/shopping/order/create","route":"/product/variant/queryByVid","params":{"query":{"vid":"v1","features":"enable_inventory"}}}');
  assert.equal(duplicate.status,409);assert.equal(f.seen.length,2);
  await assert.rejects(client('/shopping/order/createOrderV2',get()),/unavailable/);
  await assert.rejects(makeSocketLookup({socketPath:path.join(dir,'missing.sock')})(GET,get()),/unavailable/);
  const warning=await rawRequest(sock,JSON.stringify({route:GET,params:{query:{vid:'v1',features:'enable_inventory',bad:1}}}));
  assert.equal(warning.status,409);assert.equal(f.seen.length,2);
 }finally{
  global.fetch=globalFetch;
  if(server)await new Promise(resolve=>server.close(resolve));
  await fsp.rm(dir,{recursive:true,force:true});
 }
});

test('HTTP handler validates canonical JSON, rejects duplicate keys and unsupported network paths without opening a socket',async()=>{
 const {Readable}=require('node:stream');const f=fixture();const handler=makeHttpHandler(f.lookup);
 const send=async (raw,changes={})=>{
  const req=Readable.from([Buffer.from(raw)]);
  Object.assign(req,{method:'POST',url:'/quote-lookup',headers:{'content-type':'application/json','content-length':String(Buffer.byteLength(raw))}},changes);
  let status,payload;
  const res={destroyed:false,headersSent:false,writeHead(n){status=n;this.headersSent=true;},end(s){payload=JSON.parse(s);},destroy(){this.destroyed=true;}};
  await handler(req,res);return {status,payload};
 };
 const first=await send(JSON.stringify({route:GET,params:get()}));
 assert.equal(first.status,200);assert.equal(first.payload.data.vid,'v1');
 const q=await send(JSON.stringify({route:POST,params:post()}));
 assert.equal(q.status,200);assert.equal(q.payload.data[0].totalPostageFee,17.38);
 const bad=[
  ['{"route":"/order/create","route":"/product/variant/queryByVid","params":{"query":{"vid":"v1","features":"enable_inventory"}}}',{}],
  [JSON.stringify({route:GET,params:get()}),{url:'/anything-else'}],
  [JSON.stringify({route:GET,params:get()}),{method:'GET'}],
  [JSON.stringify({route:'/shopping/order/createOrderV2',params:get()}),{}],
  [JSON.stringify({route:GET,params:{query:{vid:'v1',features:'enable_inventory',bad:1}}}),{}],
  [JSON.stringify({route:GET,params:get()}),{headers:{'content-type':'application/json','content-length':'999999'}}],
  [JSON.stringify({route:GET,params:get()}),{headers:{'content-type':'application/json','content-length':'1','transfer-encoding':'chunked'}}],
 ];
 for(const [raw,change] of bad){const r=await send(raw,change);assert.equal(r.status,409);assert.deepEqual(r.payload,{schema:1,error:'CJ quotation unavailable'});}
 assert.equal(f.seen.length,2);
});
test('manual fulfilment simple freight route consumes fresh verified stock observation once',async()=>{
 let now=Date.parse('2026-12-24T09:00:00Z'),calls=[];
 const simple='/logistic/freightCalculate',body={startCountryCode:'CN',endCountryCode:'ZA',zip:'4025',storageIdList:['a1b2c3d4'],shippingMode:2,products:[{vid:'v1',quantity:1}]};
 const lookup=makeCjQuoteBroker({readToken:()=>TOKEN,withLock:async f=>f(),clock:()=>now,sleeper:async ms=>{now+=ms;},fetcher:async(url,opt)=>{
  calls.push(url.pathname);
  if(url.pathname.endsWith(GET))return envelope(variant);
  assert.equal(url.pathname,'/api2.0/v1'+simple);assert.deepEqual(JSON.parse(opt.body),body);
  return envelope([{logisticName:'Fixture tracked',logisticAging:'7-13',totalPostageFee:7.89,taxesFee:0,secret:'do not return'}]);
 }});
 await assert.rejects(lookup(simple,{body}),/unavailable/);await lookup(GET,get());
 const q=await lookup(simple,{body});assert.deepEqual(q,[{logisticName:'Fixture tracked',logisticAging:'7-13',totalPostageFee:7.89}]);
 await assert.rejects(lookup(simple,{body}),/unavailable/);
 await lookup(GET,get());await assert.rejects(lookup(simple,{body:{...body,products:[{vid:'v1',quantity:2}]}}),/unavailable/);
});
