'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {exportHistory,FIELDS}=require('./export-legacy-business-history.cjs');
const now=Date.now(),uid='legacy-owner',prefix='projects/business-lift-3c19c/databases/(default)/documents/';
test('paginates masked source, projects Auth identity only, no credential material',async()=>{
 const requests=[];
 const fetchImpl=async(url,init)=>{
  const u=new URL(url);requests.push({u,init});
  assert.equal(init.redirect,'error');
  if(u.hostname==='identitytoolkit.googleapis.com'){
   assert.equal(init.method,'POST');assert.deepEqual(JSON.parse(init.body),{localId:[uid]});
   return Response.json({users:[{localId:uid,email:'owner@example.invalid',emailVerified:true,passwordHash:'secret-fixture',salt:'secret-fixture',providerUserInfo:[{providerId:'google.com',rawId:'subject',oauthAccessToken:'secret-fixture'}]}]});
  }
  assert.equal(u.hostname,'firestore.googleapis.com');assert.equal(init.method,'GET');
  const name=u.pathname.split('/').pop();assert(Object.hasOwn(FIELDS,name));assert.equal(u.searchParams.get('readTime'),new Date(now-120000).toISOString());
  assert.deepEqual(u.searchParams.getAll('mask.fieldPaths'),FIELDS[name].split(','));
  if(name==='teyzaSellerAccounts'&&!u.searchParams.has('pageToken'))return Response.json({documents:[{name:prefix+name+'/'+uid,createTime:'2026-01-01T00:00:00Z',updateTime:'2026-01-01T00:00:00Z',fields:{uid:{stringValue:uid},shopName:{stringValue:'Fixture'},authorizationCode:{stringValue:'secret-fixture'}}}],nextPageToken:'next'});
  return Response.json({});
 };
 const x=await exportHistory({token:'test-token-for-fixture-only',fetchImpl,clock:()=>now});
 assert.equal(x.counts.teyzaSellerAccounts,1);assert.equal(x.ownerCount,1);assert.equal(x.authMatchedCount,1);
 assert.equal(x.users[0].providerUserInfo[0].rawId,'subject');assert(!JSON.stringify(x).includes('secret-fixture'));
 assert.equal(requests.filter(r=>r.u.pathname.endsWith('/teyzaSellerAccounts')).length,2);
});
test('unavailable Firestore is not mistaken for empty history',async()=>{
 await assert.rejects(()=>exportHistory({token:'test-token-for-fixture-only',fetchImpl:async()=>Response.json({error:{message:'secret-fixture'}},{status:403})}),e=>e.message.includes('HTTP=403')&&!e.message.includes('secret-fixture'));
});
