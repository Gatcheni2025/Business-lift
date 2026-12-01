'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const W=require('./nbc-whatsapp-inbox'),{extractSupportTexts}=require('./whatsapp-pilot-routing');
class DB{
 constructor(seed){this.rows=new Map(Object.entries(structuredClone(seed)));this.writes=0;}
 doc(path){const db=this;return {path,id:path.split('/').pop(),get:async()=>db.snap(path),set:async value=>{db.rows.set(path,structuredClone(value));db.writes++;}};}
 snap(path){const value=this.rows.get(path);return {exists:value!==undefined,id:path.split('/').pop(),data:()=>structuredClone(value),ref:this.doc(path)};}
 collection(path){
  const db=this,filters=[];let max=Infinity,after=null,sort=['__name__'];
  const q={where:(k,op,v)=>{assert.equal(op,'==');filters.push([k,v]);return q;},orderBy:(...args)=>{sort=args;return q;},limit:n=>{max=n;return q;},startAfter:v=>{after=v;return q;},
   get:async()=>{let rows=[...db.rows].filter(([p,v])=>p.startsWith(path+'/')&&!p.slice(path.length+1).includes('/')&&filters.every(([k,x])=>v[k]===x)&&(!after||p.split('/').pop()>after));
    rows.sort((a,b)=>(sort[1]==='desc'?-1:1)*(sort[0]==='__name__'?a[0].localeCompare(b[0]):(a[1][sort[0]]||0)-(b[1][sort[0]]||0)));return {docs:rows.slice(0,max).map(([p])=>db.snap(p))};}};
  return q;
 }
 async runTransaction(fn){
  let wrote=false;const writes=[];
  const result=await fn({get:async ref=>{assert(!wrote,'Read before writes');return ref.get();},set:(ref,v)=>{wrote=true;writes.push(()=>ref.set(v));},update:(ref,v)=>{wrote=true;writes.push(async()=>{assert(this.rows.has(ref.path));await ref.set({...this.rows.get(ref.path),...v});});}});
  for(const write of writes)await write();return result;
 }
}

