'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const W=require('./nbc-work-routing');
const now=1796101200000;
const admin={uid:'admin1',teyzaAdmin:true};
const staff=uid=>({uid,teyzaAcquisitionAdmin:true});
const current=uid=>({uid,emailVerified:true,disabled:false,customClaims:{teyzaAcquisitionAdmin:true}});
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
const province=(uid,p)=>({uid,active:true,provinces:[p],displayName:uid});
const prospect=(name,province,assignedTo='admin1')=>({name,province,assignedTo,revision:0,response:'interested',responseRecordedAt:now-1000,stage:'interested'});
function fixture(extra={}){
 const db=new DB({'teyzaNbcControl/workRouting':{enabled:true,enabledAt:now-100000},
 'teyzaNbcConsultants/a1':province('a1','Gauteng'),'teyzaNbcConsultants/a2':province('a2','Gauteng'),'teyzaNbcConsultants/b1':province('b1','KwaZulu-Natal'),...extra});
 const users=new Map(['a1','a2','b1'].map(uid=>[uid,current(uid)]));
 const work=W.createWorkRouting({db,clock:()=>now,getAuthUser:async uid=>users.get(uid)||null});
 return {db,users,work,item:(kind,id)=>db.rows.get('teyzaNbcWorkItems/'+W.taskId(kind,id))};
}
const reject=(p,status)=>assert.rejects(p,e=>e.status===status);
test('Disabled routing is read-only; existing provincial ownership retained; new enquiries rotate',async()=>{
 const f=fixture({'teyzaBusinessProspects/p1':prospect('Shop One','Gauteng'),'teyzaBusinessProspects/p2':prospect('Shop Two','Gauteng'),'teyzaBusinessProspects/p3':prospect('Shop Three','KwaZulu-Natal','b1')});
 f.db.rows.set('teyzaNbcControl/workRouting',{enabled:false});
 await f.work.reconcile('prospect','p1');assert.equal(f.db.writes,0);
 f.db.rows.set('teyzaNbcControl/workRouting',{enabled:true,enabledAt:now-100000});
 await f.work.reconcile('prospect','p1');await f.work.reconcile('prospect','p2');await f.work.reconcile('prospect','p3');
 assert.equal(f.item('prospect','p1').assignedTo,'a1');assert.equal(f.item('prospect','p2').assignedTo,'a2');assert.equal(f.item('prospect','p3').assignedTo,'b1');
 const writes=f.db.writes;await f.work.reconcile('prospect','p1');assert.equal(f.db.writes,writes);
 const mine=await f.work.execute(staff('a1'),'ops_acquisition_nbc_work');assert.deepEqual(mine.items.map(i=>i.title),['Shop One']);
 await reject(f.work.execute(staff('a1'),'ops_acquisition_nbc_route',{}),403);
});
test('Unverified or disabled employees are excluded and pending outreach is not reassigned',async()=>{
 const f=fixture({'teyzaBusinessProspects/p1':prospect('Shop One','Gauteng'),'teyzaBusinessProspects/p2':{...prospect('Shop Two','KwaZulu-Natal'),outbound:{email:{status:'sending'}}}});
 f.users.get('a1').disabled=true;f.users.get('a2').emailVerified=false;
 await f.work.reconcile('prospect','p1');await f.work.reconcile('prospect','p2');
 const triage=await f.work.execute(admin,'ops_acquisition_nbc_work');
 assert.equal(triage.items.length,2);assert(triage.items.every(i=>!i.assignedTo));
 assert.equal(f.db.rows.get('teyzaBusinessProspects/p2').assignedTo,'admin1');
});
test('Linked support uses the business consultant, other staff cannot read or resolve, transfer invalidates old access',async()=>{
 const f=fixture({'teyzaBusinessProspects/p1':{...prospect('One Shop','Gauteng','a1'),sellerUid:'seller1'},
 'teyzaSellerAccounts/seller1':{uid:'seller1',shopName:'One Shop'},
 'teyzaBusinessProspectSellerLinks/seller1':{prospectId:'p1'},
 'teyzaSupportTickets/seller_seller1':{ownerUid:'seller1',source:'seller_admin_chat',status:'open',messageCount:1,revision:1,growthTopic:'advertising'},
 'teyzaSupportTickets/seller_seller1/messages/msg1':{sender:'seller',text:'Please help',sequence:1,createdAt:now,privateExtra:'never returned'}});
 await f.work.reconcile('support','seller_seller1');
 assert.equal(f.item('support','seller_seller1').assignedTo,'a1');
 const thread=await f.work.execute(staff('a1'),'ops_acquisition_nbc_thread',{ticketId:'seller_seller1'});
 assert.equal(thread.messages[0].text,'Please help');assert.equal(thread.messages[0].privateExtra,undefined);
 await reject(f.work.execute(staff('a2'),'ops_acquisition_nbc_thread',{ticketId:'seller_seller1'}),403);
 const item=f.item('support','seller_seller1');
 await f.work.execute(admin,'ops_acquisition_nbc_route',{id:W.taskId('support','seller_seller1'),sourceKey:item.sourceKey,province:'Gauteng',consultantUid:'a2',note:'Cover this portfolio',confirmed:true});
 await reject(f.work.execute(staff('a1'),'ops_acquisition_nbc_thread',{ticketId:'seller_seller1'}),403);
 assert.equal(f.db.rows.get('teyzaBusinessProspects/p1').assignedTo,'a2');
 await reject(f.work.execute(staff('a2'),'ops_acquisition_nbc_resolve',{ticketId:'seller_seller1',revision:0,note:'Resolved',confirmed:true}),409);
 await f.work.execute(staff('a2'),'ops_acquisition_nbc_resolve',{ticketId:'seller_seller1',revision:1,note:'Resolved',confirmed:true});
 assert.equal(f.db.rows.get('teyzaSupportTickets/seller_seller1').status,'resolved');
 await reject(f.work.execute(staff('a2'),'ops_acquisition_nbc_thread',{ticketId:'seller_seller1'}),403);
});
test('Unlinked support is held for confirmation and waiting conversations remain assigned',async()=>{
 const f=fixture({'teyzaSellerAccounts/seller2':{uid:'seller2',shopName:'Unlinked Shop'},
 'teyzaSupportTickets/seller_seller2':{ownerUid:'seller2',source:'seller_admin_chat',status:'open',messageCount:1,revision:1}});
 await f.work.reconcile('support','seller_seller2');
 assert.equal(f.item('support','seller_seller2').assignedTo,'');
 const key=f.item('support','seller_seller2').sourceKey;
 await reject(f.work.execute(staff('b1'),'ops_acquisition_nbc_thread',{ticketId:'seller_seller2'}),403);
 await f.work.execute(admin,'ops_acquisition_nbc_route',{id:W.taskId('support','seller_seller2'),sourceKey:key,province:'KwaZulu-Natal',note:'Owner confirmed province',confirmed:true});
 assert.equal(f.item('support','seller_seller2').assignedTo,'b1');
 const path='teyzaSupportTickets/seller_seller2';f.db.rows.set(path,{...f.db.rows.get(path),status:'waiting_for_seller',revision:2});
 await f.work.reconcile('support','seller_seller2');
 const mine=await f.work.execute(staff('b1'),'ops_acquisition_nbc_work');
 assert.equal(mine.items[0].waiting,true);
 await f.work.execute(staff('b1'),'ops_acquisition_nbc_resolve',{ticketId:'seller_seller2',revision:2,note:'Owner confirmed verbally',confirmed:true});
 assert.equal(f.db.rows.get(path).status,'resolved');
});
test('Reviewed work is not reopened by replay, but new response reopens it; stale manual routing fails',async()=>{
 const f=fixture({'teyzaBusinessProspects/p1':prospect('Shop One','Gauteng')});
 await f.work.reconcile('prospect','p1');
 const id=W.taskId('prospect','p1'),key=f.item('prospect','p1').sourceKey;
 await f.work.execute(staff('a1'),'ops_acquisition_nbc_reviewed',{id,sourceKey:key,confirmed:true});
 await f.work.reconcile('prospect','p1');assert.equal(f.item('prospect','p1').status,'reviewed');
 const p='teyzaBusinessProspects/p1';f.db.rows.set(p,{...f.db.rows.get(p),responseRecordedAt:now,response:'needs_help'});
 await reject(f.work.execute(admin,'ops_acquisition_nbc_route',{id,sourceKey:key,province:'Gauteng',note:'Old request',confirmed:true}),409);
 await f.work.reconcile('prospect','p1');assert.equal(f.item('prospect','p1').status,'open');
});
test('Only signed post-activation selling or advertising actions create interest work',async()=>{
 const f=fixture({'teyzaSellerAccounts/seller1':{uid:'seller1',shopName:'One Shop'},
 'teyzaWhatsAppPilotActions/old':{sellerUid:'seller1',source:'signed_meta_whatsapp',action:'advertise',createdAt:now-200000},
 'teyzaWhatsAppPilotActions/stop':{sellerUid:'seller1',source:'signed_meta_whatsapp',action:'stop',createdAt:now},
 'teyzaWhatsAppPilotActions/new':{sellerUid:'seller1',source:'signed_meta_whatsapp',action:'advertise',createdAt:now}});
 for(const id of ['old','stop','new'])await f.work.reconcile('interest',id);
 assert.equal(f.item('interest','old'),undefined);assert.equal(f.item('interest','stop'),undefined);
 assert.equal(f.item('interest','new').assignedTo,'');assert.equal(f.item('interest','new').status,'open');
});

