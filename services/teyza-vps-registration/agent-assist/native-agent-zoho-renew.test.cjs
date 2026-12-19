'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {renewZohoAuthorization}=require('./native-agent-zoho-renew.cjs');
const config={clientId:'fixture-id',clientSecret:'fixture-secret',refreshToken:'old-fixture',sender:'support@teyza.co.za',region:'fixture'};
const provider=(c,a,fetcher)=>({check:async()=>{const r=await fetcher('https://accounts.zoho.com/oauth/v2/token',{method:'POST',body:new URLSearchParams({grant_type:'refresh_token',client_id:c.clientId,client_secret:c.clientSecret,refresh_token:c.refreshToken})});return (await r.json()).access_token;}});
test('renewal exchanges code once and verifies new refresh token without sending email',async()=>{
 let n=0;
 const next=await renewZohoAuthorization({config,code:'fixture-code',provider,fetcher:async(url,opts)=>{
  n++;assert.equal(url,'https://accounts.zoho.com/oauth/v2/token');assert.equal(opts.redirect,'error');
  if(n===1){assert.equal(opts.body.get('grant_type'),'authorization_code');assert.equal(opts.body.get('refresh_token'),null);assert.equal(opts.body.get('code'),'fixture-code');return new Response(JSON.stringify({access_token:'fixture-access',refresh_token:'new-fixture'}));}
  assert.equal(opts.body.get('grant_type'),'refresh_token');assert.equal(opts.body.get('refresh_token'),'new-fixture');assert.equal(opts.body.get('code'),null);
  return new Response(JSON.stringify({access_token:'fresh-fixture-access'}));
 }});
 assert.equal(n,2);assert.equal(next.refreshToken,'new-fixture');assert.equal(config.refreshToken,'old-fixture');assert.equal(next.sender,config.sender);
});
test('invalid_code stops without another request; unknown or insecure OAuth endpoints are rejected',async()=>{
 let n=0;
 await assert.rejects(renewZohoAuthorization({config,code:'fixture-code',provider,fetcher:async()=>{n++;return new Response(JSON.stringify({error:'invalid_code'}));}}),e=>e.safeCode==='invalid_code');assert.equal(n,1);
 const bad=(c,a,fetcher)=>({check:()=>fetcher('https://example.invalid/oauth/v2/token',{method:'POST'})});
 await assert.rejects(renewZohoAuthorization({config,code:'fixture-code',provider:bad,fetcher:async()=>{throw Error('no network');}}),e=>e.safeCode==='UNEXPECTED_ENDPOINT');
});