const CONTROL='teyzaNbcControl/whatsappInbox',P='teyzaBusinessProspects/',T='teyzaNbcWhatsAppThreads/',O='teyzaNbcWhatsAppOutbox/';
const NUMBER_ID='1234567890123',DAY=86400000,PHONE1='+27000000001',PHONE2='+27000000002';
const staff=uid=>({uid,teyzaAcquisitionAdmin:true}),admin={uid:'admin1',teyzaAdmin:true};
const current=uid=>({uid,emailVerified:true,disabled:false,customClaims:uid==='admin1'?{teyzaAdmin:true}:{teyzaAcquisitionAdmin:true}});
const prospect=(name,province,assignedTo,phone)=>({name,province,assignedTo,phone,email:'',stage:'identified',revision:0,permissions:{whatsapp:{granted:true}}});
const profile=(uid,province)=>({uid,displayName:uid,active:true,provinces:[province]});
const reject=(p,status)=>assert.rejects(p,e=>e.status===status);
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
function fixture({sendFails=false,extra={}}={}){
 let now=1796101200000;
 const users=new Map(['a1','a2','b1','admin1'].map(uid=>[uid,current(uid)])),sent=[];
 const db=new DB({[CONTROL]:{enabled:true,enabledAt:now-60000,centralNumber:W.NUMBER,phoneNumberId:NUMBER_ID,prospectIds:['p1','p2'],consultantUids:['a1','a2','b1']},
  [P+'p1']:prospect('Synthetic KZN Shop','KwaZulu-Natal','b1',PHONE1),[P+'p2']:prospect('Synthetic Gauteng Shop','Gauteng','a1',PHONE2),
  'teyzaNbcConsultants/a1':profile('a1','Gauteng'),'teyzaNbcConsultants/a2':profile('a2','Gauteng'),'teyzaNbcConsultants/b1':profile('b1','KwaZulu-Natal'),...extra});
 const wa=W.createNbcWhatsAppInbox({db,clock:()=>now,getAuthUser:async uid=>users.get(uid)||null,getPhoneNumberId:()=>NUMBER_ID,getToken:()=> 'synthetic-token-never-live-123456',
  send:async(url,options)=>{sent.push({url,body:JSON.parse(options.body)});if(sendFails)throw Error('synthetic timeout');return {ok:true,json:async()=>({messages:[{id:'wamid.out_'+sent.length}]})};}});
 const payload=(messages=[],statuses=[],numberId=NUMBER_ID)=>({object:'whatsapp_business_account',entry:[{changes:[{field:'messages',value:{metadata:{phone_number_id:numberId},messages,statuses}}]}]});
 const inbound=(body,{from=PHONE1,id='wamid.in_1',numberId=NUMBER_ID,at=now}={})=>wa.routeSignedPayload(payload([{id,from:from.slice(1),timestamp:String(Math.floor(at/1000)),type:'text',text:{body}}],[],numberId));
 const link=async(id='p1',actor=staff('b1'))=>{const result=await wa.execute(actor,'ops_acquisition_nbc_wa_link',{id,revision:db.rows.get(P+id).revision,confirmed:true});return new URL(result.url).searchParams.get('text');};
 const thread=(id='p1',actor=staff('b1'))=>wa.execute(actor,'ops_acquisition_nbc_wa_thread',{id});
 const reply=async(id='p1',actor=staff('b1'),message='I can assist with registration.',requestId='req1')=>wa.execute(actor,'ops_acquisition_nbc_wa_reply',{id,revision:(await thread(id,actor)).revision,requestId,message,confirmed:true});
 return {db,wa,users,sent,payload,inbound,link,thread,reply,advance:ms=>{now+=ms;},now:()=>now,job:()=>[...db.rows.keys()].filter(p=>p.startsWith(O)).at(-1)?.slice(O.length)};
}
test('Pilot disabled by default and no handoff outside authorised prospect/consultant scope',async()=>{
 const f=fixture();
 f.db.rows.set(CONTROL,{enabled:false});
 assert.equal((await f.wa.execute(admin,'ops_acquisition_nbc_wa_list')).enabled,false);
 await reject(f.link(),403);await f.inbound('Hello');assert.equal(f.db.writes,0);
 f.db.rows.set(CONTROL,{enabled:true,enabledAt:f.now()-1000,centralNumber:W.NUMBER,phoneNumberId:NUMBER_ID,prospectIds:['p1'],consultantUids:['b1']});
 await reject(f.link('p2',staff('a1')),403);
 await reject(f.wa.execute({uid:'shopper'},'ops_acquisition_nbc_wa_list'),403);
});
test('Reference is replaceable, expires, is not stored in plaintext and must match sender and sender-number ID',async()=>{
 const f=fixture(),first=await f.link(),second=await f.link();
 assert.notEqual(first,second);
 assert(!JSON.stringify([...f.db.rows]).includes(second.split(' ').at(-1)));
 await f.inbound(first);await f.inbound(second,{from:PHONE2,id:'wamid.wrong_phone'});await f.inbound(second,{numberId:'777777777777',id:'wamid.wrong_number'});
 assert.equal(f.db.rows.get(T+'p1'),undefined);
 await f.inbound(second,{id:'wamid.valid'});
 await f.inbound(second,{id:'wamid.valid'});
 assert.equal(f.db.rows.get(T+'p1').unread,1);
 assert.equal(f.db.rows.get(P+'p1').response,'needs_help');
 assert.equal((await f.thread()).messages.length,1);
 assert.equal((await f.wa.execute(staff('a1'),'ops_acquisition_nbc_wa_list')).items.length,0);
 await reject(f.thread('p1',staff('a1')),403);
 assert.equal((await f.wa.execute(admin,'ops_acquisition_nbc_wa_list')).items.length,1);
 assert.equal([...f.db.rows.values()].filter(v=>v.metric==='whatsappInbound').length,1);
 assert(!JSON.stringify([...f.db.rows]).includes(second.split(' ').at(-1)));
 const g=fixture(),expired=await g.link();g.advance(7*DAY+1000);await g.inbound(expired);
 assert.equal(g.db.rows.get(T+'p1'),undefined);
});
test('Unknown reference, ambiguous phone, registered owner and suppressed business are not linked',async()=>{
 const f=fixture();await f.inbound('Hello from unknown prospect');
 await f.inbound('TEYZA NBC '+ 'a'.repeat(48),{id:'wamid.unknown'});
 assert.equal(f.db.rows.get(T+'p1'),undefined);
 f.db.rows.set(P+'duplicate',prospect('Duplicate','Gauteng','a1',PHONE1));await reject(f.link(),409);
 f.db.rows.delete(P+'duplicate');f.db.rows.set('teyzaSellerAccounts/seller1',{phone:PHONE1,uid:'seller1'});await reject(f.link(),409);
 f.db.rows.delete('teyzaSellerAccounts/seller1');f.db.rows.set('teyzaBusinessContactSuppression/phone:'+sha(PHONE1),{recordedAt:f.now()});await reject(f.link(),409);
});
test('A legacy seller transcript never retains a personalised NBC reference',()=>{
 const f=fixture();
 const p=f.payload([{id:'wamid.ref',from:PHONE1.slice(1),timestamp:String(f.now()/1000),type:'text',text:{body:'TEYZA NBC '+ 'a'.repeat(48)}}]);
 assert.deepEqual(extractSupportTexts(p,NUMBER_ID),[]);
});
test('Explicit queued reply, one provider send, delivery receipt and separately attributed activity',async()=>{
 const f=fixture();await f.inbound(await f.link());
 await reject(f.reply('p1',staff('b1'),'Pay at https://example.test'),422);
 const queued=await f.reply();assert.equal(queued.status,'queued');assert.equal(f.sent.length,0);
 assert.equal([...f.db.rows.values()].filter(v=>v.metric==='whatsappAccepted').length,0);
 const job=f.job();
 // Meta may deliver a callback before the worker stores provider acceptance.
 await f.wa.routeSignedPayload(f.payload([],[{id:'wamid.out_1',status:'delivered',timestamp:String(f.now()/1000)}]));
 await f.wa.process(job);await f.wa.process(job);
 assert.equal(f.sent.length,1);assert.equal(f.sent[0].body.to,PHONE1.slice(1));
 assert.equal(f.sent[0].body.type,'text');
 const t=await f.thread();assert.equal(t.status,'waiting_for_owner');
 assert.equal(t.messages.find(m=>m.direction==='outbound').status,'accepted');
 assert.equal(t.messages.find(m=>m.direction==='outbound').deliveryStatus,'delivered');
 assert.equal([...f.db.rows.values()].filter(v=>v.metric==='whatsappAccepted'&&v.actorUid==='b1').length,1);
 await f.inbound('Thank you, please help with the next step.',{id:'wamid.followup'});assert.equal((await f.thread()).status,'open');
});
test('STOP cancels a pending send and suppresses future communication',async()=>{
 const f=fixture();await f.inbound(await f.link());await f.reply();
 await f.inbound('STOP',{id:'wamid.stop'});
 await f.wa.process(f.job());
 assert.equal(f.sent.length,0);assert.equal(f.db.rows.get(P+'p1').optedOut,true);
 assert(f.db.rows.has('teyzaBusinessContactSuppression/phone:'+sha(PHONE1)));
 assert.equal((await f.thread()).canReply,false);assert.equal((await f.thread()).status,'opted_out');
 await reject(f.reply('p1',staff('b1'),'Another message','req2'),409);
 const count=(await f.thread()).messages.length;await f.inbound('Hello',{id:'wamid.after_stop'});assert.equal((await f.thread()).messages.length,count);
});
test('Assignment transfer cancels former consultant queued reply and changes inbox access immediately',async()=>{
 const f=fixture();await f.inbound(await f.link('p2',staff('a1')),{from:PHONE2});
 await f.reply('p2',staff('a1'));
 f.db.rows.set(P+'p2',{...f.db.rows.get(P+'p2'),assignedTo:'a2',revision:2});
 await reject(f.thread('p2',staff('a1')),403);
 assert.equal((await f.thread('p2',staff('a2'))).assignedTo,'a2');
 await f.wa.process(f.job());assert.equal(f.sent.length,0);
 assert.equal((await f.thread('p2',staff('a2'))).canReply,true);
});
test('No freeform service reply outside 24 hours, and worker rechecks time after queueing',async()=>{
 const f=fixture();await f.inbound(await f.link());f.advance(DAY-1000);await f.reply();
 f.advance(2000);await f.wa.process(f.job());assert.equal(f.sent.length,0);
 assert.equal((await f.thread()).canReply,false);
 await reject(f.reply('p1',staff('b1'),'Too late','req2'),409);
 await f.inbound('I need some further help',{id:'wamid.newwindow'});
 assert.equal((await f.thread()).canReply,true);
});
test('Uncertain provider outcome requires manual review and is not retried',async()=>{
 const f=fixture({sendFails:true});await f.inbound(await f.link());await f.reply();
 await f.wa.process(f.job());await f.wa.process(f.job());assert.equal(f.sent.length,1);
 const t=await f.thread();assert.equal(t.replyReviewRequired,true);assert.equal(t.canReply,false);
 assert.equal(t.messages.find(m=>m.direction==='outbound').status,'review_required');
 await f.inbound('Still need help',{id:'wamid.newmessage'});assert.equal((await f.thread()).canReply,false);
 assert.equal([...f.db.rows.values()].filter(v=>v.metric==='whatsappAccepted').length,0);
});