test('Routing excludes registered-but-not-operational NBCs and includes them only after verified pilot approval',async()=>{
 const f=fixture({'teyzaBusinessProspects/p1':prospect('Synthetic KZN','KwaZulu-Natal'),'teyzaAdminProvisionedUsers/b1':{ownerUid:'b1',registrationOnly:true,requiresNbcAllocation:true,requestedRole:'acquisition_admin',invitationStatus:'sent'}});
 f.users.get('b1').customClaims={teyzaNbcOnboarding:true};
 await f.work.reconcile('prospect','p1');assert.equal(f.item('prospect','p1').assignedTo,'');
 f.db.rows.set('teyzaNbcControl/scope',{enforce:true,operationalPilot:{geographyPolicy:'admin-reviewed-province-v1',province:'KwaZulu-Natal',enabled:true,consultantUids:['b1']}});
 f.db.rows.set('teyzaNbcControl/workRouting',{enabled:true,enabledAt:now-100000,geographyPolicy:'admin-reviewed-province-v1'});
 await f.work.reconcile('prospect','p1');assert.equal(f.item('prospect','p1').assignedTo,'');
 const p={...f.db.rows.get('teyzaBusinessProspects/p1'),address:'Synthetic address'};
 p.geographyPilotReview=require('./nbc-pilot-access').reviewLocation(p,'KwaZulu-Natal','admin1','Independent location',now);f.db.rows.set('teyzaBusinessProspects/p1',p);
 await f.work.reconcile('prospect','p1');assert.equal(f.item('prospect','p1').assignedTo,'b1');
 const actor=require('./nbc-pilot-access').adapt({uid:'b1',teyzaNbcOnboarding:true},true);
 assert.equal((await f.work.execute(actor,'ops_acquisition_nbc_work')).items.length,1);
 f.db.rows.set('teyzaNbcControl/scope',{enforce:true,operationalPilot:{geographyPolicy:'admin-reviewed-province-v1',province:'KwaZulu-Natal',enabled:true,consultantUids:[]}});
 await reject(f.work.execute(actor,'ops_acquisition_nbc_work'),403);
 assert.equal((await f.work.reconcile('prospect','p1')).disabled,true);
});

