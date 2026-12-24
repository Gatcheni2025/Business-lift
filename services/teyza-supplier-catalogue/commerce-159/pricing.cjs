'use strict';

function integer(value,min,max,name){
 if(!Number.isSafeInteger(value) ||
    value<min || value>max){
  throw new Error('Invalid '+name);
 }
 return value;
}

function ceilDiv(a,b){
 return (a+b-1n)/b;
}

function quotePrice(input){
 const unit=BigInt(integer(
  input.unitCostCents,1,100000000,'unit cost'
 ));
 const quantity=BigInt(integer(
  input.quantity,1,100,'quantity'
 ));
 const freight=BigInt(integer(
  input.shippingCents,0,100000000,'shipping'
 ));
 const extras=BigInt(integer(
  input.importCents,0,100000000,'import costs'
 ));
 const margin=BigInt(integer(
  input.marginBps??2500,0,5000,'margin'
 ));
 const fee=BigInt(integer(
  input.paymentFeeBps??334,0,1000,'payment fee'
 ));
 const fixed=BigInt(integer(
  input.fixedFeeCents??115,0,10000,'fixed fee'
 ));

 const landed=unit*quantity+freight+extras;
 const denominator=10000n-margin-fee;

 if(denominator<=0n){
  throw new Error('Invalid pricing policy');
 }

 let total=ceilDiv(
  (landed+fixed)*10000n,denominator
 );

 let paymentFee=ceilDiv(total*fee,10000n)+fixed;
 let contribution=total-landed-paymentFee;

 while(contribution*10000n<total*margin){
  total++;
  paymentFee=ceilDiv(total*fee,10000n)+fixed;
  contribution=total-landed-paymentFee;
 }

 return {
  currency:'ZAR',
  quantity:Number(quantity),
  subtotalCents:Number(total-freight-extras),
  shippingCents:Number(freight),
  importCents:Number(extras),
  landedCents:Number(landed),
  totalCents:Number(total),
  paymentFeeCents:Number(paymentFee),
  contributionCents:Number(contribution),
  marginBps:Number(contribution*10000n/total)
 };
}

module.exports={quotePrice};