test('Four-province pilot isolates each consultant inbox and attributes replies to the correct owner',async()=>{
 const participants=[
  {id:'p1',uid:'b1',province:'KwaZulu-Natal',phone:PHONE1},
  {id:'p2',uid:'a1',province:'Gauteng',phone:PHONE2},
  {id:'p3',uid:'c1',province:'Western Cape',phone:'+27000000003'},
  {id:'p4',uid:'d1',province:'Eastern Cape',phone:'+27000000004'}
 ];
 const f=fixture();
 f.db.rows.set(CONTROL,{...f.db.rows.get(CONTROL),prospectIds:participants.map(p=>p.id),consultantUids:participants.map(p=>p.uid)});
 for(const p of participants){
  f.users.set(p.uid,current(p.uid));
  f.db.rows.set('teyzaNbcConsultants/'+p.uid,profile(p.uid,p.province));
  f.db.rows.set(P+p.id,prospect('Synthetic '+p.province+' Shop',p.province,p.uid,p.phone));
 }
 for(const p of participants){
  await f.inbound(await f.link(p.id,staff(p.uid)),{from:p.phone,id:'wamid.in_'+p.id});
 }
 for(const p of participants){
  const own=await f.wa.execute(staff(p.uid),'ops_acquisition_nbc_wa_list');
  assert.deepEqual(own.items.map(v=>v.id),[p.id]);
  assert.equal((await f.thread(p.id,staff(p.uid))).assignedTo,p.uid);
  for(const other of participants.filter(v=>v.uid!==p.uid)){
   await reject(f.thread(other.id,staff(p.uid)),403);
   await reject(f.link(other.id,staff(p.uid)),403);
   await reject(f.wa.execute(staff(p.uid),'ops_acquisition_nbc_wa_reply',{id:other.id,revision:(await f.thread(other.id,admin)).revision,requestId:'forged_'+p.id+'_'+other.id,message:'Synthetic unauthorised reply',confirmed:true}),403);
  }
 }
 assert.deepEqual((await f.wa.execute(admin,'ops_acquisition_nbc_wa_list')).items.map(v=>v.id).sort(),participants.map(p=>p.id).sort());
 assert.equal((await f.wa.execute(staff('a2'),'ops_acquisition_nbc_wa_list')).enabled,false);
 await reject(f.thread('p2',staff('a2')),403);
 for(const p of participants){
  assert.equal((await f.reply(p.id,staff(p.uid),'Synthetic registration assistance','reply_'+p.id)).status,'queued');
  const job=f.job();
  await f.wa.process(job);
  await f.wa.process(job);
  const sent=f.sent.at(-1);
  assert.equal(sent.body.to,p.phone.slice(1));
  const t=await f.thread(p.id,staff(p.uid));
  assert.equal(t.messages.find(m=>m.direction==='outbound').actorUid,p.uid);
  assert.equal(t.messages.find(m=>m.direction==='outbound').status,'accepted');
  assert.equal([...f.db.rows.values()].filter(v=>v.metric==='whatsappAccepted'&&v.actorUid===p.uid).length,1);
 }
 assert.equal(f.sent.length,4);
});