test('Bounded routing never assigns outside reviewed pilot, including legacy consultants and unlinked enquiries',async()=>{
 const P=require('./nbc-pilot-access');const reviewed={...prospect('Reviewed KZN','KwaZulu-Natal'),address:'Synthetic street'};reviewed.geographyPilotReview=P.reviewLocation(reviewed,'KwaZulu-Natal','admin1','Independent source',now);
 const f=fixture({'teyzaBusinessProspects/p1':reviewed,'teyzaBusinessProspects/p2':prospect('Outside','Gauteng'),'teyzaBusinessProspects/p3':prospect('Unreviewed','KwaZulu-Natal'),'teyzaAdminProvisionedUsers/b1':{ownerUid:'b1',registrationOnly:true,requiresNbcAllocation:true,requestedRole:'acquisition_admin',invitationStatus:'sent'},'teyzaNbcControl/scope':{enforce:true,operationalPilot:{geographyPolicy:P.REVIEW_POLICY,province:'KwaZulu-Natal',enabled:true,consultantUids:['b1']}},'teyzaNbcControl/workRouting':{enabled:true,enabledAt:now-100000,geographyPolicy:P.REVIEW_POLICY}});
 f.users.get('b1').customClaims={teyzaNbcOnboarding:true};const start=f.db.writes;assert.equal((await f.work.reconcile('prospect','p2')).held,true);assert.equal((await f.work.reconcile('prospect','p3')).held,true);assert.equal(f.db.writes,start);assert.equal((await f.work.reconcile('prospect','p1')).assignedTo,'b1');assert.equal(f.item('prospect','p2'),undefined);assert.equal(f.item('prospect','p3'),undefined);
 f.db.rows.set('teyzaNbcControl/workRouting',{enabled:true,enabledAt:now-100000});assert.equal((await f.work.reconcile('prospect','p1')).disabled,true);
});

