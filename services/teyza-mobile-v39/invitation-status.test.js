'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const I=require('./nbc-registration-invite'),S=require('./invitation-status');
const target={name:'Synthetic Grocery',address:'10 Test Street',province:'KwaZulu-Natal',placeId:'synthetic-place'};
const now=Date.UTC(2026,11,3,8),uid='consultant_1',key='a'.repeat(64),identity=I.identity(target.name,target.address,target.province);
const issued={source:'direct_owner_invitation',state:'issued',identity,province:target.province,consultantUid:uid,consultantName:'Synthetic NBC',issuedAt:now-60000,expiresAt:now+60000,reporting:I.reporting({...target,area:'KwaMashu',category:'retail'},'Synthetic NBC'),directChannels:{whatsapp:{preparedAt:now-60000,sender:'+27820000001'}}};
const viewer={uid,manualSenderEnabled:true,manualSender:'+27820000001'};
function fixture(records={}){
 const db={doc:path=>({path}),collection:path=>({where:(field,op,value)=>({limit:n=>({path,field,value,n})})})};
 const tx={get:async q=>{if(q.field){return {docs:Object.entries(records).filter(([k,v])=>k.startsWith(q.path+'/')&&v[q.field]===q.value).slice(0,q.n).map(([k,v])=>({id:k.split('/').pop(),data:()=>v}))};}const v=records[q.path];return {exists:!!v,data:()=>v};}};
 return {db,tx,target,now,viewer};
}
const lock=I.ROOT+'/direct_'+identity,record=I.ROOT+'/'+key;
test('Preparing does not count as sending; only the original consultant can record a prepared send',()=>{
 const result=S.invitationState(issued,now,viewer);
 assert.equal(result.state,'prepared');assert.equal(result.whatsappSent,false);assert.equal(result.canConfirmWhatsApp,true);
 assert.equal(S.invitationState(issued,now,{...viewer,uid:'another'}).canConfirmWhatsApp,false);
 const sent={...issued,directChannels:{whatsapp:{...issued.directChannels.whatsapp,sentAt:now-1000,sentByName:'Synthetic NBC',evidenceStatus:'staff_confirmed_unverified_delivery'}}};
 const v=S.invitationState(sent,now,viewer);assert.equal(v.whatsappSent,true);assert.equal(v.canConfirmWhatsApp,false);assert.deepEqual(v.whatsappSend,{sentAt:now-1000,sentByName:'Synthetic NBC'});
 assert.equal(S.invitationState({...issued,directChannels:{whatsapp:{sentAt:now-1000}}},now,viewer).whatsappSent,false);
});
test('Lookup distinguishes claimed registration from outreach; reports signup time and area without exposing raw claim or seller UID',async()=>{
 const inv={...issued,state:'claimed',sellerUid:'seller_1',claimedAt:now-500};
 const result=await S.lookup(fixture({[lock]:{inviteId:key},[record]:inv,'teyzaSellerAccounts/seller_1':{uid:'seller_1',shopName:target.name,address:target.address,createdAt:new Date(now-2000),approvalStatus:'pending',category:'retail',nbcRegistrationInviteId:key},'teyzaShopLocations/seller_1':{ownerUid:'seller_1',address:target.address,province:target.province,area:'KwaMashu'}}));
 assert.equal(result.state,'onboarded');assert.equal(result.signupAt,now-2000);assert.equal(result.claimAt,now-500);assert.equal(result.registeredReporting.area,'KwaMashu');assert.equal(result.invitedByName,'Synthetic NBC');assert.equal(result.whatsappSent,false);
 assert(!JSON.stringify(result).includes('seller_1'));assert(!JSON.stringify(result).includes(key));
});
test('An unrelated seller and invalid lock do not produce a false onboarded status',async()=>{
 const unrelated={'teyzaSellerAccounts/seller_2':{uid:'seller_2',shopName:target.name,address:target.address,createdAt:now,category:'retail'},'teyzaShopLocations/seller_2':{ownerUid:'seller_2',address:target.address,province:'Gauteng'}};
 assert.equal((await S.lookup(fixture(unrelated))).state,'not_contacted');
 assert.equal((await S.lookup(fixture({...unrelated,[lock]:{inviteId:key}}))).state,'review');
});


test('Recorded first introduction survives refresh and identifies registration without a voucher, while a prepared introduction never counts as sent',async()=>{
 const introKey=I.ROOT+'/'+I.introductionId(identity,'whatsapp');
 const intro={source:'direct_listing_introduction',identity,province:target.province,channel:'whatsapp',state:'prepared',consultantUid:uid,reporting:issued.reporting};
 const sent={...intro,state:'sent',sentAt:now-2000,sentByName:'Synthetic NBC',evidenceStatus:'staff_confirmed_unverified_delivery'};
 assert.equal((await S.lookup(fixture({[introKey]:intro}))).whatsappSent,false);
 const first=await S.lookup(fixture({[introKey]:sent}));assert.equal(first.whatsappSent,true);assert.equal(first.registrationStatus,'not_registered');assert.equal(first.whatsappIntroduction.sentAt,now-2000);assert.equal(first.whatsappVoucherSend,null);
 const account={uid:'seller_3',shopName:target.name,address:target.address,approvalStatus:'pending',createdAt:now-1000,category:'retail'};
 const location={ownerUid:'seller_3',address:target.address,province:target.province,area:'KwaMashu'};
 const rows={[introKey]:sent,'teyzaSellerAccounts/seller_3':account,'teyzaShopLocations/seller_3':location};
 const pending=await S.lookup(fixture(rows));assert.equal(pending.whatsappSent,true);assert.equal(pending.registrationStatus,'registered_pending');assert.equal(pending.claimAt,null);
 const approved=await S.lookup(fixture({...rows,'teyzaSellerAccounts/seller_3':{...account,approvalStatus:'approved'}}));assert.equal(approved.registrationStatus,'approved');assert.equal(approved.whatsappSent,true);assert.equal(approved.claimAt,null);assert(!JSON.stringify(approved).includes('seller_3'));
 const voucher={...issued,directChannels:{whatsapp:{...issued.directChannels.whatsapp,sentAt:now-1000,sentByName:'Synthetic NBC',evidenceStatus:'staff_confirmed_unverified_delivery'}}};
 const both=await S.lookup(fixture({...rows,[lock]:{inviteId:key},[record]:voucher}));
 assert.equal(both.whatsappIntroduction.sentAt,now-2000);assert.equal(both.whatsappVoucherSend.sentAt,now-1000);
});
