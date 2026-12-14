'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createSellerBankIntake}=require('./seller-bank-intake-proof.cjs');
const {createSellerReview}=require('./seller-bank-review-proof.cjs');
const {createMerchantGateway,ROUTE}=require('./production-card-merchant-gateway-v2.cjs');
const {createAdminAdStudio}=require('./admin-ad-studio-public-profile.cjs');
const reg='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',request='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb',policy='cccccccc-cccc-4ccc-cccc-cccccccccccc';
const identity={firebaseUid:'fixture-owner',providerId:'google.com',providerSubject:'fixture',email:'owner@example.invalid',emailVerified:true};
const key=Buffer.alloc(32,1),secret='sk_live_'+'a'.repeat(32);
test('proof is required, bound to authenticated owner and sealed before storage; independent reviewer decrypts the exact document',async()=>{
 const jpeg=Buffer.alloc(256,5);jpeg[0]=255;jpeg[1]=216;jpeg[2]=255;jpeg[254]=255;jpeg[255]=217;
 const fixture=Buffer.from(jpeg),data={registrationId:reg,requestId:request,bankCode:'123',accountNumber:'123456789',accountHolder:'Fixture Owner',accountType:'business',consent:true,policyId:policy,termsAccepted:true};
 let stored=null,scanned=0,approved=0;
 const result=x=>({rows:[{response:{status:200,result:x}}]});
 const intake=createSellerBankIntake({key,secret,enabled:true,scan:async(raw,mime)=>{assert.equal(mime,'image/jpeg');assert.deepEqual(raw,fixture);scanned++;return Buffer.from(raw);},
  fetchImpl:async(url,opts)=>{assert.match(url,/\/bank\?/);assert.equal(opts.method,undefined);return {ok:true,json:async()=>({status:true,data:[{active:true,currency:'ZAR',code:'123',name:'Fixture bank'}]})};},
  db:{query:async(sql,args)=>{
   if(sql.includes('shopper_card_bank_status'))return result({registrationId:reg,bankStatus:'not_submitted'});
   if(sql.includes('seller_bank_policy'))return result({registrationId:reg,policy:{id:policy}});
   if(sql.includes('seller_bank_submit_with_proof')){assert.equal(args[4],reg);assert.equal(args[5],request);stored={sealedProof:Buffer.from(args[11]).toString('base64'),proofFingerprint:args[12]};return result({registrationId:reg,bankStatus:'pending_review',proofSubmitted:true});}
   assert.fail('Unexpected SQL');
  }}});
 await assert.rejects(()=>intake.submit(identity,data));assert.equal(stored,null);
 await intake.proofBegin(identity,{registrationId:reg,requestId:request,size:fixture.length});
 await assert.rejects(()=>intake.proofChunk({...identity,firebaseUid:'different'},{requestId:request,index:0,base64:fixture.toString('base64')}));
 await intake.proofChunk(identity,{requestId:request,index:0,base64:fixture.toString('base64')});
 const submission=await intake.submit(identity,data);assert.equal(submission.proofSubmitted,true);assert.equal(scanned,1);
 assert.notDeepEqual(Buffer.from(stored.sealedProof,'base64'),fixture);
 const reviewer=createSellerReview({key,fingerprintKey:Buffer.alloc(32,2),secret,providerWritesEnabled:false,
  fetchImpl:async()=>assert.fail('No provider operations'),
  db:{query:async(sql,args)=>{
   if(sql.includes('seller_bank_proof_read'))return {rows:[{r:{status:200,result:{registrationId:reg,requestId:request,...stored,approved:false}}}]};
   if(sql.includes('seller_bank_proof_approve')){assert.equal(args[2],stored.proofFingerprint);approved++;return {rows:[{r:true}]};}
   assert.fail('Unexpected SQL');
  }}});
 const view=await reviewer.handle(Buffer.alloc(32,3),{action:'proof_read',id:request});assert.deepEqual(Buffer.from(view.imageBase64,'base64'),fixture);
 await reviewer.handle(Buffer.alloc(32,3),{action:'proof_approve',id:request,proofFingerprint:view.proofFingerprint,confirm:true});assert.equal(approved,1);
});
test('restored chat uses authenticated identity, does not require selling checkout, rejects unverified directory ID',async()=>{
 const calls=[];const gateway=createMerchantGateway({db:{query:async(sql,args)=>{calls.push([sql,args]);return {rows:[{response:{status:200,result:{threadId:request}}}]};}},verify:async()=>identity,enabled:true,cardEnabled:true});
 async function call(action,data){const raw=Buffer.from(JSON.stringify({action,data}));return gateway({url:ROUTE,method:'POST',headers:{authorization:'Bearer '+'a'.repeat(24),'content-type':'application/json','content-length':String(raw.length)},readBytes:async()=>raw});}
 assert.equal((await call('chat_open',{shopId:reg})).status,200);assert.match(calls[0][0],/listing_chat/);
 assert.equal(calls[0][1][0],identity.firebaseUid);assert.equal((await call('chat_open',{shopId:'directory-only'})).status,400);
 assert.equal((await call('chat_send',{threadId:request,message:'Hi',messageId:'one',asOwner:true})).status,400);
});
test('Admin profile publication requires full admin scope and explicit owner authorization',async()=>{
 const calls=[];const handle=createAdminAdStudio({db:{query:async(sql,args)=>{calls.push(sql);return sql.includes('admin_ad_upload_allowed')?{rows:[{allowed:true}]}:{rows:[{response:{status:200,result:{state:'published'}}}]};}},scan:async()=>assert.fail('No image upload')});
 const d={action:'profile-about',business:reg,about:'Local business',note:'Owner permission recorded',confirmed:true};
 await assert.rejects(()=>handle({role:'nbc',scope:'limited'},'a'.repeat(64),d));
 await assert.rejects(()=>handle({role:'admin',scope:'full'},'a'.repeat(64),{...d,confirmed:false}));
 assert.equal((await handle({role:'admin',scope:'full'},'a'.repeat(64),d)).state,'published');
 assert.equal(calls.filter(x=>x.includes('admin_public_about')).length,1);
});
