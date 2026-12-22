'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {syncCJ,cjToken,syncCobra,syncGadgetGyz,parseCSV,proposedRetailCents,cents}=require('./catalogue.cjs');
const json=(data,headers={})=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json',...headers}});
const ok=data=>json({code:200,result:true,data});
const img='https://supplier.example/photo.jpg';
const p={id:'pid',nameEn:'Wireless headphones',oneCategoryName:'Electronics',saleStatus:'3',authorityStatus:'1',bigImage:img};
const v={pid:'pid',vid:'vid',variantSku:'sku',variantNameEn:'Wireless headphones black',variantSellPrice:'8.12',variantImage:img};
const stock={vid:'vid',countryCode:'CN',cjInventoryNum:4,totalInventoryNum:500};
const quote={logisticName:'Carrier',logisticAging:'8-12',totalPostageFee:3.21};
function cjFetch({product=p,variant=v,warehouse=stock,shipping=[quote]}={}){
 return async(url,req)=>{
  assert.equal(req.headers['CJ-Access-Token'],'token');
  if(url.pathname.endsWith('/listV2')){assert.equal(url.searchParams.get('keyWord'),'headphones');assert.equal(url.searchParams.get('features'),'enable_category');assert.equal(url.searchParams.get('countryCode'),'CN');assert.equal(url.searchParams.get('verifiedWarehouse'),'1');return ok({content:[{productList:[product]}]});}
  if(url.pathname.endsWith('/variant/query'))return ok([variant]);
  if(url.pathname.endsWith('/stock/queryByVid'))return ok([warehouse]);
  if(url.pathname.endsWith('/freightCalculate')){assert.deepEqual(JSON.parse(req.body),{startCountryCode:'CN',endCountryCode:'ZA',zip:'4001',products:[{quantity:1,vid:'vid'}]});return ok(shipping);}
  assert.fail('Unexpected endpoint');
 };
}
const cjOpts={accessToken:'token',keyword:'headphones',postalCode:'4001',delayMs:0};
test('CJ auth only returns private token and expiry',async()=>{
 const t=await cjToken('key',{fetcher:async(u,r)=>{assert.equal(u.pathname.endsWith('/getAccessToken'),true);assert.deepEqual(JSON.parse(r.body),{apiKey:'key'});return ok({accessToken:'token',accessTokenExpiryDate:'2027-06-01T12:00:00Z'});}});
 assert.equal(t.accessToken,'token');
});
test('CJ variant, direct warehouse stock and ZA quote retained with private review gate',async()=>{
 const [row]=await syncCJ({...cjOpts,fetcher:cjFetch()});
 assert.equal(row.unitCostCents,812);assert.equal(row.stockQuantity,4);assert.equal(row.shipping.costCents,321);assert.equal(row.currency,'USD');
 assert.equal(row.orderable,false);assert.equal(row.publicationAllowed,false);assert.equal(row.state,'review_required');
 assert.equal(JSON.stringify(row).includes('token'),false);
});
test('CJ ignores grocery, ranges, factory-only stock and missing SA logistics',async()=>{
 for(const o of [{product:{...p,oneCategoryName:'Food and beverages'}},{variant:{...v,variantSellPrice:'1-8'}},{warehouse:{...stock,cjInventoryNum:0}},{shipping:[]}]){
  assert.deepEqual(await syncCJ({...cjOpts,fetcher:cjFetch(o)}),[]);
 }
});
test('CJ rejects upstream envelope and unauthorised responses',async()=>{
 await assert.rejects(syncCJ({...cjOpts,fetcher:async()=>json({code:1600100,result:false,data:null})}),/rejected/);
 await assert.rejects(syncCJ({...cjOpts,fetcher:async()=>new Response('',{status:429})}),/429/);
});
const cobraP={code:'ABC',name:'Computer keyboard',status:'active',orderable:true,quoteOnly:false,availability:'in_stock',category:{name:'Computer accessories',path:['Computers']},images:[{url:img}]};
const ava={code:'ABC',status:'in_stock',orderable:true,canFulfil:true,quantity:1,stock:{total:{quantity:100,capped:true}},price:{unitPrice:{inclVat:49.99}},delivery:{leadTimeDays:{min:2,max:4}}};
const cobraOpts={apiKey:'cc_test_'+'a'.repeat(40),postalCode:'4001',province:'KwaZulu-Natal'};
function cobraFetch({mode='sandbox',available=ava,product=cobraP,scopes=['catalogue:read','stock:read'],reportedMode=mode}={}){
 return async(u,r)=>{
  assert.ok(r.headers.Authorization.startsWith('Bearer cc_'));
  const respond=data=>json(data,{'x-cobraconnect-mode':reportedMode});
  if(u.pathname.endsWith('/me'))return respond({account:{mode,liveEnabled:true,dropshipEnabled:true},key:{mode,scopes}});
  if(u.pathname.endsWith('/products'))return respond({data:[product],hasMore:false,nextCursor:null});
  if(u.pathname.endsWith('/availability')){assert.deepEqual(JSON.parse(r.body),{items:[{code:'ABC',quantity:1}],destination:{type:'dropship',province:'KwaZulu-Natal',postalCode:'4001'}});return respond({data:[available]});}
  assert.fail('Unexpected endpoint');
 };
}
test('Cobra sandbox remains labelled, stock and ZAR price checked, shipping unconfirmed',async()=>{
 const [row]=await syncCobra({...cobraOpts,fetcher:cobraFetch()});
 assert.equal(row.sourceMode,'sandbox');assert.equal(row.unitCostCents,4999);assert.equal(row.stockCapped,true);
 assert.equal(row.shippingStatus,'not_confirmed');assert.equal(row.publicationAllowed,false);assert.equal(row.orderable,false);
});
test('Cobra wrong response mode, missing scope and quote-only fail closed',async()=>{
 await assert.rejects(syncCobra({...cobraOpts,fetcher:cobraFetch({reportedMode:'live'})}),/mode mismatch/);
 await assert.rejects(syncCobra({...cobraOpts,fetcher:cobraFetch({scopes:[]})}),/scopes/);
 assert.deepEqual(await syncCobra({...cobraOpts,fetcher:cobraFetch({available:{...ava,canFulfil:false}})}),[]);
 assert.deepEqual(await syncCobra({...cobraOpts,fetcher:cobraFetch({product:{...cobraP,quoteOnly:true}})}),[]);
});
test('Approved GadgetGyz CSV maps actual headers, parses quotes, excludes groceries and zero stock',()=>{
 const mapping={currency:'ZAR',priceUnit:'major',columns:{sku:'a',title:'b',category:'c',imageUrl:'d',unitCost:'e',stockQuantity:'f'}};
 const csv='a,b,c,d,e,f\r\n1,"Keyboard, black",Electronics,'+img+',99.90,5\r\n2,Bread,Food,'+img+',7,5\r\n3,Bag,Fashion,'+img+',8,0';
 const [row]=syncGadgetGyz(csv,mapping);
 assert.equal(row.title,'Keyboard, black');assert.equal(row.unitCostCents,9990);assert.equal(row.sourceMode,'approved_feed');assert.equal(row.orderable,false);
 assert.throws(()=>syncGadgetGyz(csv,{...mapping,columns:{}}),/mapping/);
 assert.throws(()=>parseCSV('a,a\n1,2'),/headers/);
 assert.throws(()=>parseCSV('a,b\n"x,y'),/Unclosed/);
 assert.throws(()=>syncGadgetGyz(csv+'\n1,Keyboard,Electronics,'+img+',99,5',mapping),/Duplicate/);
});
test('Price proposal adds fees using integer cents; invalid/range prices rejected',()=>{
 const retail=proposedRetailCents({landedCents:10000,markupBps:2000,paymentFeeBps:300,fixedFeeCents:0});
 assert.equal(retail,12372);
 assert.throws(()=>proposedRetailCents({landedCents:undefined,markupBps:2000,paymentFeeBps:300,fixedFeeCents:0}));
 assert.equal(cents('10.5'),1050);assert.equal(cents('2-3'),null);assert.equal(cents('0'),null);
});