function introSettings(now,extra={}){
 return {enabled:true,templateName:W.INTRO_NAME,language:'en',approvalStatus:'APPROVED',category:'MARKETING',headerFormat:'IMAGE',body:W.INTRO_BODY,buttons:W.INTRO_BUTTONS,reviewedAt:now-1000,dailyLimit:4,estimatedUnitCents:100,dailyBudgetCents:400,media:Object.fromEntries(['spaza','retail','wholesale','food','salon','service','manufacturer','other'].map((v,i)=>[v,{mediaId:String(100000+i),artworkId:'teyza-benefits-'+v+'-v1.png',sha256:'a'.repeat(64),verifiedAt:now-1000,expiresAt:now+DAY}])),...extra};
}
function centralFixture(opts={}){
 const f=fixture(opts);
 f.db.rows.set(CONTROL,{...f.db.rows.get(CONTROL),introduction:introSettings(f.now())});
 for(const id of ['p1','p2'])f.db.rows.set(P+id,{...f.db.rows.get(P+id),category:'spaza',historyVersion:1});
 f.consent=(id='p1',actor=staff('b1'))=>f.wa.execute(actor,'ops_acquisition_nbc_wa_intro_consent',{id,revision:f.db.rows.get(P+id).revision,confirmed:true,note:'Synthetic explicit owner opt-in for official Teyza introduction'});
 f.preview=(id='p1',actor=staff('b1'))=>f.wa.execute(actor,'ops_acquisition_nbc_wa_intro_preview',{id,revision:f.db.rows.get(P+id).revision});
 f.queue=async(id='p1',actor=staff('b1'))=>{const d=await f.preview(id,actor);return f.wa.execute(actor,'ops_acquisition_nbc_wa_intro_send',{id,revision:f.db.rows.get(P+id).revision,reviewHash:d.reviewHash,confirmed:true});};
 return f;
}
test('Four central Meta image introductions use one number, correct category artwork and individual employee attribution',async()=>{
 const f=centralFixture();
 const participants=[{id:'p1',uid:'b1',province:'KwaZulu-Natal',phone:PHONE1,category:'spaza'},{id:'p2',uid:'a1',province:'Gauteng',phone:PHONE2,category:'wholesale'},{id:'p3',uid:'c1',province:'Western Cape',phone:'+27000000003',category:'salon'},{id:'p4',uid:'d1',province:'Eastern Cape',phone:'+27000000004',category:'food'}];
 f.db.rows.set(CONTROL,{...f.db.rows.get(CONTROL),prospectIds:participants.map(x=>x.id),consultantUids:participants.map(x=>x.uid)});
 for(const p of participants){
  f.users.set(p.uid,current(p.uid));f.db.rows.set('teyzaNbcConsultants/'+p.uid,profile(p.uid,p.province));
  f.db.rows.set(P+p.id,{...prospect('Synthetic '+p.category,p.province,p.uid,p.phone),category:p.category,historyVersion:1});
 }
 for(const p of participants){
  const actor=staff(p.uid),other=staff(participants.find(x=>x.uid!==p.uid).uid);
  await reject(f.preview(p.id,actor),409);await reject(f.consent(p.id,other),403);await reject(f.consent(p.id,admin),403);
  await f.consent(p.id,actor);
  const d=await f.preview(p.id,actor);assert.equal(d.artworkId,'teyza-benefits-'+p.category+'-v1.png');
  assert.equal(d.recipient,p.phone);assert.equal(d.budget.canReserve,true);
  await reject(f.wa.execute(actor,'ops_acquisition_nbc_wa_intro_send',{id:p.id,revision:f.db.rows.get(P+p.id).revision,reviewHash:'0'.repeat(64),confirmed:true}),422);
  assert.equal((await f.queue(p.id,actor)).status,'queued');assert.equal((await f.thread(p.id,actor)).canReply,false);
  const job=f.job();await f.wa.process(job);await f.wa.process(job);
  const sent=f.sent.at(-1);assert(sent.url.endsWith('/'+NUMBER_ID+'/messages'));assert.equal(sent.body.type,'template');
  assert.equal(sent.body.to,p.phone.slice(1));assert.equal(sent.body.template.name,W.INTRO_NAME);
  assert.equal(sent.body.template.components[0].parameters[0].image.id,f.db.rows.get(CONTROL).introduction.media[p.category].mediaId);
  const log=f.db.rows.get(P+p.id).outbound.whatsapp_invitation;assert.equal(log.requestedBy,p.uid);assert.equal(log.status,'accepted');assert.equal(log.artworkId,d.artworkId);
  assert.equal((await f.thread(p.id,actor)).messages[0].actorUid,p.uid);assert.equal((await f.thread(p.id,actor)).canReply,false);
  await reject(f.queue(p.id,actor),409);await reject(f.thread(p.id,other),403);
  await f.wa.routeSignedPayload(f.payload([],[{id:log.providerId,status:'delivered',timestamp:String(f.now()/1000)}]));
  assert.equal((await f.thread(p.id,actor)).messages[0].deliveryStatus,'delivered');
  const incoming={id:'wamid.button_'+p.id,from:p.phone.slice(1),timestamp:String(f.now()/1000),type:'button',button:{payload:W.INTRO_PAYLOADS[0],text:'Help me register'}};
  await f.wa.routeSignedPayload(f.payload([incoming]));await f.wa.routeSignedPayload(f.payload([incoming]));
  const thread=await f.thread(p.id,actor);assert.equal(thread.canReply,true);assert.equal(thread.messages.filter(m=>m.direction==='inbound').length,1);
  assert.equal([...f.db.rows.values()].filter(v=>v.actorUid===p.uid&&v.metric==='whatsappAccepted').length,1);
  assert.equal([...f.db.rows.values()].filter(v=>v.actorUid===p.uid&&v.metric==='whatsappCentralIntroductions').length,1);
 }
 assert.equal(f.sent.length,4);
 const budget=[...f.db.rows.entries()].find(([k])=>k.startsWith('teyzaNbcIntroductionBudget/'))[1];
 assert.equal(budget.reservedCount,4);assert.equal(budget.reservedEstimatedCents,400);
 assert.equal((await f.wa.execute(admin,'ops_acquisition_nbc_wa_list')).items.length,4);
});
test('Central introduction refuses disabled template, missing consent, prior outreach, duplicate contact and budget overruns',async()=>{
 const f=centralFixture();await f.consent();
 const c=f.db.rows.get(CONTROL);
 f.db.rows.set(CONTROL,{...c,introduction:{...c.introduction,approvalStatus:'PENDING'}});await reject(f.preview(),409);
 f.db.rows.set(CONTROL,c);f.db.rows.set(P+'p1',{...f.db.rows.get(P+'p1'),contactedAt:f.now()});await reject(f.preview(),409);
 f.db.rows.set(P+'p1',{...f.db.rows.get(P+'p1'),contactedAt:null});
 f.db.rows.set(P+'duplicate',{...f.db.rows.get(P+'p1'),name:'Duplicate'});await reject(f.preview(),409);f.db.rows.delete(P+'duplicate');
 f.db.rows.set(CONTROL,{...c,introduction:{...c.introduction,dailyLimit:1,dailyBudgetCents:100}});
 await f.queue();await f.consent('p2',staff('a1'));assert.equal((await f.preview('p2',staff('a1'))).budget.canReserve,false);await reject(f.queue('p2',staff('a1')),409);
 assert.equal(f.sent.length,0);
});
test('Central introduction cancellation on STOP or changed consent; uncertain provider send never retried',async()=>{
 const f=centralFixture();await f.consent();await f.queue();
 await f.inbound('STOP',{id:'wamid.pre_send_stop'});await f.wa.process(f.job());assert.equal(f.sent.length,0);
 assert.equal(f.db.rows.get(P+'p1').optedOut,true);assert.equal(f.db.rows.get(P+'p1').outbound.whatsapp_invitation.status,'cancelled');
 const g=centralFixture({sendFails:true});await g.consent();await g.queue();const job=g.job();await g.wa.process(job);await g.wa.process(job);
 assert.equal(g.sent.length,1);assert.equal(g.db.rows.get(P+'p1').outbound.whatsapp_invitation.status,'review_required');assert.equal((await g.thread()).canReply,false);await reject(g.queue(),409);
 const h=centralFixture();await h.consent();await h.queue();h.db.rows.set(P+'p1',{...h.db.rows.get(P+'p1'),metaIntroductionConsent:null});await h.wa.process(h.job());assert.equal(h.sent.length,0);
});
test('Central quick-reply opt-out is scoped to the mapped contact and suppresses further assistance',async()=>{
 const f=centralFixture();await f.consent();await f.queue();await f.wa.process(f.job());
 const stop={id:'wamid.stop_button',from:PHONE1.slice(1),timestamp:String(f.now()/1000),type:'button',button:{payload:W.INTRO_PAYLOADS[1],text:'Stop messages'}};
 await f.wa.routeSignedPayload(f.payload([{...stop,from:PHONE2.slice(1)}]));assert.equal(f.db.rows.get(P+'p1').optedOut,undefined);
 await f.wa.routeSignedPayload(f.payload([stop]));await f.wa.routeSignedPayload(f.payload([stop]));
 assert.equal(f.db.rows.get(P+'p1').optedOut,true);assert.equal((await f.thread()).canReply,false);
 assert(f.db.rows.has('teyzaBusinessContactSuppression/phone:'+sha(PHONE1)));
});

