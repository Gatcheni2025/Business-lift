const assert=require('node:assert/strict');
const {quoteDelivery}=require(
 './delivery.cjs'
);

(async()=>{
 const input={
  vid:'TEST-PRODUCT',
  postalCode:'4001',
  quantity:2,
  originCountry:'CN'
 };

 const options={
  processingMinDays:1,
  processingMaxDays:3,
  clock:()=>Date.parse('2026-12-23T12:00:00Z'),
  call:async(path,params)=>{
   if(path.includes('queryByVid')){
    return [{
     vid:'TEST-PRODUCT',
     countryCode:'CN',
     cjInventoryNum:20
    }];
   }

   assert.equal(params.body.zip,'4001');
   assert.equal(params.body.products[0].quantity,2);

   return [
    {
     logisticName:'Test economy',
     logisticAging:'25-35',
     totalPostageFee:8
    },
    {
     logisticName:'Test tracked',
     logisticAging:'7-13',
     totalPostageFee:22
    }
   ];
  }
 };

 const q=await quoteDelivery(input,options);

 assert.equal(q.shippingCents,2200);
 assert.equal(q.minimumDays,8);
 assert.equal(q.maximumDays,16);
 assert.equal(q.estimatedArrivalFrom,'2026-12-31');
 assert.equal(q.estimatedArrivalTo,'2027-01-08');

 await assert.rejects(
  quoteDelivery({...input,quantity:21},options)
 );

 await assert.rejects(
  quoteDelivery({...input,postalCode:'invalid'},options)
 );

 console.log(JSON.stringify(q,null,2));
 console.log('DELIVERY TESTS PASSED');
})().catch(e=>{
 console.error(e.message);
 process.exitCode=1;
});