test('CJ reports a missing category explicitly and stops before variant queries',async()=>{
 let counts;
 const rows=await syncCJ({...cjOpts,fetcher:cjFetch({product:{...p,oneCategoryName:undefined}}),onProgress:x=>counts=x});
 assert.deepEqual(rows,[]);
 assert.equal(counts.returnedProducts,1);
 assert.equal(counts.missingCategory,1);
 assert.equal(counts.checkedVariants,0);
 assert.equal(counts.accepted,0);
});

test('CJ selects cheapest quote inside 21-day target and retains all valid options',async()=>{
 const shipping=[
  {logisticName:'slow',logisticAging:'12-50',totalPostageFee:2.50},
  {logisticName:'fastest',logisticAging:'3-7',totalPostageFee:21.75},
  {logisticName:'reasonable',logisticAging:'9-20',totalPostageFee:8.25},
  {logisticName:'unknown',logisticAging:'ask',totalPostageFee:1}
 ];
 let counts;
 const [row]=await syncCJ({...cjOpts,fetcher:cjFetch({shipping,warehouse:{...stock,cjInventoryNum:20}}),onProgress:c=>counts=c});
 assert.equal(row.shipping.carrier,'reasonable');
 assert.equal(row.shipping.maximumDays,20);
 assert.equal(row.shippingOptions.length,4);
 assert.equal(row.reviewPriority,'higher_priority');
 assert.equal(row.shippingSelection,'lowest_cost_within_target');
 assert.equal(row.supplierPlusShippingCents,1637);
 assert.equal(counts.targetDeliveryMet,1);
 assert.equal(counts.higherPriority,1);
 assert.equal(row.orderable,false);
 assert.equal(row.publicationAllowed,false);
});
test('CJ marks slow or unparseable delivery and low stock standard review',async()=>{
 for(const shipping of [[{logisticName:'slow',logisticAging:'12-50',totalPostageFee:2.50}],[{logisticName:'unknown',logisticAging:'ask',totalPostageFee:1}],[{logisticName:'fast',logisticAging:'2-5',totalPostageFee:10}]]){
  const [row]=await syncCJ({...cjOpts,fetcher:cjFetch({shipping})});assert.equal(row.reviewPriority,'standard_review');assert.equal(row.publicationAllowed,false);
 }
 await assert.rejects(syncCJ({...cjOpts,targetDeliveryDays:0,fetcher:cjFetch()}),/thresholds/);
});