test('Manual introduction handoff requires actual interest and independently recorded official-number assistance permission',async()=>{
 const f=fixture(),p=f.db.rows.get(P+'p1');
 f.db.rows.set(P+'p1',{...p,manualWhatsApp:{introduction:{sentAt:f.now()-2000,sentBy:'b1',sentSender:'+27000000009',recipient:PHONE1}},response:'needs_help'});
 assert(!(await f.wa.execute(staff('b1'),'ops_acquisition_nbc_wa_list')).handoffIds.includes('p1'));
 await reject(f.link(),409);
 f.db.rows.set(P+'p1',{...f.db.rows.get(P+'p1'),centralHandoffConsent:{granted:true,phoneHash:sha(PHONE2),recordedAt:f.now(),recordedBy:'b1'}});
 await reject(f.link(),409);
 f.db.rows.set(P+'p1',{...f.db.rows.get(P+'p1'),centralHandoffConsent:{granted:true,phoneHash:sha(PHONE1),recordedAt:f.now(),recordedBy:'b1'}});
 const link=await f.link();
 assert((await f.wa.execute(staff('b1'),'ops_acquisition_nbc_wa_list')).handoffIds.includes('p1'));
 assert.equal(f.sent.length,0);
 await f.inbound(link,{from:PHONE2,id:'wamid.wrong_manual_handoff'});assert(!f.db.rows.has(T+'p1'));
 await f.inbound(link,{from:PHONE1,id:'wamid.valid_manual_handoff'});assert.equal((await f.thread()).assignedTo,'b1');assert.equal((await f.thread()).canReply,true);
 await reject(f.thread('p1',staff('a1')),403);
 await f.inbound('STOP',{id:'wamid.manual_handoff_stop'});
 assert.equal(f.db.rows.get(P+'p1').centralHandoffConsent,null);assert.equal((await f.thread()).canReply,false);
});
