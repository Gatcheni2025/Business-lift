'use strict';
const crypto=require('node:crypto'),D=require('./domain'),P=require('./publication'),{createCommunication}=require('./business-communications');
const Invite=require('./nbc-registration-invite'),InvitationStatus=require('./invitation-status'),Queue=require('./nbc-voucher-queue');
const G=require('./acquisition-geography'),R=require('./acquisition-report'),S=require('./acquisition-summary'),N=require('./nbc-management'),Pilot=require('./nbc-pilot-access');
const collection='teyzaBusinessProspects',suppression='teyzaBusinessContactSuppression',links='teyzaBusinessProspectSellerLinks',placeLinks='teyzaBusinessProspectPlaceLinks',identityLinks='teyzaBusinessProspectIdentityKeys';
const actions=new Set(['ops_acquisition_listing_status','ops_acquisition_listing_invitation','ops_acquisition_nbc_registration_invite','ops_acquisition_registered_list','ops_acquisition_registered_detail','ops_acquisition_registered_attach','ops_acquisition_registered_sync_contact','ops_acquisition_registered_referral','ops_acquisition_list','ops_acquisition_create','ops_acquisition_place_matches','ops_acquisition_detail','ops_acquisition_event','ops_acquisition_link','ops_acquisition_send','ops_acquisition_localities','ops_acquisition_locality_browse','ops_acquisition_command_page','ops_acquisition_manual_whatsapp',...N.actions]);
const provinces=G.provinces;
const legacyProvince=Object.freeze({Durban:'KwaZulu-Natal',Johannesburg:'Gauteng'});
const cities=Object.keys(legacyProvince);
const phoneKinds=['unconfirmed','whatsapp_only'];
const responses=['interested','needs_help','declined','other_response'];
const commercialInterests=['advertising','selling','both','not_now'];
const categories=['spaza','retail','food','salon','service','wholesale','manufacturer','other'];
const sources=['owner_inquiry','partner_introduction','owner_provided','permitted_business_directory','in_person','other_permitted'];
const emailKinds=['invitation','welcome','onboarding_guide'];
const manualPurposes=['introduction',...emailKinds.map(k=>'email_notice_'+k)];
const officialMetaSender='+27798261972';
const stages=['identified','interested','registration_started','not_interested','closed'];
const channels=['phone','email','whatsapp'];
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const contactReviewChannels=['whatsapp','email','website'];
const contactReviewPath=(province,id)=>'teyzaAcquisitionContactReview/'+hash(JSON.stringify([province,id]));
const projectContactReview=row=>Object.fromEntries(contactReviewChannels.map(channel=>[channel+'Unavailable',row?.[channel+'Unavailable']===true]));
const norm=v=>String(v||'').normalize('NFKC').toLowerCase().trim().replace(/\s+/g,' ');
const clean=(v,label,max,required=true)=>D.text(v??'',label,max,required);
const choose=(v,values,label)=>{if(!values.includes(v))D.fail(422,'Choose a valid '+label+'.');return v;};
function phone(v){
 v=clean(v,'business phone',40,false).replace(/[\s().-]/g,'');
 if(!v)return '';
 if(/^0\d{9}$/.test(v))v='+27'+v.slice(1);
 if(!/^\+27\d{9}$/.test(v))D.fail(422,'Enter a South African business contact number.');
 return v;
}
function email(v){
 v=clean(v,'business email',254,false).toLowerCase();
 if(v&&!/^[^\s@<>,;"\\]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/.test(v))D.fail(422,'Enter a valid business email.');
 return v;
}
function website(v){
 v=clean(v,'business website',500,false);
 if(!v)return '';
 let url;try{url=new URL(v);}catch{D.fail(422,'Enter a valid business website URL.');}
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!url.hostname.includes('.'))D.fail(422,'Enter a public HTTP or HTTPS business website URL.');
 return url.href;
}
function placeId(v){
 v=clean(v,'Google Place ID',200,false);
 if(v&&!/^[A-Za-z0-9_-]{10,200}$/.test(v))D.fail(422,'Invalid Google Place ID.');
 return v;
}
const contactValue=(p,c)=>c==='email'?p.email:c==='phone'&&p.phoneKind==='whatsapp_only'?'':p.phone;
const phoneKind=(v,number)=>{
 const kind=choose(v??'unconfirmed',phoneKinds,'contact number type');
 if(kind==='whatsapp_only'&&!number)D.fail(422,'Enter the independently confirmed WhatsApp number.');
 return kind;
};
const contactNote=p=>!p.phone&&!p.email?'No phone number or email recorded — field visit / manual enquiry':
 p.phoneKind==='whatsapp_only'?'No voice phone number — WhatsApp only':
 !p.phone?'No phone number — email available':'';
const geography=G.projectedGeography;
const identityKey=(province,name,address)=>hash([province,name,address].map(norm).join('|'));
const acquisitionProgress=p=>({
 contactedAt:p.contactedAt||p.emailHistory?.invitation?.sentAt||null,
 lastWhatsAppContactAt:p.lastWhatsAppContactAt||null,
 response:p.response||null,responseRecordedAt:p.responseRecordedAt||null,
 downloadConfirmedAt:p.downloadConfirmedAt||null,
 commercialInterest:p.commercialInterest||null
});
function keys(p){return [...new Set([p.phone?'phone:'+hash(p.phone):null,p.email?'email:'+hash(p.email):null].filter(Boolean))];}
const nextDate=(v,now)=>{
 if(v===null||v===undefined||v==='')return null;
 if(!Number.isSafeInteger(v)||v<now-86400000||v>now+366*86400000)D.fail(422,'Choose a follow-up date within one year.');
 return v;
};
function createAcquisition({db,clock=Date.now,geographyLookup=G.createConfiguredGeography(),getAuthUser,getVoucherKey=()=>''} ){
 const doc=p=>db.doc(p),read=async(p,tx=null)=>{const ref=doc(p),s=await(tx?tx.get(ref):ref.get());return s.exists?s.data():null;};
 const communications=createCommunication({db,clock}),nbc=N.createNbc({db,clock,getAuthUser});
 const eventsPath=id=>collection+'/'+id+'/events';
 // Exact normalized name/address in a province is deliberately conservative.
 // Keep every historic document ID and never merge businesses on a fuzzy name.
 async function checkLegacyIdentity(tx,province,name,address,exclude){
  const pilot=cities.find(c=>legacyProvince[c]===province);if(!pilot)return;
  let after=null,scanned=0;
  do{
   let q=db.collection(collection).where('city','==',pilot).orderBy('__name__').limit(201);
   if(after)q=q.startAfter(after);
   const page=await tx.get(q),rows=page.docs.slice(0,200);
   for(const row of rows){const v=row.data();if(row.id!==exclude&&geography(v).province===province&&norm(v.name)===norm(name)&&norm(v.address)===norm(address))D.fail(409,'A legacy business matches this name and address. Open its existing record; do not create another.');}
   scanned+=rows.length;after=page.docs.length>200?rows.at(-1).id:null;
   if(after&&scanned>=5000)D.fail(409,'Legacy identity reconciliation requires an audited index backfill before creating more businesses in this province.');
  }while(after);
 }
 async function allocation(data,province,municipality,area){
  if(!data.localityId)return {province,municipality,township:area,geographySource:'provisional'};
  const official=await geographyLookup.resolve(data.localityId);
  if(official.geographySource===G.CANDIDATE_SOURCE)return G.candidateProvisional(official,province);
  if(official.province!==province||official.geographySource!==G.SOURCE||official.geographySourceVintage!==G.VINTAGE)D.fail(422,'Official locality does not match the selected province.');
  // Canonical names and codes are derived server-side, never copied from hidden client fields.
  return {...official,geographyVerifiedAt:clock()};
 }
 function event(tx,id,uid,type,details){
  const eventId=crypto.randomUUID(),at=clock();
  tx.set(doc(eventsPath(id)+'/'+eventId),{actorUid:uid,type,...details,createdAt:at});
  N.recordActivity(db,tx,{uid,id,eventId,type,details,at});
 }
 async function suppressed(p,tx=null){
  const refs=keys(p).map(k=>doc(suppression+'/'+k));
  const rows=await Promise.all(refs.map(r=>tx?tx.get(r):r.get()));
  return rows.some(s=>s.exists);
 }
 async function historical(id,p,tx,now){
  return R.history(p,async()=>{
   const events=await R.allRows(()=>db.collection(eventsPath(id)).where('type','in',['contact','email_sent','message_accepted']),q=>tx?tx.get(q):q.get());
   return events.map(s=>s.data());
  },now);
 }
 // Page-local loader. Every bulk read and every residual ledger query uses the
 // caller's exact read-only transaction. Never reuse cached facts across pages,
 // snapshots, or mutation endpoints.
 const sellerKey=p=>typeof p.sellerUid==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(p.sellerUid)?p.sellerUid:null;
 const validLink=(id,p,key,a,linked)=>Boolean(key&&a?.uid===key&&linked?.prospectId===id&&a.deletionPending!==true&&norm(a.shopName)===norm(p.name)&&['spaza','retail','wholesale'].includes(a.category));
 async function snapshotLoader(rows,tx,asOf){
  const cache=new Map(),histories=new Map(),campaigns=new Map();
  const entries=rows.map(s=>({id:s.id,p:s.data()}));
  async function load(paths){
   const pending=[...new Set(paths)].filter(path=>!cache.has(path));
   for(let i=0;i<pending.length;i+=200){
    const chunk=pending.slice(i,i+200),snapshots=await tx.getAll(...chunk.map(doc));
    if(snapshots.length!==chunk.length)throw Error('Incomplete snapshot batch read.');
    const byPath=new Map(snapshots.map(s=>[s.ref.path,s]));
    for(const path of chunk){const s=byPath.get(path);if(!s)throw Error('Missing snapshot batch result.');cache.set(path,s.exists?s.data():null);}
   }
  }
  const get=path=>{if(!cache.has(path))throw Error('Unplanned snapshot dependency: '+path.split('/')[0]);return cache.get(path);};
  await load(entries.flatMap(({p})=>[...(p.optedOut===true?[]:keys(p).map(k=>suppression+'/'+k)),...(sellerKey(p)?['teyzaSellerAccounts/'+sellerKey(p),links+'/'+sellerKey(p)]:[])]));
  const owners=new Map();
  for(const {id,p} of entries){const key=sellerKey(p);if(key){const a=get('teyzaSellerAccounts/'+key);if(validLink(id,p,key,a,get(links+'/'+key)))owners.set(key,a);}}
  const dependent=['teyzaPublicShops/','teyzaBilling/','teyzaSellerOnboarding/','teyzaMobileVerification/','teyzaSellerIdentity/','teyzaShopFrontPhotos/','teyzaShopLocations/'];
  // Legacy events lack a parent-id field that would allow one collection-group
  // query. Preserve complete history via bounded concurrent ledger queries.
  // Ads do have ownerUid, so share a paginated IN query across up to 30 owners.
  const legacy=entries.filter(({p})=>p.historyVersion!==1);
  const advertising=[...owners].filter(([,a])=>a.approvalStatus==='approved'&&['spaza','retail','wholesale'].includes(a.category)).map(([id])=>id);
  const tasks=legacy.map(({id,p})=>async()=>{histories.set(id,await historical(id,p,tx,asOf));});
  for(let i=0;i<advertising.length;i+=30){
   const ids=advertising.slice(i,i+30);
   tasks.push(async()=>{
    const ads=await R.allRows(()=>db.collection('teyzaShopperAds').where('ownerUid','in',ids),q=>tx.get(q),{limit:10000*ids.length});
    for(const row of ads){
     const owner=row.data().ownerUid;if(!ids.includes(owner))throw Error('Unexpected campaign owner.');
     const owned=campaigns.get(owner)||[];owned.push(row);
     if(owned.length>10000)D.fail(503,'A seller campaign ledger exceeds the safe reporting bound.');
     campaigns.set(owner,owned);
    }
   });
  }
  await Promise.all([load([...owners.keys()].flatMap(id=>dependent.map(prefix=>prefix+id))), (async()=>{
   for(let i=0;i<tasks.length;i+=24)await Promise.all(tasks.slice(i,i+24).map(fn=>fn()));
  })()]);
  await load([...campaigns.values()].flatMap(rows=>rows.map(s=>s.data()).filter(a=>a.status==='active'&&Number.isFinite(a.startsAt)&&Number.isFinite(a.endsAt)&&a.startsAt<=asOf&&a.endsAt>asOf&&typeof a.paymentReference==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(a.paymentReference)).map(a=>'teyzaAdPayments/'+a.paymentReference)));
  return {read:async path=>get(path),blocked:p=>p.optedOut===true||keys(p).some(k=>get(suppression+'/'+k)!==null),
   history:(id,p)=>p.historyVersion===1?R.history(p,()=>{throw Error('Unexpected legacy lookup');},asOf):histories.get(id),
   ads:async id=>campaigns.get(id)||[]};
 }
 async function view(id,p,tx=null,asOf=clock(),loader=null){
  const readDoc=loader?loader.read:path=>read(path,tx);
  const [blocked,history]=await Promise.all(loader?[loader.blocked(p),loader.history(id,p)]:[p.optedOut===true?true:suppressed(p,tx),historical(id,p,tx,asOf)]);
  let seller=null;
  if(p.sellerUid){
   const key=sellerKey(p);
   const [a,linked]=key?await Promise.all([readDoc('teyzaSellerAccounts/'+key),readDoc(links+'/'+key)]):[];
   if(validLink(id,p,key,a,linked)){
    const [s,billing,loc]=await Promise.all([readDoc('teyzaPublicShops/'+key),readDoc('teyzaBilling/'+key),readDoc('teyzaShopLocations/'+key)]);
    const currentLocation=loc?.ownerUid===key&&loc.address===a.address&&norm(p.address)===norm(a.address)&&G.projectedGeography(p).province===loc.province;
    const registeredContact=currentLocation?{...registeredContacts(a),address:a.address,city:limitedText(loc.city,100),area:limitedText(loc.area,100),province:loc.province}:null;
    const contactStatus=currentLocation?contactDifference(a,p):null;
    const dateMs=v=>v instanceof Date?v.getTime():typeof v?.toMillis==='function'?v.toMillis():v;
    const safeDate=v=>{const ms=dateMs(v);return Number.isSafeInteger(ms)&&ms>0&&ms<=asOf?ms:null;};
    const facts=await R.sellerSignals({id:key,account:a,shop:s,billing,read:readDoc,ads:loader?loader.ads:uid=>R.allRows(()=>db.collection('teyzaShopperAds').where('ownerUid','==',uid),q=>tx?tx.get(q):q.get()),now:asOf});
    seller={uid:key,status:['approved','pending','rejected','suspended','needs_changes'].includes(a.approvalStatus)?a.approvalStatus:'pending',
     ...facts,registeredAt:safeDate(a.createdAt),approvedAt:facts.approved?safeDate(a.approvedAt):null,registeredContact,registeredContactMissing:contactStatus?.missing||[],registeredContactConflicts:contactStatus?.conflicts||[],registeredLocationReviewRequired:!currentLocation,welcomeEmailEligible:!!p.email&&norm(a.ownerEmail)===norm(p.email),
     welcomeWhatsAppEligible:!!p.phone&&String(a.phone||'').replace(/[\s().-]/g,'').replace(/^0(\d{9})$/,'+27$1')===p.phone,
     membershipEligible:facts.approved&&!facts.sellingAccess};
   }else seller={uid:key||null,status:'review_required',listed:false,welcomeEmailEligible:false};
  }
  const prospect={id,name:p.name,city:p.city,area:p.area,address:p.address,category:p.category,phone:p.phone,email:p.email,website:p.website||'',googlePlaceId:p.googlePlaceId||'',
   ...geography(p),phoneKind:p.phoneKind||'unconfirmed',contactNote:contactNote(p),
   contactQueue:blocked?'blocked':p.phone||p.email?'contact_details_available':'field_visit',
   ...acquisitionProgress(p),...history,
   source:p.source,sourceReference:p.sourceReference,stage:p.stage,permissions:p.permissions||{},optedOut:blocked,
   nextFollowUpAt:blocked?null:p.nextFollowUpAt??null,createdAt:p.createdAt,updatedAt:p.updatedAt,lastActivityAt:p.lastActivityAt,
   lastActivityBy:p.lastActivityBy,assignedTo:p.assignedTo,revision:p.revision,seller,attribution:attribution(p),
   emailHistory:p.emailHistory||{},outbound:p.outbound||{},manualWhatsApp:p.manualWhatsApp||{},manualIntroductionReservation:p.manualIntroductionReservation||null,manualIntroductionResponse:p.manualIntroductionResponse||null,centralHandoffConsent:p.centralHandoffConsent?.granted===true&&p.centralHandoffConsent.phoneHash===hash(p.phone||'')&&!blocked?{granted:true,recordedAt:p.centralHandoffConsent.recordedAt,recordedBy:p.centralHandoffConsent.recordedBy}:null,metaIntroductionConsent:p.metaIntroductionConsent?.granted===true&&p.metaIntroductionConsent.phoneHash===hash(p.phone||'')&&!blocked?{recordedAt:p.metaIntroductionConsent.recordedAt}:null,help:p.help||null};
  const queues=R.classify(prospect,asOf).queues;return {...prospect,workQueues:Object.keys(queues).filter(k=>queues[k])};
 }
 // Snapshot pages are anchored at one Firestore readTime. Every seller, payment,
 // suppression and legacy-event join uses the SAME read-only transaction.
 // No count is returned as a national total until the client has consumed the
 // final cursor. These pages support sparse results without skipping records.
 async function commandPage(data,internalSize=30,auth=null){
  const filters=R.parseFilters(data.filters),now=clock();
  const asOf=data.asOf??(Math.floor(now/1000)*1000-1000);
  if(!Number.isSafeInteger(asOf)||asOf>now||now-asOf>55*60000||data.after&&!data.asOf)D.fail(422,'The report snapshot expired. Refresh the national command centre.');
  const cursor=data.after?D.id(data.after):null,includeRows=data.includeRows!==false;
  const {Timestamp}=require('firebase-admin/firestore');
  return db.runTransaction(async tx=>{
   const size=includeRows?internalSize:60;
   // Use indexed equality for the most geographically selective available
   // field. Pilot provinces have two ordered streams, because older records
   // have only city. Merge by document ID before taking the page boundary;
   // the common cursor is safe for both streams and duplicate IDs count once.
   const scoped=auth?await nbc.scope(auth,tx):null;
   if(scoped){if(filters.assignedTo!==scoped.uid)D.fail(403,'Choose your own portfolio.');nbc.checkProvince(scoped,filters.province);}
   const select=[];
   if(scoped)select.push(['assignedTo',scoped.uid]);
   else if(filters.localityId)select.push(['localityId',filters.localityId]);
   else if(filters.municipalityCode)select.push(['municipalityCode',filters.municipalityCode]);
   else if(filters.province){select.push(['province',filters.province]);const pilot=cities.find(c=>legacyProvince[c]===filters.province);if(pilot)select.push(['city',pilot]);}
   else if(filters.category)select.push(['category',filters.category]);
   else select.push(null);
   const pages=await Promise.all(select.map(async field=>{
    let q=db.collection(collection);if(field)q=q.where(field[0],'==',field[1]);
    q=q.orderBy('__name__').limit(size+1);if(cursor)q=q.startAfter(cursor);return tx.get(q);
   }));
   const candidates=[...new Map(pages.flatMap(p=>p.docs).map(s=>[s.id,s])).values()].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
   const rows=candidates.slice(0,size),counts=R.emptyCounts(),prospects=[];
   const matched=rows.filter(s=>nbc.allowed(scoped,s.data())&&R.matches(s.data(),filters));
   const loader=await snapshotLoader(matched,tx,asOf);
   const views=await Promise.all(matched.map(s=>view(s.id,s.data(),tx,asOf,loader)));
   for(const p of views){const facts=R.classify(p,asOf);R.addCounts(counts,facts);if(includeRows&&(!filters.queue||facts.queues[filters.queue]))prospects.push(p);}
   const next=candidates.length>size?rows.at(-1).id:null;
   return {schema:2,asOf,filters,scanned:rows.length,counts,prospects,next,complete:next===null,...(scoped?{liveScope:true}:{})};
  },auth?{readOnly:true}:{readOnly:true,readTime:Timestamp.fromMillis(asOf)});
 }

 // App accounts are the authoritative identity and contact source. The live
 // directory is a read-through, not a second registration or marketing list.
 const validRef=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
 const limitedText=(v,n)=>typeof v==='string'?v.slice(0,n):'';
 function fullDirectoryAdmin(auth){if(auth.teyzaAdmin!==true||auth.teyzaAcquisitionAdmin===true||auth.teyzaNbcOnboarding===true||auth.teyzaSupportAgent===true)D.fail(403,'Full Admin manages registered business allocation.');}
 function attribution(p={}){
  const invitations=[];
  const add=(actorUid,channel,evidence,at)=>{if(validRef(actorUid)&&Number.isSafeInteger(at)&&at>0)invitations.push({actorUid,channel,evidence,at});};
  const w=p.manualWhatsApp?.introduction,e=p.emailHistory?.invitation;
  if(w?.sentAt)add(w.sentBy,'whatsapp','staff_recorded',w.actualSentAt||w.sentAt);
  if(e?.status==='staff_confirmed_in_zoho_sent')add(e.recordedBy,'email','staff_recorded',e.sentAt);
  for(const channel of ['email','whatsapp']){const j=p.outbound?.[channel+'_invitation'];if(j?.status==='accepted'&&j.providerId)add(j.requestedBy,channel,'provider_accepted',j.acceptedAt);}
  return {addedBy:validRef(p.createdBy)?p.createdBy:null,addedByNbcUid:validRef(p.createdByNbcUid)?p.createdByNbcUid:null,linkedBy:validRef(p.registrationLinkedBy)?p.registrationLinkedBy:null,invitations:invitations.sort((a,b)=>a.at-b.at),referral:p.registrationReferral?.ownerConfirmed===true&&validRef(p.registrationReferral.consultantUid)?{consultantUid:p.registrationReferral.consultantUid,confirmedAt:p.registrationReferral.confirmedAt}:null};
 }
 function registeredContacts(a){
  let businessPhone='',businessEmail='';
  try{businessPhone=phone(a.phone);}catch(e){if(e.status!==422)throw e;}
  try{businessEmail=email(a.ownerEmail);}catch(e){if(e.status!==422)throw e;}
  return {phone:businessPhone,email:businessEmail};
 }
 function contactDifference(a,p){
  const current=registeredContacts(a),missing=[],conflicts=[];
  for(const channel of ['phone','email']){
   if(current[channel]&&!p[channel])missing.push(channel);
   else if(p[channel]&&current[channel]!==p[channel])conflicts.push(channel);
  }
  return {current,missing,conflicts};
 }
 // Only fill a blank, not a replacement. Existing outreach destinations and
 // consent must never silently change to another owner's contact.
 async function missingContactPatch(a,p,tx){
  const {current,missing,conflicts}=contactDifference(a,p);
  if(conflicts.length)D.fail(409,'Existing contact differs from registration. Review the existing destination and permission history separately.');
  if(!missing.length)return {};
  if(p.optedOut===true||await suppressed(p,tx))D.fail(409,'This contact is suppressed. Do not add outreach destinations.');
  const patch=Object.fromEntries(missing.map(k=>[k,current[k]]));
  if(await suppressed({...p,...patch},tx))D.fail(409,'The registered contact is suppressed. Do not add outreach destinations.');
  const permissions={...p.permissions};
  if(missing.includes('phone')){delete permissions.phone;delete permissions.whatsapp;patch.phoneKind='unconfirmed';patch.centralHandoffConsent=null;patch.metaIntroductionConsent=null;}
  if(missing.includes('email'))delete permissions.email;
  patch.permissions=permissions;patch.contactNote=contactNote({...p,...patch});return patch;
 }
 async function registeredRecord(target,tx=null,known=undefined){
  const [a,loc,deletion,link]=await Promise.all([known===undefined?read('teyzaSellerAccounts/'+target,tx):known,read('teyzaShopLocations/'+target,tx),read('teyzaAccountDeletionRequests/'+target,tx),read(links+'/'+target,tx)]);
  if(!a||a.uid!==target||!['spaza','retail','wholesale'].includes(a.category)||a.deletionPending===true||deletion&&deletion.status!=='completed')return null;
  const owned=loc?.ownerUid===target&&loc.address===a.address?loc:null;
  const p=validRef(link?.prospectId)?await read(collection+'/'+link.prospectId,tx):null;
  const linked=!!p&&p.sellerUid===target&&norm(p.name)===norm(a.shopName);
  const province=G.provinces.includes(owned?.province)?owned.province:'';
  const contact={name:limitedText(a.shopName,120),email:limitedText(a.ownerEmail,254),phone:limitedText(a.phone,40),address:limitedText(a.address,250),category:a.category,province,city:limitedText(owned?.city,100),area:limitedText(owned?.area,100)};
  const claim=await Invite.verifiedClaim({db,tx,account:a,location:owned,uid:target});
  const difference=linked?contactDifference(a,p):null;
  const snapshotKey=hash(JSON.stringify([target,contact,a.approvalStatus||'',link?.prospectId||null,p?.revision??null,claim,a.nbcRegistrationInviteId||null]));
  return {account:a,location:owned,link,claim,prospect:linked?p:null,record:{sellerUid:target,registrationSource:'teyza_registered_account',claimedReferral:claim,referralReviewRequired:!!a.nbcRegistrationInviteId&&!claim,contactSyncMissing:difference?.missing||[],contactSyncConflicts:difference?.conflicts||[],...contact,approvalStatus:limitedText(a.approvalStatus,40)||'pending',snapshotKey,linkStatus:link?(linked?'linked':'review_required'):'unlinked',prospectId:linked?link.prospectId:null,assignedTo:linked?p.assignedTo||null:null,reviewedProvince:linked&&Pilot.locationReviewed(p,G.projectedGeography(p).province)?p.province:null,locationReviewRequired:linked&&(!owned||norm(p.address)!==norm(a.address)||province!==p.province),attribution:attribution(linked?p:{})}};
 }
 async function confirmedReferral(auth,p,data,tx,at,registeredAt){
  if(p.registrationReferral)D.fail(409,'A registration referral is already confirmed. Preserve historical attribution.');
  if(data.referralConfirmed!==true)D.fail(422,'Confirm the owner identified this actual invitation.');
  const candidate=D.id(data.referrerUid),evidence=clean(data.referralNote,'owner-confirmed invitation evidence',300);
  const when=registeredAt instanceof Date?registeredAt.getTime():typeof registeredAt?.toMillis==='function'?registeredAt.toMillis():registeredAt;
  if(!Number.isSafeInteger(when)||when<=0||when>at||!attribution(p).invitations.some(v=>v.actorUid===candidate&&v.at<=when))D.fail(409,'No recorded invitation before this seller registration, or registration date requires review.');
  const [inviter,profile]=await Promise.all([getAuthUser(candidate),read(Pilot.ROOT+'/'+candidate,tx)]);
  if(inviter?.uid!==candidate||!Pilot.onboarding(inviter.customClaims)||profile?.uid!==candidate)D.fail(409,'Referral actor requires Admin review.');
  return {consultantUid:candidate,ownerConfirmed:true,confirmedBy:auth.uid,confirmedAt:at,evidence};
 }
 function referralEvent(tx,id,auth,referral,at){
  event(tx,id,auth.uid,'registration_referral_confirmed',{consultantUid:referral.consultantUid,note:referral.evidence});
  N.recordActivity(db,tx,{uid:referral.consultantUid,id,eventId:'registration_referral',type:'registration_referred',details:{},at});
 }
 async function registeredAction(auth,action,data){
  fullDirectoryAdmin(auth);
  if(action==='ops_acquisition_registered_list'){
   let q=db.collection('teyzaSellerAccounts').orderBy('__name__').limit(31);if(data.after)q=q.startAfter(D.id(data.after));
   return db.runTransaction(async tx=>{
    const rows=(await tx.get(q)).docs,page=rows.slice(0,30);
    const entries=await Promise.all(page.map(s=>registeredRecord(s.id,tx,s.data())));
    return {schema:1,businesses:entries.filter(Boolean).map(x=>x.record),next:rows.length>30?page.at(-1).id:null,scanned:page.length};
   },{readOnly:true});
  }
  const target=D.id(data.sellerUid);
  if(action==='ops_acquisition_registered_detail'){
   return db.runTransaction(async tx=>{
    const row=await registeredRecord(target,tx);
    if(!row)D.fail(404,'Eligible registered business not found.');
    const b=row.record;
    if(!row.link&&b.province&&b.address&&b.name){
     const q=await tx.get(db.collection(collection).where('name','==',b.name).limit(101));
     if(q.docs.length<=100){
      const exact=q.docs.filter(x=>{const p=x.data();return norm(p.address)===norm(b.address)&&G.projectedGeography(p).province===b.province;});
      if(q.docs.length===1&&exact.length===1&&!exact[0].data().sellerUid){
       const p=exact[0].data();b.possibleProspect={id:exact[0].id,revision:p.revision,assignedTo:p.assignedTo||null,municipality:p.municipality||'',attribution:attribution(p)};
      }else if(q.docs.length)b.identityReviewRequired=true;
     }else b.identityReviewRequired=true;
    }
    return {business:b};
   },{readOnly:true});
  }
  if(action==='ops_acquisition_registered_sync_contact'){
   if(target===auth.uid)D.fail(403,'Another administrator must review your own business.');
   if(data.confirmed!==true||data.ownerConfirmed!==true)D.fail(422,'Confirm the registered owner and use the contact details from this account only.');
   const note=clean(data.note,'owner identity and contact review',300),ownerUser=await getAuthUser(target);
   return db.runTransaction(async tx=>{
    const row=await registeredRecord(target,tx);
    if(!row?.prospect||row.record.snapshotKey!==data.snapshotKey)D.fail(409,'Refresh the existing linked registration first.');
    if(ownerUser?.uid!==target||ownerUser.disabled===true||norm(ownerUser.email)!==norm(row.account.ownerEmail)||(!ownerUser.email&&!ownerUser.phoneNumber))D.fail(409,'Registered owner identity requires review.');
    const p=row.prospect,id=row.record.prospectId;
    if(row.record.locationReviewRequired||!Pilot.locationReviewed(p,G.projectedGeography(p).province))D.fail(409,'Review the current registered business location and province first.');
    if(p.manualIntroductionReservation?.status==='reserved'||Object.values(p.outbound||{}).some(v=>['queued','sending'].includes(v?.status)))D.fail(409,'Resolve reserved or queued outreach before adding contact details.');
    const patch=await missingContactPatch(row.account,p,tx),fields=['phone','email'].filter(k=>Object.hasOwn(patch,k));
    if(!fields.length)return {synced:true,unchanged:true,prospectId:id};
    const at=clock();
    tx.update(doc(collection+'/'+id),{...patch,revision:p.revision+1,updatedAt:at,lastActivityAt:at,lastActivityBy:auth.uid});
    event(tx,id,auth.uid,'registered_contact_synced',{fields,note});return {synced:true,prospectId:id,fields};
   });
  }
  if(action==='ops_acquisition_registered_referral'){
   if(target===auth.uid)D.fail(403,'Another administrator must review your own business.');
   return db.runTransaction(async tx=>{
    const row=await registeredRecord(target,tx);
    if(!row?.prospect||row.record.snapshotKey!==data.snapshotKey)D.fail(409,'Refresh the existing linked registration first.');
    const owner=await getAuthUser(target);
    if(owner?.uid!==target||owner.disabled===true||norm(owner.email)!==norm(row.account.ownerEmail)||(!owner.email&&!owner.phoneNumber))D.fail(409,'Registered owner identity requires review.');
    const p=row.prospect,id=row.record.prospectId,at=clock();
    if(p.registrationReferral)D.fail(409,'A registration referral is already confirmed.');
    if(row.account.nbcRegistrationInviteId&&row.claim?.source!=='owner_contact_invitation'&&row.claim?.prospectId!==id)D.fail(409,'The registration code requires Admin identity review.');
    let referral;
    if(row.claim?.prospectId===id||row.claim?.source==='owner_contact_invitation'){
     if(data.referralConfirmed!==true||data.referrerUid!==row.claim.consultantUid)D.fail(422,'Confirm the original invitation code and consultant.');
     referral={consultantUid:row.claim.consultantUid,ownerConfirmed:true,confirmedBy:auth.uid,confirmedAt:at,evidence:clean(data.referralNote,'owner identity and invitation review',300),source:'owner_registration_code'};
    }else referral=await confirmedReferral(auth,p,data,tx,at,row.account.createdAt);
    tx.update(doc(collection+'/'+id),{registrationReferral:referral,revision:p.revision+1,updatedAt:at,lastActivityAt:at,lastActivityBy:auth.uid});
    referralEvent(tx,id,auth,referral,at);return {confirmed:true,prospectId:id};
   });
  }
  if(action!=='ops_acquisition_registered_attach')D.fail(404,'Unknown registered business action.');
  if(target===auth.uid)D.fail(403,'Another administrator must review your own business.');
  if(data.ownerConfirmed!==true||data.locationReviewed!==true||data.authorisedSource!==true||data.confirmed!==true)D.fail(422,'Confirm the exact owner account, independently reviewed location and authority to retain the data.');
  const consultant=D.id(data.consultantUid),note=clean(data.note,'independent geography and allocation evidence',300);
  const province=choose(data.province,provinces,'province'),municipality=clean(data.municipality,'municipality',100),city=clean(data.city,'town or city',100),area=clean(data.area,'township or area',100);
  // The address, contacts and business name cannot be supplied by the client.
  // Check canonical Auth identity independently; a missing/disabled seller or
  // mismatched email is held, never merged with another seller UID.
  const [ownerUser,user]=await Promise.all([getAuthUser(target),getAuthUser(consultant)]);
  if(ownerUser?.uid!==target||ownerUser.disabled===true||user?.uid!==consultant||!Pilot.onboarding(user.customClaims)||user.disabled===true||user.emailVerified!==true)D.fail(409,'Choose an active seller account and verified permanent NBC.');
  return db.runTransaction(async tx=>{
   const entry=await registeredRecord(target,tx);
   if(!entry)D.fail(404,'Eligible registered business not found.');
   const {account:a,record:s,location:loc,link,claim}=entry;
   if(a.nbcRegistrationInviteId&&!claim)D.fail(409,'The registration code requires Admin identity review before allocation.');
   if(s.snapshotKey!==data.snapshotKey)D.fail(409,'Registered business changed. Refresh its details first.');
   if(link)D.fail(409,'This seller already has an acquisition link. Open the existing record or escalate a conflicting link.');
   if(norm(ownerUser.email)!==norm(a.ownerEmail)||(!ownerUser.email&&!ownerUser.phoneNumber))D.fail(409,'Registered owner identity requires review.');
   if(!loc||!s.address||!s.name||s.province&&s.province!==province)D.fail(409,'Review the current registered address and province before allocating this seller.');
   const profile=await read(Pilot.ROOT+'/'+consultant,tx);
   if(!await Pilot.staffEligible(db,user,profile,tx)||!profile.provinces.includes(province))D.fail(409,'Choose an approved consultant allocated to this province.');
   const name=clean(a.shopName,'registered business name',120),address=clean(a.address,'registered business address',250);
   const key=identityKey(province,name,address),keyRef=doc(identityLinks+'/'+key);
   const indexed=await tx.get(keyRef);
   const nationalId=hash([province,city,area,address,name].map(norm).join('|')),legacyId=hash([city,area,address,name].map(norm).join('|'));
   // Exact identity joins only. Same-name candidates with another address
   // require a human to reconcile, not silent creation of a second prospect.
   const named=await tx.get(db.collection(collection).where('name','==',name).limit(101));
   if(named.docs.length>100)D.fail(409,'Existing name matches require a manual identity review.');
   const ids=[...new Set([nationalId,legacyId,...(indexed.exists?[indexed.data().prospectId]:[]),...named.docs.map(x=>x.id)])];
   if(ids.some(id=>!validRef(id)))D.fail(409,'Existing business identity requires review.');
   const matches=(await Promise.all(ids.map(id=>tx.get(doc(collection+'/'+id))))).filter(x=>x.exists);
   if(indexed.exists&&!matches.some(x=>x.id===indexed.data().prospectId))D.fail(409,'Existing identity index requires review.');
   const exact=matches.filter(x=>norm(x.data().name)===norm(name)&&norm(x.data().address)===norm(address)&&G.projectedGeography(x.data()).province===province);
   if(matches.length!==exact.length||exact.length>1)D.fail(409,'A possible existing prospect needs identity review. Open it and confirm the owner rather than creating a duplicate.');
   const existing=exact[0]||null,old=existing?.data(),id=existing?.id||nationalId,ref=doc(collection+'/'+id);
   if(existing&&(data.expectedProspectId!==id||data.expectedProspectRevision!==old.revision)||!existing&&data.expectedProspectId)D.fail(409,'Existing matching prospect changed or requires review. Refresh before linking.');
   if(old?.sellerUid||old?.manualIntroductionReservation?.status==='reserved'||Object.values(old?.outbound||{}).some(m=>['queued','sending'].includes(m?.status)))D.fail(409,'Resolve the existing link or reserved/queued outreach before allocation.');
   if(!existing)await checkLegacyIdentity(tx,province,name,address,id);
   const at=clock();
   // Existing prospect contact permissions and source history are not
   // overwritten by a registration import. Live seller contacts are shown
   // separately in the directory. No new marketing permission is inferred.
   let p;
   if(old){
    if(old.province!==province||!old.address||!Number.isSafeInteger(old.revision)||norm(old.city)!==norm(city)||norm(old.township||old.area)!==norm(area)||norm(old.municipality)!==norm(municipality))D.fail(409,'Review the existing prospect geography first.');
    const d=contactDifference(a,old),patch=d.missing.length&&!d.conflicts.length&&old.optedOut!==true&&!await suppressed(old,tx)&&!await suppressed({...old,...Object.fromEntries(d.missing.map(k=>[k,d.current[k]]))},tx)?await missingContactPatch(a,old,tx):{};
    p={...old,...patch,assignedTo:consultant,sellerUid:target,registrationLinkedBy:auth.uid,registrationLinkedAt:at,updatedAt:at,lastActivityAt:at,lastActivityBy:auth.uid,revision:old.revision+1};
   }else{
    const contact={...registeredContacts(a),website:'',phoneKind:'unconfirmed'};
    p={name,address,city,area,township:area,province,municipality,geographySource:'provisional',identityKey:key,historyVersion:1,category:a.category==='wholesale'?'wholesale':a.category,source:'owner_provided',sourceReference:'Owner-confirmed existing Teyza app registration',...contact,contactNote:contactNote(contact),googlePlaceId:'',stage:'identified',permissions:{},optedOut:false,nextFollowUpAt:null,sellerUid:target,assignedTo:consultant,createdBy:auth.uid,createdByNbcUid:null,registrationLinkedBy:auth.uid,registrationLinkedAt:at,createdAt:at,updatedAt:at,lastActivityAt:at,lastActivityBy:auth.uid,revision:0};
   }
   p.geographyPilotReview=Pilot.reviewLocation(p,province,auth.uid,note,at);
   // Only a real, previously recorded introduction can be attributed;
   // being the current assignee or the creator is not proof of referral.
   if(claim){
    if(claim.source!=='owner_contact_invitation'&&claim.prospectId!==id)D.fail(409,'The owner used an invitation for a different saved business. Review the identity conflict before allocation.');
    if(old?.registrationReferral&&old.registrationReferral.consultantUid!==claim.consultantUid)D.fail(409,'Original referral evidence conflicts; review before allocation.');
    if(data.referralConfirmed===true&&data.referrerUid!==claim.consultantUid)D.fail(409,'The owner-confirmed invitation identifies a different consultant.');
    if(!old?.registrationReferral)p.registrationReferral={consultantUid:claim.consultantUid,ownerConfirmed:true,confirmedBy:auth.uid,confirmedAt:at,evidence:'Owner-confirmed app invitation code; Admin reviewed exact account and business location.',source:'owner_registration_code'};
   }else if(data.referralConfirmed===true)p.registrationReferral=await confirmedReferral(auth,old||{},data,tx,at,a.createdAt);
   tx.set(ref,p);if(!indexed.exists)tx.set(keyRef,{prospectId:id,province,createdAt:at,createdBy:auth.uid});
   tx.set(doc(links+'/'+target),{prospectId:id,linkedAt:at,linkedBy:auth.uid});
   event(tx,id,auth.uid,'seller_linked',{sellerUid:target,note:'Owner-confirmed existing app registration.'});
   event(tx,id,auth.uid,'consultant_assigned',{previousAssignee:old?.assignedTo||null,assignedTo:consultant,note,geographyPilotReview:p.geographyPilotReview});
   if(p.registrationReferral&&!old?.registrationReferral)referralEvent(tx,id,auth,p.registrationReferral,at);
   return {linked:true,prospectId:id,created:!existing,assignedTo:consultant};
  });
 }
 async function execute(auth,action,data){
  const uid=D.id(auth.uid);
  if(N.actions.includes(action))return nbc.execute(auth,action,data);
  if(action.startsWith('ops_acquisition_registered_'))return registeredAction(auth,action,data);
  const scoped=await nbc.scope(auth);
  if(action==='ops_acquisition_listing_status'){
   if(!scoped?.reviewedProvinceOnly&&!(auth.teyzaAdmin===true&&auth.teyzaAcquisitionAdmin!==true))D.fail(403,'An approved operational NBC or full Admin is required.');
   const province=choose(data.province,provinces,'province');
   // Only staff-reviewed availability flags, not a saved business directory.
   // No prospect creation, opt-in, message, voucher or billing operation.
   if(data.operation==='contact_review'){
    const id=placeId(data.placeId),channel=choose(data.channel,contactReviewChannels,'contact channel');
    if(!id||typeof data.unavailable!=='boolean')D.fail(422,'Choose a business and explicit contact outcome.');
    return db.runTransaction(async tx=>{
     const current=await nbc.scope(auth,tx);
     if(auth.teyzaAcquisitionAdmin===true&&!current?.reviewedProvinceOnly)D.fail(403,'An approved operational NBC is required.');
     nbc.checkProvince(current,province);
     const path=contactReviewPath(province,id),previous=await read(path,tx);
     const review={...projectContactReview(previous),[channel+'Unavailable']:data.unavailable};
     tx.set(doc(path),{placeId:id,province,...review,updatedBy:uid,updatedAt:clock()});
     return {schema:1,recorded:true,placeId:id,contactReview:review};
    });
   }
   if(data.operation!==undefined)D.fail(422,'Unknown listing status operation.');
   if(!Array.isArray(data.businesses)||data.businesses.length<1||data.businesses.length>10)D.fail(422,'Check at most ten visible businesses per request.');
   const targets=data.businesses.map(b=>({name:clean(b?.name,'business name',120),address:clean(b?.address,'business address',250),placeId:placeId(b?.placeId),province}));
   if(targets.some(b=>!b.placeId)||new Set(targets.map(b=>b.placeId)).size!==targets.length)D.fail(422,'Choose distinct displayed Google business references.');
   return db.runTransaction(async tx=>{
    const current=await nbc.scope(auth,tx);
    if(auth.teyzaAcquisitionAdmin===true&&!current?.reviewedProvinceOnly)D.fail(403,'An approved operational NBC is required.');
    nbc.checkProvince(current,province);
    return {schema:1,statuses:await Promise.all(targets.map(async target=>({placeId:target.placeId,...await InvitationStatus.lookup({db,tx,target,now:clock(),viewer:current}),contactReview:projectContactReview(await read(contactReviewPath(province,target.placeId),tx))})))};
   },{readOnly:true});
  }
  if(action==='ops_acquisition_listing_invitation'){
   if(!scoped?.reviewedProvinceOnly)D.fail(403,'An approved operational NBC is required.');
   if(['voucher_queue','issue_from_intro','get_queued_voucher','confirm_queued_voucher'].includes(data.operation)){
    return db.runTransaction(async tx=>{
     const current=await nbc.scope(auth,tx),at=clock(),secret=getVoucherKey();
     if(!current?.reviewedProvinceOnly||current.uid!==uid)D.fail(403,'An approved operational NBC is required.');
     if(data.operation==='voucher_queue'){
      let page;
      if(data.introductionId!==undefined){
       if(data.after!==undefined||!Queue.ID.test(data.introductionId||''))D.fail(422,'Select one saved introduction to refresh.');
       const row=await tx.get(doc(Queue.path(uid,data.introductionId)));
       if(!row.exists||!current.provinces.includes(row.data()?.province))D.fail(403,'Choose one of your own recorded introductions.');
       page={docs:[row]};
      }else{
       let q=db.collection(Queue.collection(uid)).orderBy('recordedAt','desc').limit(31);
      if(data.after!==undefined){
       if(!Queue.ID.test(data.after||''))D.fail(422,'Invalid queue cursor.');
       const cursor=await tx.get(doc(Queue.path(uid,data.after)));
       if(!cursor.exists)D.fail(409,'Reload your contacted businesses.');
       q=q.startAfter(cursor);
      }
       page=await tx.get(q);
      }
      const rows=page.docs.slice(0,30);
      const businesses=[],control=await read(Invite.CONTROL,tx),ready=Invite.directReady(control)||Invite.pilotReady(control,current,at);
      for(const row of rows){
       if(!current.provinces.includes(row.data()?.province))continue;
       try{
        const x=await Queue.load({db,tx,scope:current,id:row.id,secret});
        const v=Queue.project(x,row.id,at);
        const registration=await InvitationStatus.lookup({db,tx,target:x.saved.target,now:at,viewer:current});
        const canProceed=registration.state!=='onboarded'&&registration.state!=='review';
        businesses.push({...v,registrationStatus:registration.registrationStatus||'review',approvalStatus:registration.approvalStatus||null,signupAt:registration.signupAt||null,canIssue:canProceed&&ready&&v.state==='awaiting_reply'&&current.manualSenderEnabled===true&&current.manualSender===x.record.sender,canCopy:canProceed&&ready&&v.state==='voucher_issued'&&current.manualSenderEnabled===true&&current.manualSender===x.record.sender,canConfirmSend:['voucher_issued','redeemed','approved'].includes(v.state)&&x.record.voucherKey===x.inviteKey&&!!x.inv?.directChannels?.whatsapp&&!x.inv.directChannels.whatsapp.sentAt&&current.manualSenderEnabled===true&&current.manualSender===x.record.sender});
       }catch(e){
        if(![403,409].includes(e.status))throw e;
        businesses.push({id:row.id,businessName:'Saved introduction — Admin review',province:row.data().province,state:'review',registrationStatus:'review',canIssue:false,canCopy:false});
       }
      }
      return {schema:1,businesses,next:page.docs.length>30?rows.at(-1).id:null};
     }
     const id=data.introductionId;
     if(!Queue.ID.test(id||''))D.fail(422,'Select a recorded introduction.');
     const x=await Queue.load({db,tx,scope:current,id,secret}),{record,saved,inv,inviteKey}=x,target=saved.target,recipient=phone(saved.recipient),sender=current.manualSender;
     if(!sender||sender!==record.sender||sender===recipient)D.fail(403,'The original authorised sender is no longer available. Ask Admin to review.');
     await nbc.checkManualSender(auth,sender,tx);
     if(data.operation==='confirm_queued_voucher'){
      const entry=inv?.directChannels?.whatsapp;
      if(!entry||record.voucherKey!==inviteKey||entry.sender!==sender||entry.recipientHash!==Invite.directContact('whatsapp',recipient)||!entry.ownerReply)D.fail(409,'No matching voucher is available to confirm.');
      if(entry.sentAt)return {recorded:true,alreadyRecorded:true,sentAt:entry.sentAt,timestampBasis:entry.timestampBasis||'actual_send_time'};
      if(data.sentConfirmed!==true)D.fail(422,'Confirm that you actually sent the voucher in WhatsApp.');
      if(!['issued','claimed'].includes(inv.state)||(inv.state==='issued'&&inv.expiresAt<=at))D.fail(409,'Voucher expired or requires review.');
      const person=await read(Pilot.ROOT+'/'+uid,tx),sentByName=String(person?.displayName||inv.consultantName||'Teyza consultant').slice(0,120),listingReport={...inv.reporting,consultantName:sentByName};
      tx.update(doc(Invite.ROOT+'/'+inviteKey),{directChannels:{...inv.directChannels,whatsapp:{...entry,sentAt:at,sentBy:uid,sentByName,recordedAt:at,timestampBasis:'confirmation_time',evidenceStatus:'staff_confirmed_unverified_delivery',format:'text'}}});
      N.recordActivity(db,tx,{uid,id:inv.prospectId,eventId:inviteKey,type:'manual_whatsapp_sent',details:{listingReport,purpose:'listing_voucher_followup',format:'text',sentConfirmed:true,actualSentAt:at,timestampBasis:'confirmation_time',evidenceStatus:'staff_confirmed_unverified_delivery'},at});
      return {recorded:true,sentAt:at,sentByName,timestampBasis:'confirmation_time'};
     }
     const status=Queue.state(x,at);
     if(status!=='awaiting_reply'&&status!=='voucher_issued')D.fail(409,'This business already has a sent, used, expired or review-only voucher. Do not issue another.');
     if(status==='awaiting_reply'&&(data.operation!=='issue_from_intro'||data.ownerRequested!==true))D.fail(422,'Confirm the owner actually requested this voucher.');
     if(await suppressed({phone:recipient},tx))D.fail(409,'This recipient is suppressed. No voucher prepared.');
     const businessStatus=await InvitationStatus.lookup({db,tx,target,now:at});
     if(['onboarded','review'].includes(businessStatus.state))D.fail(409,'Business already registered or requires Admin review.');
     const code=status==='voucher_issued'?Queue.recoverVoucher(secret,x,uid,id):undefined;
     const result=await Invite.prepareDirect({db,tx,auth,scope:current,channel:'whatsapp',recipient,sender,target,note:record.optIn.evidence,ownerReply:{confirmed:true,confirmationOnly:true},...(code?{code}:{}),clock,getAuthUser});
     if(result.newIssue){
      const retained=Queue.retainVoucher(secret,record,uid,id,result.draft.code,result.key);
      tx.set(x.ref,retained);
      tx.set(result.ref,result.record);tx.set(result.lockRef,{inviteId:result.key});
      N.recordActivity(db,tx,{uid,id:result.record.prospectId,eventId:result.key,type:'listing_invite_issued',details:{listingReport:result.record.reporting},at:result.record.issuedAt});
      const reply=result.record.directChannels.whatsapp.ownerReply;
      N.recordActivity(db,tx,{uid,id:result.record.prospectId,eventId:result.key,type:'listing_positive_reply',details:{channel:'whatsapp',listingReport:result.record.reporting,actualResponseAt:reply.recordedAt,timestampBasis:'confirmation_time'},at:result.record.issuedAt});
     }
     return {draft:result.draft,recorded:true,issuedAt:result.record.issuedAt};
    });
   }
   const channel=choose(data.channel,['whatsapp','email'],'invitation channel'),recipient=channel==='whatsapp'?phone(data.recipient):email(data.recipient);
   if(!recipient)D.fail(422,'Enter the independently confirmed recipient.');
   const operation=choose(data.operation??'prepare',['prepare_introduction','confirm_introduction','record_manual_introduction','prepare','confirm'],'invitation action');
   return db.runTransaction(async tx=>{
    const current=await nbc.scope(auth,tx);
    if(!current?.reviewedProvinceOnly)D.fail(403,'An approved operational NBC is required.');
    const sender=channel==='whatsapp'?current.manualSender:email((await getAuthUser(uid))?.email);
    if(!sender||sender===recipient)D.fail(403,'Use an authorised company sender.');
    if(channel==='whatsapp')await nbc.checkManualSender(auth,sender,tx);
    if(channel==='email'&&!sender.endsWith('@teyza.co.za'))D.fail(403,'Use your verified Teyza company email account.');
    if(operation==='record_manual_introduction'){
     // Recover an actual manual first introduction, not a voucher send.
     // The operator must attest the exact approved caption, artwork, sender,
     // original consent and actual send time; no synthetic preparation time.
     if(channel!=='whatsapp'||data.code!==undefined||data.sentConfirmed!==true||data.imageConfirmed!==true||data.ownerOptIn!==true||data.independentConfirmed!==true)D.fail(422,'Confirm the actual first introduction, original permission and independently verified details.');
     const target={name:clean(data.name,'business name',120),address:clean(data.address,'business address',250),province:choose(data.province,provinces,'province'),placeId:placeId(data.placeId),area:clean(data.area,'confirmed business township or area',130),category:choose(data.category,categories,'business category')};
     nbc.checkProvince(current,target.province);
     const note=clean(data.consentNote,'owner permission and independent source evidence',300);
     const result=await Invite.recordManualIntroduction({db,tx,auth,scope:current,channel,recipient,sender,target,note,data,clock,getAuthUser});
     const id=result.confirmation.introductionId,x=Queue.attach(getVoucherKey(),result.record,uid,id,target,recipient);
     // Read status before any transaction writes. Registration can happen
     // between the original send and its recording; preserve that history.
     const registration=await InvitationStatus.lookup({db,tx,target,now:clock(),viewer:current});
     if(result.newSend||x!==result.record)tx.set(result.ref,x);
     tx.set(doc(Queue.path(uid,id)),Queue.index(x,id));
     if(result.newSend)N.recordActivity(db,tx,{uid,id:x.prospectId,eventId:id,type:'manual_whatsapp_sent',details:{listingReport:{...x.reporting,consultantName:x.sentByName},purpose:'listing_introduction',format:'image_caption',imageConfirmed:true,actualSentAt:x.sentAt,evidenceStatus:'staff_confirmed_unverified_delivery'},at:x.recordedAt});
     return {...result.confirmation,registrationStatus:registration.registrationStatus||'review',approvalStatus:registration.approvalStatus||null,signupAt:registration.signupAt||null};
    }
    if(operation==='confirm_introduction'){
     if(data.code!==undefined)D.fail(422,'An initial introduction must not contain a voucher.');
     const target={name:clean(data.name,'business name',120),address:clean(data.address,'business address',250),province:choose(data.province,provinces,'province')};
     nbc.checkProvince(current,target.province);
     const result=await Invite.confirmIntroduction({db,tx,auth,scope:current,channel,recipient,sender,target,data,clock});
     const registration=await InvitationStatus.lookup({db,tx,target:{...target,placeId:placeId(data.placeId)},now:clock(),viewer:current});
     if(result.newSend){
      tx.set(result.ref,result.record);
      if(channel==='whatsapp'&&result.record.contactCipher)tx.set(doc(Queue.path(uid,data.introductionId)),Queue.index(result.record,data.introductionId));
      const x=result.record,listingReport={...x.reporting,consultantName:x.sentByName};
      N.recordActivity(db,tx,{uid,id:x.prospectId,eventId:data.introductionId,type:channel==='email'?'email_sent':'manual_whatsapp_sent',details:{listingReport,...(channel==='email'?{status:'staff_confirmed_in_zoho_sent',reference:x.sentReference,kind:'listing_introduction',sentAt:x.sentAt}:{purpose:'listing_introduction',format:'image_caption',imageConfirmed:true,actualSentAt:x.sentAt,evidenceStatus:'staff_confirmed_unverified_delivery'})},at:x.recordedAt});
     }
     return {...result.confirmation,registrationStatus:registration.registrationStatus||'review',approvalStatus:registration.approvalStatus||null,signupAt:registration.signupAt||null};
    }
    if(operation==='confirm'){
     const code=data.code;
     if(typeof code!=='string'||!/^[A-Za-z0-9_-]{22}$/.test(code))D.fail(422,'Use the original invitation reference.');
     const key=hash(code),ref=doc(Invite.ROOT+'/'+key),inv=await read(ref.path,tx),entry=inv?.directChannels?.[channel],at=clock();
     if(inv?.source!=='direct_owner_invitation'||inv.consultantUid!==uid||!current.provinces.includes(inv.province)||!entry||entry.sender!==sender||entry.recipientHash!==Invite.directContact(channel,recipient))D.fail(403,'This is not your prepared invitation.');
     const target={name:clean(data.name,'business name',120),address:clean(data.address,'business address',250),province:choose(data.province,provinces,'province')};
     if(Invite.identity(target.name,target.address,target.province)!==inv.identity)D.fail(409,'The original reference belongs to another business.');
     const lock=await read(Invite.ROOT+'/direct_'+inv.identity,tx);
     if(lock?.inviteId!==key)D.fail(409,'The original invitation requires Admin review.');
     if(entry.sentAt)return {recorded:true,alreadyRecorded:true,sentAt:entry.sentAt,sentByName:entry.sentByName||inv.consultantName||''};
     if(data.sentConfirmed!==true||!Number.isSafeInteger(data.actualSentAt)||data.actualSentAt<entry.preparedAt-60000||data.actualSentAt>at||data.actualSentAt>inv.expiresAt||data.actualSentAt<at-7*86400000)D.fail(422,'Confirm the actual send time.');
     if(channel==='whatsapp'&&(data.imageConfirmed!==true||data.artworkId!==inv.listingOffer.artworkId))D.fail(422,'Confirm the exact picture and caption were sent together.');
     const reference=channel==='email'?clean(data.sentReference,'Zoho Sent reference',180):null;
     const person=await read(Pilot.ROOT+'/'+uid,tx),sentByName=String(person?.displayName||inv.consultantName||'Teyza consultant').slice(0,120);
     const listingReport={...(inv.reporting||Invite.reporting(target,inv.consultantName)),consultantName:sentByName};
     tx.update(ref,{directChannels:{...inv.directChannels,[channel]:{...entry,sentAt:data.actualSentAt,sentBy:uid,sentByName,recordedAt:at,evidenceStatus:'staff_confirmed_unverified_delivery',...(reference?{sentReference:reference}:{imageConfirmed:true})}}});
     N.recordActivity(db,tx,{uid,id:inv.prospectId,eventId:key,type:channel==='email'?'email_sent':'manual_whatsapp_sent',details:{listingReport,...(channel==='email'?{status:'staff_confirmed_in_zoho_sent',reference,kind:'listing_voucher_followup',sentAt:data.actualSentAt}:{purpose:'listing_voucher_followup',format:'image_caption',imageConfirmed:true,actualSentAt:data.actualSentAt,evidenceStatus:'staff_confirmed_unverified_delivery'})},at});
     return {recorded:true,sentAt:data.actualSentAt,sentByName,communicationPurpose:'listing_voucher_followup'};
    }
    if(data.ownerOptIn!==true||data.independentConfirmed!==true)D.fail(422,'Record actual owner consent and independently confirmed business/contact details.');
    if(await suppressed(channel==='email'?{email:recipient}:{phone:recipient},tx))D.fail(409,'This recipient is suppressed. No invitation prepared.');
    const target={name:clean(data.name,'business name',120),address:clean(data.address,'business address',250),province:choose(data.province,provinces,'province'),placeId:placeId(data.placeId),area:clean(data.area,'confirmed business township or area',130),category:choose(data.category,categories,'business category')};
    nbc.checkProvince(current,target.province);
    const businessStatus=await InvitationStatus.lookup({db,tx,target,now:clock()});
    if(businessStatus.state==='onboarded')D.fail(409,'This business is already on board. Do not issue another invitation.');
    if(businessStatus.state==='review')D.fail(409,'Business registration or existing invitation needs Admin review. Do not issue another invitation.');
    const note=clean(data.consentNote,'owner permission and independent source evidence',300);
    const context={db,tx,auth,scope:current,channel,recipient,sender,target,note,clock,getAuthUser};
    if(operation==='prepare_introduction'){
     if(data.code!==undefined||businessStatus.state==='prepared')D.fail(409,'An exclusive voucher is already prepared. Review that voucher instead.');
     const intro=await Invite.prepareIntroduction(context);
     if(channel==='whatsapp'){
      const introId=Invite.introductionId(Invite.identity(target.name,target.address,target.province),channel);
      const retained=Queue.attach(getVoucherKey(),intro.record,uid,introId,target,recipient);
      if(intro.newPreparation||retained!==intro.record)tx.set(intro.ref,retained);
      if(intro.confirmation)tx.set(doc(Queue.path(uid,introId)),Queue.index(retained,introId));
     }else if(intro.newPreparation)tx.set(intro.ref,intro.record);
     return intro.confirmation?{confirmation:intro.confirmation}:{draft:intro.draft};
    }
    if(channel==='whatsapp'&&data.code===undefined)D.fail(422,'Select a previously sent introduction in Prepare manual voucher. No business details need to be entered again.');
    if(data.code!==undefined&&(typeof data.code!=='string'||!/^[A-Za-z0-9_-]{22}$/.test(data.code)))D.fail(422,'Invalid original reference.');
    const result=await Invite.prepareDirect({...context,ownerReply:{confirmed:data.ownerRequested===true,actualResponseAt:data.actualResponseAt,note:clean(data.replyNote,'positive owner reply evidence',300)},code:data.code});
    // No prospect/seller creation, no daily NBC cap and no external send.
    tx.set(result.ref,result.record);tx.set(result.lockRef,{inviteId:result.key});
    if(result.newIssue){
     N.recordActivity(db,tx,{uid,id:result.record.prospectId,eventId:result.key,type:'listing_invite_issued',details:{listingReport:result.record.reporting},at:result.record.issuedAt});
     const reply=result.record.directChannels[channel].ownerReply;
     N.recordActivity(db,tx,{uid,id:result.record.prospectId,eventId:result.key,type:'listing_positive_reply',details:{channel,listingReport:result.record.reporting,actualResponseAt:reply.actualResponseAt},at:result.record.issuedAt});
    }
    return {draft:result.draft};
   });
  }
  if(action==='ops_acquisition_nbc_registration_invite'){
   if(!scoped?.reviewedProvinceOnly)D.fail(403,'An approved operational NBC is required.');
   const operation=data.operation??'issue';
   if(!['issue','prepare_whatsapp','confirm_whatsapp'].includes(operation))D.fail(422,'Choose a valid invitation action.');
   if(operation==='issue'&&data.ownerRequested!==true)D.fail(403,'Confirm the business owner requested an invitation code.');
   const id=D.id(data.id);
   return db.runTransaction(async tx=>{
    const ref=doc(collection+'/'+id),p=await read(ref.path,tx);
    if(!p||p.revision!==data.revision)D.fail(409,'Refresh this business before preparing an invitation.');
    await nbc.checkProspect(auth,p,tx);
    if(await suppressed(p,tx)||p.manualIntroductionReservation?.status==='reserved'||Object.values(p.outbound||{}).some(v=>['queued','sending'].includes(v?.status)))D.fail(409,'Resolve contact suppression or outstanding outreach first.');
    if(operation!=='issue'){
     const sender=phone(data.sender),at=clock(),confirm=operation==='confirm_whatsapp';
     await nbc.checkManualSender(auth,sender,tx);
     const h=await Invite.prepareOfferHandoff({db,tx,auth,p,id,code:data.code,sender,at,confirm});
     if(confirm){
      if(data.sentConfirmed!==true||data.imageConfirmed!==true||data.artworkId!==h.draft.artworkId||!Number.isSafeInteger(data.actualSentAt)||data.actualSentAt>at||data.actualSentAt<h.handoff.preparedAt-60000||data.actualSentAt<at-7*86400000)D.fail(422,'Confirm the exact image and caption were actually sent, with the actual send time.');
      tx.update(h.ref,{whatsappHandoff:{...h.handoff,sentAt:data.actualSentAt,sentBy:uid,recordedAt:at,evidenceStatus:'staff_confirmed_unverified_delivery'}});
      tx.update(ref,{revision:p.revision+1,updatedAt:at,lastActivityAt:at,lastActivityBy:uid,contactedAt:p.contactedAt||at,lastWhatsAppContactAt:at});
      event(tx,id,uid,'manual_whatsapp_sent',{purpose:'listing_voucher_followup',channel:'whatsapp',sender,artworkId:h.draft.artworkId,format:'image_caption',imageConfirmed:true,actualSentAt:data.actualSentAt,evidenceStatus:'staff_confirmed_unverified_delivery',note:'NBC confirmed the listing offer image and caption were sent together.'});
      return {recorded:true,revision:p.revision+1};
     }
     if(!h.inv.whatsappHandoff){
      tx.update(h.ref,{whatsappHandoff:h.handoff});
      event(tx,id,uid,'listing_offer_whatsapp_prepared',{channel:'whatsapp',artworkId:h.draft.artworkId,note:'Authorised recipient and opt-in checked; no send recorded.'});
     }
     return {draft:h.draft,revision:p.revision};
    }
    const invite=await Invite.prepareIssue({db,tx,auth,p,id,clock,getAuthUser,requireListingOffer:data.requireListingOffer===true});
    tx.set(invite.ref,invite.record);
    tx.update(ref,{registrationInviteId:invite.key,revision:p.revision+1,updatedAt:clock()});
    event(tx,id,uid,'registration_invite_prepared',{note:invite.offerDraft?'Owner requested the business listing offer. Reference prepared; no message sent.':'Owner requested an optional registration referral code. No message sent.',...(invite.offerDraft?{listingOfferCampaign:invite.record.listingOffer.campaign}:{})});
    return {code:invite.code,expiresAt:invite.record.expiresAt,...(invite.offerDraft?{offerDraft:invite.offerDraft}:{})};
   });
  }
  if(action==='ops_acquisition_localities'){nbc.checkProvince(scoped,data.province);if(scoped?.reviewedProvinceOnly)return {localities:[],more:false,referenceOnly:true,requiresCurrentBoundaryReview:true,manualReviewRequired:true};return geographyLookup.search(data.province,data.query);}
  if(action==='ops_acquisition_locality_browse'){nbc.checkProvince(scoped,data.province);if(scoped?.reviewedProvinceOnly)return {schema:1,province:data.province,query:'',offset:0,nextOffset:null,localities:[],referenceOnly:true,requiresCurrentBoundaryReview:true,manualReviewRequired:true};return geographyLookup.browse(data.province,data.query??'',data.offset??0);}
  if(action==='ops_acquisition_command_page'){
   if(auth.teyzaAcquisitionAdmin===true){return commandPage(data,30,auth);}
   if(data.preferSummary===true||data.summaryGeneration!==undefined){const summary=await S.readSummaryPage({db,data,clock});if(summary)return summary;}
   return commandPage(data);
  }
  if(action==='ops_acquisition_list'){
   let q=db.collection(collection);if(scoped)q=q.where('assignedTo','==',uid);q=q.orderBy('__name__').limit(31);
   if(data.after)q=q.startAfter(D.id(data.after));
   const asOf=clock();
   const [page,caps]=await Promise.all([db.runTransaction(async tx=>{
    const current=await nbc.scope(auth,tx);
    const result=await tx.get(q),rows=result.docs.slice(0,30),visible=rows.filter(s=>nbc.allowed(current,s.data())),loader=await snapshotLoader(visible,tx,asOf);
    return {prospects:await Promise.all(visible.map(s=>view(s.id,s.data(),tx,asOf,loader))),next:result.docs.length>30?rows[29].id:null,...(current?{scope:current}:{})};
   },{readOnly:true}),communications.caps()]);
   return {schema:1,...page,...(await (async()=>{const control=await read(Invite.CONTROL);return {directListingInvitationsSupported:true,directInvitationStatusSupported:true,directVoucherQueueSupported:true,directListingInvitationReady:Invite.directReady(control)||Invite.pilotReady(control,page.scope,asOf),directListingAcceptancePilot:Invite.pilotReady(control,page.scope,asOf),listingOfferReady:Boolean(Invite.offerTerms(control)),...(Pilot.adapted(auth)?{registrationInvitationsEnabled:control?.enabled===true}:{})};})()),communications:Pilot.adapted(auth)?Object.fromEntries(Object.entries(caps).map(([c,items])=>[c,Object.fromEntries(Object.keys(items).map(k=>[k,false]))])):caps};
  }
  if(action==='ops_acquisition_place_matches'){
   if(!Array.isArray(data.placeIds)||data.placeIds.length>30)D.fail(422,'Check at most 30 displayed business references.');
   const ids=[...new Set(data.placeIds.map(placeId))].filter(Boolean);
   const matches=await Promise.all(ids.map(async key=>{
    const link=await read(placeLinks+'/'+hash(key));
    if(!link?.prospectId)return null;
    if(auth.teyzaAcquisitionAdmin===true){const p=await read(collection+'/'+link.prospectId);if(!p||!nbc.allowed(await nbc.scope(auth),p))return null;}
    return {placeId:key,id:link.prospectId};
   }));
   return {matches:matches.filter(Boolean)};
  }
  if(action==='ops_acquisition_create'){
   if(data.authorisedSource!==true)D.fail(422,'Confirm that Teyza may retain these business contact details.');
   const name=clean(data.name,'business name',120),area=clean(data.area,'township or area',100),address=clean(data.address,'business street address or landmark',220);
   // Legacy pilot clients remain compatible until their Admin UI is updated. Their
   // municipality is deliberately not guessed; new national entries require confirmation.
   const national=data.province!==undefined||data.municipality!==undefined;
   const city=national?clean(data.city,'town or city',100):choose(data.city,cities,'legacy pilot city');
   const province=national?choose(data.province,provinces,'province'):legacyProvince[city];nbc.checkProvince(scoped,province);
   const municipality=national?clean(data.municipality,'municipality',100):'';
   if(national&&data.geographyConfirmed!==true)D.fail(422,'Confirm the business province, municipality and township.');
   const category=choose(data.category,categories,'business category'),source=choose(data.source,sources,'source');
   const sourceReference=clean(data.sourceReference,'source and permission to retain details',240);
   const contact={phone:phone(data.phone),email:email(data.email),website:website(data.website)};
   contact.phoneKind=phoneKind(data.phoneKind,contact.phone);
   contact.contactNote=contactNote(contact);
   const googlePlaceId=placeId(data.googlePlaceId);
   if(googlePlaceId&&data.independentSourceConfirmed!==true)D.fail(422,'Confirm the saved details using an independent permitted source, not Google Maps alone.');
   const initialChannels=data.initialConsentChannels??[];
   if(!Array.isArray(initialChannels)||initialChannels.length>2||new Set(initialChannels).size!==initialChannels.length||initialChannels.some(c=>!['email','whatsapp'].includes(c)||!contactValue(contact,c)))D.fail(422,'Select only channels with recorded contact details.');
   const initialNote=initialChannels.length?clean(data.initialConsentNote,'actual owner opt-in evidence',500):'';
   if(initialChannels.length&&data.initialConsentConfirmed!==true)D.fail(422,'Confirm actual owner opt-in for each selected channel.');
   if(scoped?.reviewedProvinceOnly&&data.localityId)D.fail(422,'Use independently confirmed location text. National locality identifiers are not certified.');
   const geo=await allocation(data,province,municipality,area);
   const key=identityKey(province,name,address),keyRef=doc(identityLinks+'/'+key);
   const legacyId=hash([city,area,address,name].map(norm).join('|'));
   const id=national?hash([province,city,area,address,name].map(norm).join('|')):legacyId,ref=doc(collection+'/'+id);
   const saved=await db.runTransaction(async tx=>{
    const currentScope=await nbc.scope(auth,tx);nbc.checkProvince(currentScope,province);
    const old=await tx.get(ref);
    const historic=national?await tx.get(doc(collection+'/'+legacyId)):old;
    const identity=await tx.get(keyRef);
    if(identity.exists||historic.exists)D.fail(409,'This business already exists or needs identity review. Open the existing record.');
    await checkLegacyIdentity(tx,province,name,address,id);
    const placeRef=googlePlaceId?doc(placeLinks+'/'+hash(googlePlaceId)):null;
    const placeLink=placeRef?await tx.get(placeRef):null;
    if(placeLink?.exists)D.fail(409,'This listing already has an added business. Search again and open its existing record.');
    if(old.exists)D.fail(409,'This business already exists for the same name and location. Open its existing record.');
    if(initialChannels.length&&await suppressed(contact,tx))D.fail(409,'Contact is suppressed. Do not record new marketing consent here.');
    const permissions=Object.fromEntries(initialChannels.map(c=>[c,{granted:true,recordedAt:clock(),recordedBy:uid}]));
    const p={name,city,area,...geo,identityKey:key,historyVersion:1,address,category,source,sourceReference,...contact,googlePlaceId,stage:'identified',permissions,optedOut:false,nextFollowUpAt:null,
     sellerUid:null,assignedTo:currentScope?.reviewedProvinceOnly?'':uid,createdBy:uid,createdByNbcUid:currentScope?.reviewedProvinceOnly?uid:null,createdAt:clock(),updatedAt:clock(),lastActivityAt:clock(),lastActivityBy:uid,revision:0};
    tx.set(ref,p);tx.set(keyRef,{prospectId:id,province,createdAt:clock(),createdBy:uid});if(placeRef)tx.set(placeRef,{prospectId:id,linkedAt:clock(),linkedBy:uid});event(tx,id,uid,'created',{nbcCreated:currentScope?.reviewedProvinceOnly===true,contactNote:contact.contactNote,province,municipality:geo.municipality,localityId:geo.localityId||null,...(geo.candidateGeography?{candidateGeography:geo.candidateGeography}:{})});for(const channel of initialChannels)event(tx,id,uid,'permission',{channel,note:initialNote});return p;
   });
   if(scoped?.reviewedProvinceOnly)return {submittedForReview:true};
   return {prospect:await view(id,saved)};
  }
  const id=D.id(data.id),ref=doc(collection+'/'+id);
  // Manual acquisition is deliberately not a provider send. Require a fresh
  // server-side permission/suppression/history check for both the draft and
  // subsequent staff attestation. A wa.me link cannot select the logged-in
  // WhatsApp account or prove that a message was sent.
  async function manualDraft(p,tx){
   const purpose=choose(data.purpose,manualPurposes,'manual WhatsApp purpose'),sender=phone(data.sender);
   if(!sender||sender===officialMetaSender||sender===p.phone)D.fail(422,'Choose the separate Teyza manual WhatsApp Business number, not the Meta sender or recipient.');
   await nbc.checkManualSender(auth,sender,tx);
   if(!p.phone||p.optedOut===true||await suppressed(p,tx)||p.permissions?.whatsapp?.granted!==true)D.fail(409,'Record current owner WhatsApp permission and a permitted number first.');
   if(['not_interested','closed'].includes(p.stage)||p.response==='declined')D.fail(409,'This business is closed or declined. Do not send another introduction or reminder.');
   if(p.manualWhatsApp?.[purpose]?.sentAt)D.fail(409,'Manual message already recorded. Review history before sending again.');
   const name=String(p.name||'Business').replace(/[\u0000-\u001f\u007f]+/g,' ').trim();
   if(purpose==='introduction'){
    const central=await read('teyzaNbcControl/whatsappInbox',tx);
    if(central?.introduction?.enabled===true&&central.prospectIds?.includes(id))D.fail(409,'This business uses the central WhatsApp introduction pilot. Do not send a separate manual introduction.');
    const history=await historical(id,p,tx,clock());
    if(R.priorOutreach({...p,...history}))D.fail(409,'Prior outreach or registration exists. Do not send another initial introduction.');
    // One recipient can appear under multiple saved businesses. Never expose
    // their identities to another consultant; hold shared-contact conflicts.
    const marker=await read('teyzaBusinessIntroductionRecipients/'+hash(p.phone),tx);
    if(marker&&!(marker.status==='reserved'&&marker.prospectId===id&&marker.actorUid===uid&&marker.sender===sender&&p.manualIntroductionReservation?.status==='reserved'&&p.manualIntroductionReservation.actorUid===uid))D.fail(409,'An introduction is already reserved or recorded for this recipient. Ask Admin to review the contact history.');
    const q=db.collection(collection).where('phone','==',p.phone).limit(51),matches=await(tx?tx.get(q):q.get());
    if(matches.docs.length>50||matches.docs.some(row=>{if(row.id===id)return false;const v=row.data();return Boolean(v.manualWhatsApp?.introduction?.sentAt||v.lastWhatsAppContactAt||['queued','sending','accepted','review_required'].includes(v.outbound?.whatsapp_invitation?.status));}))D.fail(409,'Shared contact has previous WhatsApp activity or needs review. Do not send another introduction.');
    return {purpose,sender,recipient:p.phone,text:['Good day '+name+' team! 👋','Welcome to Teyza! 🌱 We help South African local businesses become easier to discover. Joining and verification are free. Once approved, you can explore advertising and eligible selling opportunities.','Would you like help joining Teyza? Reply YES for assistance or STOP to opt out.','Teyza Business Growth Team · https://teyza.co.za'].join('\n\n'),artworkId:'teyza-benefits-'+(categories.includes(p.category)?p.category:'other')+'-v1.png'};
   }
   const kind=purpose.slice('email_notice_'.length),direct=p.outbound?.['email_'+kind],manual=p.emailHistory?.[kind];
   const accepted=direct?.status==='accepted'&&typeof direct.providerId==='string'&&direct.providerId&&Number.isSafeInteger(direct.acceptedAt)&&direct.acceptedAt<=clock();
   const verified=manual?.status==='staff_confirmed_in_zoho_sent'&&Number.isSafeInteger(manual.sentAt)&&manual.sentAt<=clock()&&typeof manual.reference==='string'&&manual.reference;
   if(!p.email||!accepted&&!verified)D.fail(409,'Wait for Zoho acceptance or verify the email in Zoho Sent before reminding the owner. Queued or uncertain sends are not evidence.');
   if(kind==='welcome'){
    const a=p.sellerUid?await read('teyzaSellerAccounts/'+p.sellerUid,tx):null;
    if(!a||a.uid!==p.sellerUid||a.deletionPending===true||norm(a.shopName)!==norm(p.name)||norm(a.ownerEmail)!==norm(p.email))D.fail(409,'The linked business account and owner email must still match.');
   }
   return {purpose,sender,recipient:p.phone,text:['Good day '+name+' team! 🌱',kind==='welcome'?'Your Teyza registration welcome email has been sent to your recorded email address.':'Your Teyza information and getting-started guide has been sent to your recorded email address.','Please check your inbox (and spam folder if necessary). Reply if you need help with the app or your business profile.','Teyza Business Growth Team · Reply STOP to opt out.'].join('\n\n')};
  }
  if(action==='ops_acquisition_manual_whatsapp'){
   return db.runTransaction(async tx=>{
    const p=await read(collection+'/'+id,tx);if(!p)D.fail(404,'Business prospect not found.');await nbc.checkProspect(auth,p,tx);
    if(p.revision!==data.revision)D.fail(409,'Refresh this record before preparing a message.');
    const draft=await manualDraft(p,tx);
    if(draft.purpose!=='introduction'||auth.teyzaAcquisitionAdmin!==true)return {draft,revision:p.revision};
    const markerRef=doc('teyzaBusinessIntroductionRecipients/'+hash(draft.recipient)),marker=await read(markerRef.path,tx),draftHash=hash(JSON.stringify(draft));
    if(marker){if(marker.draftHash!==draftHash)D.fail(409,'Reserved introduction changed. Ask Admin to review it.');return {draft,revision:p.revision,reserved:true};}
    if(data.reserveConfirmed!==true)D.fail(422,'Confirm reserving this one permitted introduction before preparing the message.');
    const reservation={status:'reserved',prospectId:id,actorUid:uid,sender:draft.sender,recipient:draft.recipient,artworkId:draft.artworkId,draftHash,reservedAt:clock()};
    tx.set(markerRef,reservation);tx.update(ref,{manualIntroductionReservation:reservation,revision:p.revision+1,updatedAt:clock(),lastActivityAt:clock(),lastActivityBy:uid});
    event(tx,id,uid,'manual_whatsapp_reserved',{channel:'whatsapp',purpose:'introduction',sender:draft.sender,artworkId:draft.artworkId,note:'Reserved once-off introduction; no message sent.'});
    return {draft,revision:p.revision+1,reserved:true};
   });
  }
  if(action==='ops_acquisition_send'){
   if(Pilot.adapted(auth))D.fail(403,'Direct provider outreach is not enabled for NBC employee accounts. Use the reviewed manual contact workflow.');
   if(data.kind==='invitation'){
    const p=await read(collection+'/'+id);if(!p)D.fail(404,'Business prospect not found.');await nbc.checkProspect(auth,p);
    // enqueue independently rechecks the exact revision and consent in a
    // transaction. No second initial invitation after historical outreach.
    if(R.priorOutreach({...p,...await historical(id,p,null,clock())}))D.fail(409,'Prior outreach or progress exists. Review contact history instead of sending another initial invitation.');
   }
   return communications.enqueue(uid,id,data,async(p,tx)=>{await nbc.checkProspect(auth,p,tx);if(data.kind==='invitation'){const central=await read('teyzaNbcControl/whatsappInbox',tx);if(central?.introduction?.enabled===true&&central.prospectIds?.includes(id))D.fail(409,'Use the allocated central WhatsApp introduction pilot for this business.');if(p.manualIntroductionReservation||await read('teyzaBusinessIntroductionRecipients/'+hash(p.phone||''),tx)||R.priorOutreach({...p,...await historical(id,p,tx,clock())}))D.fail(409,'Prior outreach, reserved introduction or progress exists. Review contact history instead of sending another initial invitation.');}});
  }
  if(action==='ops_acquisition_detail'){
   const p=await read(collection+'/'+id);if(!p)D.fail(404,'Business prospect not found.');await nbc.checkProspect(auth,p);
   const result=await db.collection(eventsPath(id)).orderBy('createdAt','desc').limit(26).get();
   const prospect=await view(id,p);
   if(typeof p.registrationInviteId==='string'&&/^[a-f0-9]{64}$/.test(p.registrationInviteId)){
    const invitation=await read(Invite.ROOT+'/'+p.registrationInviteId);
    if(invitation?.prospectId===id)prospect.listingInvitation=Invite.tracking(invitation);
   }
   // Read only cases belonging to this genuinely linked seller. Do not copy message contents.
   let support=[],moreSupport=false;
   if(auth.teyzaAcquisitionAdmin!==true&&prospect.seller&&prospect.seller.status!=='review_required'){
    const cases=await db.collection('teyzaSupportTickets').where('ownerUid','==',p.sellerUid).limit(26).get();
    support=cases.docs.slice(0,25).filter(s=>s.data().ownerUid===p.sellerUid).map(s=>{
     const v=s.data();return {id:s.id,subject:String(v.subject||'Support request').slice(0,140),status:String(v.status||'open').slice(0,40),source:v.source==='seller_admin_chat'?'conversation':'case',updatedAt:v.updatedAt||null};
    });moreSupport=cases.docs.length>25;
   }
   return {prospect,events:result.docs.slice(0,25).map(s=>({id:s.id,...s.data()})),moreEvents:result.docs.length>25,support,moreSupport};
  }
  if(action==='ops_acquisition_event'){
   const type=choose(data.type,['permission','contact','contact_update','geography_update','response','app_download','commercial_interest','progress','opt_out','email_sent','help_requested','help_replied','help_resolved','manual_whatsapp_opened','manual_whatsapp_sent','manual_whatsapp_response','manual_whatsapp_reservation_review'],'activity');
   const note=clean(data.note,'activity note or consent evidence',500);
   if(data.confirmed!==true)D.fail(422,'Confirm this is an accurate record of an actual event.');
   if(type==='geography_update'&&scoped?.reviewedProvinceOnly)D.fail(403,'Full Admin reviews geographic corrections.');
   // Resolve an official reference before a Firestore transaction; transaction retries never call external GIS.
   const proposedGeo=type==='geography_update'?await allocation(data,choose(data.province,provinces,'province'),clean(data.municipality,'municipality',100),clean(data.township||'','township',100,false)):null;
   const saved=await db.runTransaction(async tx=>{
    const snap=await tx.get(ref);if(!snap.exists)D.fail(404,'Business prospect not found.');
    const p=snap.data();await nbc.checkProspect(auth,p,tx);
    if(p.revision!==data.revision)D.fail(409,'This record changed. Refresh before saving.');
    const blocked=p.optedOut===true||await suppressed(p,tx);
    const stamp=clock(),update={updatedAt:stamp,lastActivityAt:stamp,lastActivityBy:uid,revision:p.revision+1};
    let details={note};
    if(type==='contact_update'){
     if(blocked)D.fail(409,'Do not contact: an opt-out is recorded. Contact details cannot be changed here.');
     if(data.authorisedSource!==true)D.fail(422,'Confirm the independently sourced contact details may be retained.');
     const additions={phone:phone(data.phone),email:email(data.email),website:website(data.website)};
     const fields=Object.keys(additions).filter(k=>!!additions[k]);
     if(!fields.length)D.fail(422,'Enter at least one missing contact detail.');
     if(fields.some(k=>!!p[k]))D.fail(409,'Only missing contact details may be added. Existing destinations and permissions cannot be replaced here.');
     if(await suppressed({...p,...Object.fromEntries(fields.map(k=>[k,additions[k]]))},tx))D.fail(409,'Contact is suppressed. Do not add it to this business.');
     for(const key of fields)update[key]=additions[key];
     if(fields.includes('phone'))update.phoneKind=phoneKind(data.phoneKind,additions.phone);
     update.contactNote=contactNote({...p,...update});
     details={...details,fields,contactNote:update.contactNote};
    }
    if(type==='geography_update'){
     if(data.geographyConfirmed!==true)D.fail(422,'Confirm the business geography using a permitted source.');
     const previous=geography(p);
     if(!previous.geographyNeedsReview)D.fail(409,'Official geography is already allocated; escalate corrections for review.');
     if(proposedGeo.candidateGeography&&(p.localityId||p.municipalityCode||p.townshipCode))D.fail(409,'An existing locality identifier must be reviewed independently; historical preview cannot replace it.');
     if(previous.province&&previous.province!==proposedGeo.province)D.fail(409,'Province correction requires identity review; existing history is preserved.');
     const key=identityKey(proposedGeo.province,p.name,p.address),keyRef=doc(identityLinks+'/'+key),identity=await tx.get(keyRef);
     if(identity.exists&&identity.data().prospectId!==id)D.fail(409,'Another prospect has the same identity. Review both records; never merge automatically.');
     await checkLegacyIdentity(tx,proposedGeo.province,p.name,p.address,id);
     Object.assign(update,proposedGeo,{township:proposedGeo.township||p.area,identityKey:key,geographyPilotReview:null});
     if(p.candidateGeography&&!proposedGeo.candidateGeography)update.candidateGeography=null;
     details={...details,province:update.province,municipality:update.municipality,localityId:update.localityId||null,...(proposedGeo.candidateGeography?{candidateGeography:proposedGeo.candidateGeography}:{})};
     if(!identity.exists)tx.set(keyRef,{prospectId:id,province:update.province,createdAt:stamp,createdBy:uid});
    }
    if(type==='manual_whatsapp_reservation_review'){
     if(auth.teyzaAdmin!==true||auth.teyzaAcquisitionAdmin===true)D.fail(403,'Full Admin reviews uncertain manual sends.');
     const reservation=p.manualIntroductionReservation,markerRef=doc('teyzaBusinessIntroductionRecipients/'+hash(p.phone||'')),marker=await read(markerRef.path,tx);
     if(reservation?.status!=='reserved'||marker?.status!=='reserved'||marker.prospectId!==id||marker.actorUid!==reservation.actorUid||data.noSendConfirmed!==true)D.fail(409,'Verify the original WhatsApp account and confirm no message was sent.');
     const reviewed={...reservation,status:'closed_without_send',reviewedAt:stamp,reviewedBy:uid,reviewNote:note};
     update.manualIntroductionReservation=reviewed;tx.set(markerRef,{...marker,status:'closed_without_send',reviewedAt:stamp,reviewedBy:uid});details={...details,channel:'whatsapp',purpose:'introduction',sender:reservation.sender};
    }
    if(type==='manual_whatsapp_response'){
     const intro=p.manualWhatsApp?.introduction;
     if(!intro?.sentAt||intro.recipient!==p.phone||!intro.sentSender)D.fail(409,'Record and verify the original manual introduction first.');
     if(auth.teyzaAcquisitionAdmin===true)await nbc.checkManualSender(auth,intro.sentSender,tx);
     if(data.responseConfirmed!==true)D.fail(422,'Confirm the actual reply in the original WhatsApp conversation.');
     const response=choose(data.response,[...responses,'stop'],'actual manual owner response'),actualResponseAt=data.actualResponseAt;
     if(!Number.isSafeInteger(actualResponseAt)||actualResponseAt<(intro.actualSentAt||intro.sentAt)||actualResponseAt>stamp||actualResponseAt<(p.manualIntroductionResponse?.actualResponseAt||0))D.fail(422,'Enter the actual response time after the recorded introduction.');
     if(blocked&&response!=='stop'&&response!=='declined')D.fail(409,'This contact has opted out. Do not resume outreach.');
     const positive=['interested','needs_help'].includes(response),optIn=data.centralOptIn===true;
     if(optIn&&!positive)D.fail(422,'Central assistance opt-in requires an actual interested owner response.');
     const consentNote=optIn?clean(data.centralConsentNote,'explicit permission to continue on the official Teyza number',300):null;
     const already=p.manualIntroductionResponse?.actualResponseAt===actualResponseAt&&p.manualIntroductionResponse.response===response&&p.manualIntroductionResponse.centralOptIn===optIn;
     if(already)D.fail(409,'This response has already been recorded.');
     const newOptIn=optIn&&p.centralHandoffConsent?.granted!==true;
     update.manualIntroductionResponse={response,actualResponseAt,recordedAt:stamp,recordedBy:uid,sender:intro.sentSender,recipient:p.phone,centralOptIn:optIn,note};
     update.response=response==='stop'?'declined':response;update.responseRecordedAt=stamp;
     if(positive){if(p.stage==='identified')update.stage='interested';if(response==='needs_help'&&(!p.help||p.help.state==='resolved'))update.help={state:'open',channel:'whatsapp',requestedAt:stamp,updatedAt:stamp};}
     if(optIn)update.centralHandoffConsent={granted:true,phoneHash:hash(p.phone),recordedAt:stamp,recordedBy:uid,note:consentNote};
     if(response==='declined'||response==='stop'){update.optedOut=true;update.permissions={};update.centralHandoffConsent=null;update.stage='not_interested';update.nextFollowUpAt=null;for(const key of keys(p))tx.set(doc(suppression+'/'+key),{recordedAt:stamp,recordedBy:uid});}
     details={...details,channel:'whatsapp',response,actualResponseAt,sender:intro.sentSender,recipient:p.phone,centralOptIn:optIn,newOptIn,...(consentNote?{centralConsentNote:consentNote}:{}),introActorUid:intro.sentBy};
    }
    if(type==='response'){
     update.response=choose(data.response,responses,'owner response');
     update.responseRecordedAt=stamp;
     if(update.response==='declined'){update.stage='not_interested';update.nextFollowUpAt=null;}
     details={...details,response:update.response};
    }
    if(type==='app_download'){
     if(data.ownerConfirmedDownload!==true)D.fail(422,'Record actual owner confirmation of the download, not a link click.');
     if(p.downloadConfirmedAt)D.fail(409,'A download confirmation is already recorded.');
     update.downloadConfirmedAt=stamp;
     details={...details,source:'owner_confirmed'};
    }
    if(type==='commercial_interest'){
     if(blocked)D.fail(409,'Do not contact: an opt-out is recorded.');
     const a=p.sellerUid?await tx.get(doc('teyzaSellerAccounts/'+p.sellerUid)):null;
     const seller=a?.exists?a.data():null;
     if(!seller||seller.uid!==p.sellerUid||seller.deletionPending===true||seller.approvalStatus!=='approved'||norm(seller.shopName)!==norm(p.name))
      D.fail(409,'Commercial follow-up requires the genuinely linked approved business.');
     update.commercialInterest={kind:choose(data.interest,commercialInterests,'commercial interest'),recordedAt:stamp,recordedBy:uid};
     details={...details,interest:update.commercialInterest.kind};
    }
    if(type==='permission'||type==='contact'){
     if(blocked)D.fail(409,'Do not contact: an opt-out is recorded for this business or contact.');
     const channel=choose(data.channel,channels,'communication channel');
     if(!contactValue(p,channel))D.fail(422,'This prospect has no contact detail for that channel.');
     if(type==='permission'){
      if(data.ownerOptIn!==true)D.fail(422,'Record explicit permission from the owner for this channel.');
      update.permissions={...p.permissions,[channel]:{granted:true,recordedAt:stamp,recordedBy:uid}};
     }else{
      if(p.permissions?.[channel]?.granted!==true)D.fail(409,'Record actual owner permission for this channel first.');
      update.contactedAt=p.contactedAt||stamp;
      if(channel==='whatsapp')update.lastWhatsAppContactAt=stamp;
     }
     details={...details,channel};
    }
    if(type==='manual_whatsapp_opened'||type==='manual_whatsapp_sent'){
     const draft=await manualDraft(p,tx),old=p.manualWhatsApp?.[draft.purpose];
     if(draft.purpose==='introduction'&&auth.teyzaAcquisitionAdmin===true){const reservation=p.manualIntroductionReservation;if(reservation?.status!=='reserved'||reservation.actorUid!==uid||reservation.sender!==draft.sender||reservation.draftHash!==hash(JSON.stringify(draft)))D.fail(409,'Reserve and review the exact introduction before recording activity.');}
     if(type==='manual_whatsapp_sent'&&data.sentConfirmed!==true)D.fail(422,'Confirm the actual sent message in the selected manual WhatsApp account.');
     if(type==='manual_whatsapp_opened'&&old?.openedAt)D.fail(409,'Chat opening already recorded. Record the actual send only after it happens.');
     // Manual Desktop/Web sends have no provider receipt. Keep a staff-attested
     // record, not an assertion of delivery or proof of the actual media bytes.
     let sendEvidence={};
     if(type==='manual_whatsapp_sent'){
      const intro=draft.purpose==='introduction',hasEvidence=data.format!==undefined||data.actualSentAt!==undefined||data.imageConfirmed!==undefined||data.artworkId!==undefined;
      // Restricted consultants must use the new introduction evidence form.
      // Older full-Admin clients can still log legacy sends, clearly labelled.
      if(intro&&(auth.teyzaAcquisitionAdmin===true||hasEvidence)){
       if(data.format!=='image_caption'||data.imageConfirmed!==true||data.artworkId!==draft.artworkId)D.fail(422,'Confirm the reviewed Teyza image and caption were sent together.');
      }
      if(hasEvidence){
       if(data.format!==(intro?'image_caption':'text')||!Number.isSafeInteger(data.actualSentAt)||data.actualSentAt>stamp||data.actualSentAt<stamp-7*86400000)D.fail(422,'Record the actual send date and time within the past seven days.');
       sendEvidence={format:data.format,actualSentAt:data.actualSentAt,recordedAt:stamp,evidenceStatus:'staff_confirmed_unverified_delivery',recipient:draft.recipient,reviewedCaption:draft.text,...(intro?{artworkId:draft.artworkId,imageConfirmed:true}:{})};
      }else sendEvidence={recordedAt:stamp,evidenceStatus:'legacy_staff_confirmed_unverified_delivery',recipient:draft.recipient};
     }
     const entry={...old,purpose:draft.purpose,sender:draft.sender,
      ...(type==='manual_whatsapp_opened'?{openedAt:stamp,openedBy:uid,openedSender:draft.sender}:{sentAt:stamp,sentBy:uid,sentSender:draft.sender,...sendEvidence})};
     update.manualWhatsApp={...p.manualWhatsApp,[draft.purpose]:entry};
     if(type==='manual_whatsapp_sent'){
      update.contactedAt=p.contactedAt||stamp;update.lastWhatsAppContactAt=stamp;
      if(draft.purpose==='introduction'){const reservation=p.manualIntroductionReservation;if(reservation)update.manualIntroductionReservation={...reservation,status:'sent',recordedAt:stamp};tx.set(doc('teyzaBusinessIntroductionRecipients/'+hash(draft.recipient)),{...(reservation||{}),status:'sent',prospectId:id,actorUid:uid,sender:draft.sender,recordedAt:stamp,evidenceStatus:sendEvidence.evidenceStatus});}
     }
     details={...details,channel:'whatsapp',purpose:draft.purpose,sender:draft.sender,...sendEvidence};
    }
    if(type==='email_sent'){
     const kind=choose(data.kind,emailKinds,'email type');
     if(!p.email)D.fail(422,'This business has no email address.');
     if(data.sentConfirmed!==true)D.fail(422,'Confirm the matching email is visible in Zoho Sent.');
     const sentAt=data.sentAt;
     if(!Number.isSafeInteger(sentAt)||sentAt>stamp||sentAt<stamp-366*86400000)D.fail(422,'Enter the actual sent date and time, not a future date.');
     const reference=clean(data.reference,'Zoho Sent reference',180);
     if(p.outbound?.['email_'+kind]||p.emailHistory?.[kind])D.fail(409,'This email type is already recorded. Check the existing history instead of sending again.');
     if(kind==='invitation'){
      if(blocked||p.permissions?.email?.granted!==true)D.fail(409,'Invitation requires recorded email marketing consent and no opt-out.');
      if(p.manualIntroductionReservation?.status==='reserved')D.fail(409,'A manual introduction is reserved. Ask Admin to review before recording a separate invitation.');
     }else if(kind==='onboarding_guide'){
      if(blocked||p.permissions?.email?.granted!==true||!['interested','needs_help'].includes(p.response)||data.ownerRequestedGuide!==true)D.fail(409,'A requested onboarding/training guide needs actual owner interest, email consent and a recorded request.');
     }else{
      // Operational welcome only: the registered account must be genuine and the recipient must be its owner.
      const a=p.sellerUid?await tx.get(doc('teyzaSellerAccounts/'+p.sellerUid)):null;
      const seller=a?.exists?a.data():null;
      if(!seller||seller.uid!==p.sellerUid||seller.deletionPending===true||norm(seller.shopName)!==norm(p.name)||norm(seller.ownerEmail)!==norm(p.email))
       D.fail(409,'Welcome requires an existing linked seller with the same owner email.');
     }
     const entry={kind,sentAt,recordedAt:stamp,recordedBy:uid,reference,status:'staff_confirmed_in_zoho_sent'};
     update.emailHistory={...p.emailHistory,[kind]:entry};
     if(kind==='invitation')update.contactedAt=p.contactedAt||sentAt;
     details={...details,...entry,channel:'email'};
    }
    if(type==='help_requested'){
     const channel=choose(data.channel,channels,'support channel');
     if(!contactValue(p,channel))D.fail(422,'This business has no contact detail for that channel.');
     if(p.help&&p.help.state!=='resolved')D.fail(409,'An open help request already exists. Record a reply or resolution instead.');
     update.help={state:'open',channel,requestedAt:stamp,updatedAt:stamp};
     details={...details,channel};
    }
    if(type==='help_replied'||type==='help_resolved'){
     if(!p.help||p.help.state==='resolved')D.fail(409,'Record the owner help request first.');
     update.help={...p.help,state:type==='help_replied'?'waiting_for_owner':'resolved',updatedAt:stamp};
     details={...details,channel:p.help.channel};
    }
    if(type==='progress'){
     update.stage=choose(data.stage,stages,'onboarding stage');
     if(blocked&&data.nextFollowUpAt!=null)D.fail(409,'Follow-up cannot be scheduled for an opted-out contact.');
     update.nextFollowUpAt=['not_interested','closed'].includes(update.stage)?null:nextDate(data.nextFollowUpAt,stamp);
     details={...details,stage:update.stage,nextFollowUpAt:update.nextFollowUpAt};
    }
    if(type==='opt_out'){
     update.optedOut=true;update.permissions={};update.centralHandoffConsent=null;update.nextFollowUpAt=null;update.stage='not_interested';
     // Suppression is irreversible from this workspace, including duplicate businesses with the same contact.
     for(const key of keys(p))tx.set(doc(suppression+'/'+key),{recordedAt:stamp,recordedBy:uid});
    }
    tx.update(ref,update);event(tx,id,uid,type,details);return {...p,...update};
   });
   return {prospect:await view(id,saved)};
  }
  if(action==='ops_acquisition_link'){
   const target=D.id(data.sellerUid);
   if(target===uid)D.fail(403,'Another administrator must link your own business.');
   if(data.ownerConfirmed!==true)D.fail(422,'Confirm that the owner identified this exact existing seller account.');
   const saved=await db.runTransaction(async tx=>{
    const [p,a,l]=await Promise.all([tx.get(ref),tx.get(doc('teyzaSellerAccounts/'+target)),tx.get(doc(links+'/'+target))]);
    if(!p.exists)D.fail(404,'Business prospect not found.');
    const old=p.data(),seller=a.exists?a.data():null;await nbc.checkProspect(auth,old,tx);
    if(old.revision!==data.revision)D.fail(409,'Refresh this prospect first.');
    if(old.sellerUid&&old.sellerUid!==target)D.fail(409,'A seller is already linked. Escalate any incorrect link to Admin support.');
    if(l.exists&&l.data().prospectId!==id)D.fail(409,'This seller already belongs to another prospect.');
    if(!seller||seller.uid!==target||seller.deletionPending===true||!['spaza','retail','wholesale'].includes(seller.category)||norm(seller.shopName)!==norm(old.name))
     D.fail(409,'The exact existing seller name and UID must match the prospect.');
    if(old.sellerUid===target)return old;
    const update={sellerUid:target,registrationLinkedBy:uid,registrationLinkedAt:clock(),updatedAt:clock(),lastActivityAt:clock(),lastActivityBy:uid,revision:old.revision+1};
    tx.set(doc(links+'/'+target),{prospectId:id,linkedAt:clock(),linkedBy:uid});
    tx.update(ref,update);event(tx,id,uid,'seller_linked',{sellerUid:target,note:'Owner confirmed existing seller account.'});
    return {...old,...update};
   });
   return {prospect:await view(id,saved)};
  }
  D.fail(404,'Unknown acquisition action.');
 }
 return {execute,collectReportingGeneration:asOf=>S.collectGeneration({asOf,readPage:data=>commandPage(data,60),pageSize:60})};
}
module.exports={actions,createAcquisition};
