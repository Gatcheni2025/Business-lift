const assert=require('node:assert/strict');
const {quotePrice}=require(
 './pricing.cjs'
);

const result=quotePrice({
 unitCostCents:7560,
 quantity:1,
 shippingCents:31284,
 importCents:9711,
 marginBps:2500,
 paymentFeeBps:334,
 fixedFeeCents:115
});

assert.equal(result.currency,'ZAR');
assert.ok(result.marginBps>=2500);
assert.equal(
 result.subtotalCents+
 result.shippingCents+
 result.importCents,
 result.totalCents
);

assert.throws(()=>quotePrice({
 unitCostCents:100,
 quantity:0,
 shippingCents:0,
 importCents:0
}));

console.log(JSON.stringify(result,null,2));
console.log('PRICING TESTS PASSED');
