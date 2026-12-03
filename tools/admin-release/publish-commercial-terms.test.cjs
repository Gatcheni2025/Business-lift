'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{validateTerms}=require('./publish-commercial-terms.cjs');
test('Static published terms disclose launch hold and cannot enable payment',()=>{
 const raw=fs.readFileSync(path.resolve(__dirname,'../../web/app-first/public/business-listing.html'));
 assert.doesNotThrow(()=>validateTerms(raw));
 for(const markup of ['<script>alert(1)</script>','<form></form>','<a href="/business-listing-pay.html">Pay</a>','<a href="https://checkout.paystack.com/abc">Pay</a>'])assert.throws(()=>validateTerms(Buffer.from(raw.toString()+markup)));
});
