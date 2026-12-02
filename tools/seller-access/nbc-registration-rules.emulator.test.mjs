import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from '@firebase/rules-unit-testing';
import {doc,getDoc,getDocs,collection,setDoc,updateDoc,deleteDoc,serverTimestamp,Timestamp} from 'firebase/firestore';
import {prepareCandidate} from './nbc-registration-rules.mjs';
const source=process.env.TEYZA_NBC_REVIEWED_RULES?fs.readFileSync(process.env.TEYZA_NBC_REVIEWED_RULES,'utf8'):fs.readFileSync(new URL('./nbc-reviewed-live.fixture.rules',import.meta.url),'utf8');
const rules=prepareCandidate(source);
let env;
const stamp=()=>serverTimestamp();
const account=uid=>({uid,category:'spaza',shopName:'Synthetic Market',ownerEmail:uid+'@example.test',phone:'0700000001',address:'Synthetic area',companyName:'',registrationNumber:'',approvalStatus:'pending',listingStatus:'not_listed',createdAt:stamp(),updatedAt:stamp()});
const product=uid=>({ownerUid:uid,name:'Synthetic bread',category:'Groceries',description:'',priceCents:1800,stockQty:10,status:'draft',createdAt:stamp(),updatedAt:stamp()});
const db=(uid,claims={})=>env.authenticatedContext(uid,{email:uid+'@example.test',email_verified:true,...claims}).firestore();
const privatePaths=['teyzaNbcConsultants/nbc1','teyzaNbcConsultants/another','teyzaNbcControl/manualSenders','teyzaNbcAllocationAudit/audit1','teyzaAdminProvisionedUsers/nbc1','teyzaAdminIdleSessions/nbc1','teyzaBusinessProspects/prospect1','teyzaNbcWhatsAppLinks/link1','teyzaNbcRegistrationInvites/'+ 'a'.repeat(64)];
before(async()=>{
 if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Use isolated Firestore emulator only.');
 env=await initializeTestEnvironment({projectId:'demo-teyza-seller-access',firestore:{rules}});
 await env.withSecurityRulesDisabled(async ctx=>{
  const d=ctx.firestore();
  for(const uid of ['nbc1','seller1']){
   await setDoc(doc(d,'teyzaSellerAccounts',uid),{...account(uid),createdAt:Timestamp.fromMillis(1000),updatedAt:Timestamp.fromMillis(1000)});
   await setDoc(doc(d,'teyzaDraftProducts',uid,'items','bread'),{...product(uid),createdAt:Timestamp.fromMillis(1000),updatedAt:Timestamp.fromMillis(1000)});
  }
  for(const p of privatePaths)await setDoc(doc(d,p),{synthetic:true});
 });
});
after(async()=>env?.cleanup());
test('NBC cannot register a seller account, even if verified',async()=>{
 await assertFails(setDoc(doc(db('nbc-new',{teyzaNbcOnboarding:true}),'teyzaSellerAccounts','nbc-new'),account('nbc-new')));
});
test('NBC cannot read, edit or delete own or other seller records and drafts',async()=>{
 const own=db('nbc1',{teyzaNbcOnboarding:true});
 for(const uid of ['nbc1','seller1']){
  await assertFails(getDoc(doc(own,'teyzaSellerAccounts',uid)));
  await assertFails(updateDoc(doc(own,'teyzaSellerAccounts',uid),{shopName:'Changed',updatedAt:stamp()}));
  await assertFails(getDocs(collection(own,'teyzaDraftProducts',uid,'items')));
  await assertFails(getDoc(doc(own,'teyzaDraftProducts',uid,'items','bread')));
  await assertFails(setDoc(doc(own,'teyzaDraftProducts',uid,'items','new'),product(uid)));
  await assertFails(updateDoc(doc(own,'teyzaDraftProducts',uid,'items','bread'),{stockQty:3,updatedAt:stamp()}));
  await assertFails(deleteDoc(doc(own,'teyzaDraftProducts',uid,'items','bread')));
 }
});
test('NBC records, audit and sender control remain server only for all clients',async()=>{
 for(const client of [db('nbc1',{teyzaNbcOnboarding:true}),db('seller1'),db('admin',{teyzaAdmin:true}),env.unauthenticatedContext().firestore()]){
  for(const p of privatePaths){
   await assertFails(getDoc(doc(client,p)));await assertFails(setDoc(doc(client,p),{synthetic:false}));
  }
  await assertFails(getDocs(collection(client,'teyzaNbcConsultants')));
 }
});
test('Ordinary seller behavior is preserved, including pending account and owner draft operations',async()=>{
 const uid='ordinary1',own=db(uid);
 await assertSucceeds(setDoc(doc(own,'teyzaSellerAccounts',uid),account(uid)));
 const a=doc(own,'teyzaSellerAccounts',uid);
 assert((await assertSucceeds(getDoc(a))).exists());
 await assertSucceeds(updateDoc(a,{shopName:'Updated Market',updatedAt:stamp()}));
 await assertFails(updateDoc(a,{approvalStatus:'approved',updatedAt:stamp()}));
 await assertFails(updateDoc(a,{businessListingCredit:{status:'approved',valueCents:118800},updatedAt:stamp()}));
 await assertFails(updateDoc(a,{nbcRegistrationInviteId:'a'.repeat(64),updatedAt:stamp()}));
 await assertFails(setDoc(doc(db('forged-seller'),'teyzaSellerAccounts','forged-seller'),{...account('forged-seller'),businessListingCredit:{status:'approved'}}));
 const b=doc(own,'teyzaDraftProducts',uid,'items','bread');
 await assertSucceeds(setDoc(b,product(uid)));
 await assertSucceeds(getDoc(b));
 await assertSucceeds(updateDoc(b,{stockQty:5,updatedAt:stamp()}));
 await assertSucceeds(deleteDoc(b));
 await assertFails(getDoc(doc(own,'teyzaSellerAccounts','seller1')));
 await assertFails(getDocs(collection(own,'teyzaSellerAccounts')));
});
test('Existing legacy acquisition claim behavior is unchanged by this narrowly scoped new-role guard',async()=>{
 const uid='legacy1',own=db(uid,{teyzaAcquisitionAdmin:true});
 await assertSucceeds(setDoc(doc(own,'teyzaSellerAccounts',uid),account(uid)));
});
