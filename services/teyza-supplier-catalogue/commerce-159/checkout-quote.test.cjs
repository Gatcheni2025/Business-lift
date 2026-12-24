const assert=require('node:assert/strict');
const {createQuote}=require(
 './checkout-quote.cjs'
);

(async()=>{
 const input={
  product:{
   id:'test-product',
   vendorId:'TEST-VID',
   title:'Test premium product',
   provider:'cj',
   currency:'USD',
   unitCostCents:420,
   approved:true
  },
  quantity:1,
  postalCode:'4001',
  policy:{
   confirmed:true,
   fxCents:1800,
   importCents:9711,
   paymentFeeBps:334,
   fixedFeeCents:115,
   processingMinDays:1,
   processingMaxDays:3
  },
  clock:()=>Date.parse('2026-12-23T12:00:00Z'),
  call:async(path)=>{
   if(path.includes('queryByVid'))
    return [{
     vid:'TEST-VID',
     countryCode:'CN',
     cjInventoryNum:20
    }];

   return [{
    logisticName:'Test tracked shipping',
    logisticAging:'7-13',
    totalPostageFee:17.38
   }];
  }
 };

 const q=await createQuote(input);

 assert.equal(q.totalCents,67919);
 assert.equal(q.internal.marginBps,2500);
 assert.equal(q.currency,'ZAR');
 assert.equal(q.estimatedArrivalFrom,'2026-12-31');
 assert.equal(q.estimatedArrivalTo,'2027-01-08');

 await assert.rejects(createQuote({
  ...input,
  product:{...input.product,approved:false}
 }));

 await assert.rejects(createQuote({
  ...input,
  policy:{...input.policy,confirmed:false}
 }));

 console.log(JSON.stringify(q,null,2));
 console.log('COMBINED CHECKOUT QUOTE TESTS PASSED');
})().catch(e=>{
 console.error(e.message);
 process.exitCode=1;
});
