'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process'),path=require('node:path'),{validateTerms}=require('./publish-commercial-terms.cjs');
test('Static published terms disclose launch hold and cannot enable payment',()=>{
 // The old publisher stays pinned to the original closed commercial terms.
 const raw=execFileSync('git',['show','3d3633e1b200f20337b1adc082da42561db3cd52:web/app-first/public/business-listing.html'],{cwd:path.resolve(__dirname,'../..')});
 assert.doesNotThrow(()=>validateTerms(raw));
 for(const markup of ['<script>alert(1)</script>','<form></form>','<a href="/business-listing-pay.html">Pay</a>','<a href="https://checkout.paystack.com/abc">Pay</a>'])assert.throws(()=>validateTerms(Buffer.from(raw.toString()+markup)));
});
