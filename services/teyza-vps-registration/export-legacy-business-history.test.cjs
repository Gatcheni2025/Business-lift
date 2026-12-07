'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {exportHistory,FIELDS,saveCheckpoint,loadCheckpoint}=require('./export-legacy-business-history.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const now=Date.now(),uid='legacy-owner',prefix='projects/business-lift-3c19c/databases/(default)/documents/';
test('paginates masked source, projects Auth identity only, no credential material',async()=>{
 const requests=[];
 const fetchImpl=async(url,init)=>{
  const u=new URL(url);requests.push({u,init});
  assert.equal(init.redirect,'error');
  if(u.hostname==='identitytoolkit.googleapis.com'){
   assert.equal(init.method,'POST');assert.equal(init.headers['x-goog-user-project'],'business-lift-3c19c');assert.deepEqual(JSON.parse(init.body),{localId:[uid]});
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

test('denied Auth saves a private, explicitly incomplete Firestore checkpoint and reports only safe diagnostics',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-history-test-'));
 const logs=[];
 try{
  const fetchImpl=async(url,init)=>{
   const u=new URL(url);
   if(u.hostname==='identitytoolkit.googleapis.com'){
    assert(fs.existsSync(path.join(folder,'legacy-firestore-checkpoint.json')));
    return Response.json({error:{status:'PERMISSION_DENIED',message:'private-fixture',details:[{reason:'ACCESS_TOKEN_SCOPE_INSUFFICIENT',metadata:{secret:'private-fixture'}}]}},{status:403});
   }
   if(u.hostname==='cloudresourcemanager.googleapis.com'){
    assert.deepEqual(JSON.parse(init.body),{permissions:['firebaseauth.users.get']});
    return Response.json({permissions:['firebaseauth.users.get']});
   }
   const name=u.pathname.split('/').pop();
   if(name==='teyzaSellerAccounts')return Response.json({documents:[{name:prefix+name+'/'+uid,createTime:'2026-01-01T00:00:00Z',updateTime:'2026-01-01T00:00:00Z',fields:{uid:{stringValue:uid},shopName:{stringValue:'Fixture'},authorizationCode:{stringValue:'private-fixture'}}}]});
   return Response.json({});
  };
  await assert.rejects(()=>exportHistory({token:'test-token-for-fixture-only',fetchImpl,clock:()=>now,log:m=>logs.push(m),checkpoint:x=>saveCheckpoint(folder,x,m=>logs.push(m))}),e=>e.message.includes('HTTP=403 reason=ACCESS_TOKEN_SCOPE_INSUFFICIENT')&&!e.message.includes('private-fixture'));
  assert(logs.includes('FIREBASE AUTH IAM firebaseauth.users.get: PRESENT'));
  const bytes=fs.readFileSync(path.join(folder,'legacy-firestore-checkpoint.json'));
  const snapshot=JSON.parse(bytes),manifest=JSON.parse(fs.readFileSync(path.join(folder,'firestore-checkpoint-manifest.json')));
  assert.equal(snapshot.identityStatus,'not_verified');assert.equal(snapshot.exportStatus,'firestore_checkpoint_only');
  assert.equal(snapshot.counts.teyzaSellerAccounts,1);assert.deepEqual(snapshot.ownerIds,[uid]);
  assert.equal(manifest.sha256,crypto.createHash('sha256').update(bytes).digest('hex'));
  assert(!bytes.toString().includes('private-fixture'));assert(!logs.join('\n').includes('private-fixture'));
  assert(!fs.existsSync(path.join(folder,'legacy-business-history.json')));
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
});

test('resume verifies original checksum and reads only targeted Auth identities',async()=>{
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'teyza-resume-test-'));
 try{
  const collections=Object.fromEntries(Object.keys(FIELDS).map(k=>[k,[]]));
  collections.teyzaSellerAccounts=[{name:prefix+'teyzaSellerAccounts/'+uid,fields:{uid:{stringValue:uid}}}];
  const counts=Object.fromEntries(Object.keys(FIELDS).map(k=>[k,collections[k].length]));
  const checkpoint={schema:1,project:'business-lift-3c19c',exportStatus:'firestore_checkpoint_only',identityStatus:'not_verified',firestoreReadTime:new Date(now-120000).toISOString(),collections,counts,ownerIds:[uid],ownerCount:1};
  saveCheckpoint(folder,checkpoint,()=>{});
  let calls=0;
  const x=await exportHistory({token:'test-token-for-fixture-only',resume:loadCheckpoint(folder),clock:()=>now,checkpoint:()=>assert.fail('Do not replace original checkpoint'),fetchImpl:async(url,init)=>{
   calls++;assert.equal(new URL(url).hostname,'identitytoolkit.googleapis.com');
   assert.equal(init.headers['x-goog-user-project'],'business-lift-3c19c');
   assert.deepEqual(JSON.parse(init.body),{localId:[uid]});
   return Response.json({users:[{localId:uid,email:'owner@example.invalid',emailVerified:true,passwordHash:'secret-fixture'}]});
  }});
  assert.equal(calls,1);assert.equal(x.authMatchedCount,1);assert.equal(x.firestoreReadTime,checkpoint.firestoreReadTime);assert.equal(x.counts.teyzaSellerAccounts,1);assert(!JSON.stringify(x).includes('secret-fixture'));
  fs.appendFileSync(path.join(folder,'legacy-firestore-checkpoint.json'),' ');
  assert.throws(()=>loadCheckpoint(folder),/checksum or source contract/);
 }finally{fs.rmSync(folder,{recursive:true,force:true});}
});