test('Production team routes reviewed businesses across provinces without allowing unapproved or legacy staff',async()=>{
 const P=require('./nbc-pilot-access');
 const f=fixture({'teyzaNbcControl/scope':{enforce:true,operationalTeam:{enabled:true,geographyPolicy:P.TEAM_POLICY,consultantUids:['a1','b1']}},'teyzaNbcControl/workRouting':{enabled:true,enabledAt:now-100000,geographyPolicy:P.TEAM_POLICY}});
 f.db.rows.set('teyzaNbcConsultants/a1',{...province('a1','Gauteng'),provinces:['Gauteng','Eastern Cape']});
 for(const id of ['a1','b1']){f.users.get(id).customClaims={teyzaNbcOnboarding:true};f.db.rows.set(P.PROVISION+'/'+id,{ownerUid:id,registrationOnly:true,requiresNbcAllocation:true,requestedRole:'acquisition_admin',invitationStatus:'sent'});}
 for(const [id,prov] of [['p1','Gauteng'],['p2','KwaZulu-Natal'],['p3','Eastern Cape'],['p4','Gauteng']]){const p={...prospect(id,prov),address:'Synthetic street'};if(id!=='p4')p.geographyPilotReview=P.reviewLocation(p,prov,'admin1','Independent source',now);f.db.rows.set('teyzaBusinessProspects/'+id,p);}
 assert.equal((await f.work.reconcile('prospect','p1')).assignedTo,'a1');
 assert.equal((await f.work.reconcile('prospect','p2')).assignedTo,'b1');
 assert.equal((await f.work.reconcile('prospect','p3')).assignedTo,'a1');
 assert.equal((await f.work.reconcile('prospect','p4')).held,true);
 const actor=P.adapt({uid:'a1',teyzaNbcOnboarding:true},true);const mine=await f.work.execute(actor,'ops_acquisition_nbc_work');assert.deepEqual(mine.items.map(x=>x.province).sort(),['Eastern Cape','Gauteng']);
 const ctrl=f.db.rows.get(P.CONTROL);f.db.rows.set(P.CONTROL,{...ctrl,operationalTeam:{...ctrl.operationalTeam,consultantUids:['b1']}});
 await reject(f.work.execute(actor,'ops_acquisition_nbc_work'),403);
 f.db.rows.set('teyzaNbcControl/workRouting',{enabled:true,geographyPolicy:P.REVIEW_POLICY,enabledAt:now});assert.equal((await f.work.reconcile('prospect','p2')).disabled,true);
});

test('Permanent reviewed-work routing preserves manual introduction reservations across automatic and Admin-directed transfers',async()=>{
 const P=require('./nbc-pilot-access'),path='teyzaBusinessProspects/p1';
 const p={...prospect('Reserved introduction','Gauteng','a1'),address:'Synthetic street',manualIntroductionReservation:{status:'reserved',actorUid:'a1'}};
 p.geographyPilotReview=P.reviewLocation(p,'Gauteng','admin1','Independent source',now);
 const f=fixture({[path]:p,[P.CONTROL]:{enforce:true,operationalTeam:{enabled:true,geographyPolicy:P.TEAM_POLICY,consultantUids:['a1','a2']}},'teyzaNbcControl/workRouting':{enabled:true,enabledAt:now-100000,geographyPolicy:P.TEAM_POLICY}});
 for(const uid of ['a1','a2']){f.users.get(uid).customClaims={teyzaNbcOnboarding:true};f.db.rows.set(P.PROVISION+'/'+uid,{ownerUid:uid,registrationOnly:true,requiresNbcAllocation:true,requestedRole:'acquisition_admin',invitationStatus:'sent'});}
 await f.work.reconcile('prospect','p1');assert.equal(f.item('prospect','p1').assignedTo,'a1');
 const id=W.taskId('prospect','p1'),sourceKey=f.item('prospect','p1').sourceKey;
 await reject(f.work.execute(admin,'ops_acquisition_nbc_route',{id,sourceKey,consultantUid:'a2',province:'Gauteng',confirmed:true,note:'Transfer reviewed work'}),409);
 assert.equal(f.db.rows.get(path).assignedTo,'a1');assert.equal(f.db.rows.get(path).revision,0);
 f.users.get('a1').disabled=true;
 await f.work.reconcile('prospect','p1');assert.equal(f.item('prospect','p1').assignedTo,'');assert.match(f.item('prospect','p1').reason,/reserved introduction/);
 assert.equal(f.db.rows.get(path).assignedTo,'a1');assert.equal(f.db.rows.get(path).manualIntroductionReservation.status,'reserved');
 f.db.rows.set(path,{...f.db.rows.get(path),manualIntroductionReservation:{status:'closed_without_send'}});
 await f.work.reconcile('prospect','p1');assert.equal(f.item('prospect','p1').assignedTo,'a2');assert.equal(f.db.rows.get(path).assignedTo,'a2');
});
