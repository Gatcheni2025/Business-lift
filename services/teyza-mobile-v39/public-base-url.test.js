'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {publicBaseUrl,publicUrl}=require('./public-base-url');
test('public base URL defaults to the current VPS admin host and stays configurable',()=>{
  assert.equal(publicBaseUrl({}),'https://admin.teyza.co.za');
  assert.equal(publicUrl('/api/payments/v1/paystack-webhook',{TEYZA_PUBLIC_BASE_URL:'https://api.teyza.co.za'}),'https://api.teyza.co.za/api/payments/v1/paystack-webhook');
  assert.throws(()=>publicBaseUrl({TEYZA_PUBLIC_BASE_URL:'http://admin.teyza.co.za'}));
});
