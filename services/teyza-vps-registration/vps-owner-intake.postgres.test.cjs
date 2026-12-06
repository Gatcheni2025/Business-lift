'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Pool}=require('pg');
const {createOwnerIntake}=require('./vps-owner-intake.cjs');
const db=process.env.TEST_DATABASE_URL;
if(!db||!/^postgresql:\/\/postgres:synthetic-ci-only@127\.0\.0\.1:5432\/teyza_staff$/.test(db))throw Error('Disposable CI database required');
test('VPS identity intake preserves existing accounts and cannot assert historical absence',async()=>{
 const pool=new Pool({connectionString:db});
 const identity={firebaseUid:'fixture-firebase-1',providerId:'google.com',provider:'google',providerSubject:'fixture-google-1',email:'owner@example.invalid',emailVerified:true};
 let current=identity;
 const intake=createOwnerIntake({pool,verify:async token=>{assert.equal(token,'synthetic-auth-token');return current;}});
 const call=intent=>intake({idToken:'synthetic-auth-token',intent});
 try{
  const counts=async()=>{const {rows}=await pool.query('SELECT (SELECT count(*) FROM teyza.accounts)::int AS accounts,(SELECT count(*) FROM teyza.identity_links)::int AS links,(SELECT count(*) FROM teyza_registration.applications)::int AS applications,(SELECT count(*) FROM teyza_registration.owner_intake)::int AS intake');return rows[0];};
  const before=await counts();
  const first=await call('existing_business');
  assert.equal(first.status,'pending_identity_review');assert.equal(first.registrationCreated,false);assert.equal(first.merchantAccess,false);
  assert.deepEqual(await call('existing_business'),first);
  const after=await counts();
  assert.deepEqual(after,{...before,intake:before.intake+1});
  await assert.rejects(()=>call('new_business'),e=>e.status===409);
  current={...identity,providerId:'apple.com',provider:'apple',providerSubject:'fixture-apple-1'};
  await assert.rejects(()=>call('existing_business'),e=>e.status===409);
  current={...identity,firebaseUid:'different-uid'};
  await assert.rejects(()=>call('existing_business'),e=>e.status===409);
  current={...identity,emailVerified:false};
  await assert.rejects(()=>call('existing_business'),e=>e.status===401);
  current={...identity,firebaseUid:'fixture-firebase-2',providerSubject:'fixture-google-2',email:'admin@example.invalid'};
  assert.equal((await call('new_business')).status,'pending_identity_review');
  assert.deepEqual(await counts(),{...before,intake:before.intake+2});
  assert.equal((await pool.query("SELECT has_table_privilege('teyza_staff_app','teyza_registration.owner_intake','SELECT') AS access")).rows[0].access,false);
 }finally{await pool.end();}
});
