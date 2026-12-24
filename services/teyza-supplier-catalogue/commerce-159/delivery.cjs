'use strict';

const {cjShippingOptions}=require(
 '../catalogue.cjs'
);

function validate(input){
 if(typeof input.vid!=='string' ||
    !input.vid.trim() || input.vid.length>200)
  throw Error('Invalid supplier product');

 if(typeof input.postalCode!=='string' ||
    !/^\d{4}$/.test(input.postalCode))
  throw Error('Valid South African postcode required');

 if(!Number.isSafeInteger(input.quantity) ||
    input.quantity<1 || input.quantity>100)
  throw Error('Invalid quantity');

 if(input.originCountry!=='CN')
  throw Error('Unsupported warehouse');
}

function addDays(date,days){
 const d=new Date(date);
 d.setUTCDate(d.getUTCDate()+days);
 return d.toISOString().slice(0,10);
}

async function quoteDelivery(input,{
 call,
 processingMinDays,
 processingMaxDays,
 maxDeliveryDays=21,
 clock=Date.now
}={}){
 validate(input);

 if(typeof call!=='function')
  throw Error('Supplier API required');

 if(!Number.isSafeInteger(processingMinDays) ||
    !Number.isSafeInteger(processingMaxDays) ||
    processingMinDays<0 ||
    processingMaxDays<processingMinDays ||
    processingMaxDays>=maxDeliveryDays)
  throw Error('Verified processing policy required');

 const stock=await call(
  '/product/stock/queryByVid',
  {query:{vid:input.vid}}
 );

 if(!Array.isArray(stock))
  throw Error('Invalid stock response');

 const matches=stock.filter(s=>
  s.vid===input.vid &&
  s.countryCode===input.originCountry
 );

 if(matches.length!==1 ||
    !Number.isSafeInteger(matches[0].cjInventoryNum) ||
    matches[0].cjInventoryNum<input.quantity)
  throw Error('Insufficient verified stock');

 const freight=await call(
  '/logistic/freightCalculate',
  {body:{
   startCountryCode:input.originCountry,
   endCountryCode:'ZA',
   zip:input.postalCode,
   products:[{
    quantity:input.quantity,
    vid:input.vid
   }]
  }}
 );

 if(!Array.isArray(freight))
  throw Error('Invalid freight response');

 const result=cjShippingOptions(
  freight,maxDeliveryDays-processingMaxDays
 );

 if(!result.targetMet || !result.selected)
  throw Error('No eligible delivery option');

 const q=result.selected;
 const now=clock();
 const min=q.minimumDays+processingMinDays;
 const max=q.maximumDays+processingMaxDays;

 return {
  currency:'USD',
  quantity:input.quantity,
  postalCode:input.postalCode,
  stockQuantity:matches[0].cjInventoryNum,
  carrier:q.carrier,
  shippingCents:q.costCents,
  transitMinimumDays:q.minimumDays,
  transitMaximumDays:q.maximumDays,
  minimumDays:min,
  maximumDays:max,
  estimatedArrivalFrom:addDays(now,min),
  estimatedArrivalTo:addDays(now,max),
  quotedAt:new Date(now).toISOString(),
  expiresAt:new Date(now+900000).toISOString()
 };
}

module.exports={quoteDelivery};
