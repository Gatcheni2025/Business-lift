'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
class Element{
 constructor(tag,doc){this.tagName=tag.toUpperCase();this.ownerDocument=doc;this.children=[];this.parentNode=null;this.hidden=false;this.disabled=false;this.checked=false;this.open=false;this.style={};this.attrs={};this.events={};this.value='';this._text='';}
 set textContent(v){this.replaceChildren();this._text=String(v??'');}
 get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
 get parentElement(){return this.parentNode;}
 get previousElementSibling(){const a=this.parentNode?.children||[],i=a.indexOf(this);return i>0?a[i-1]:null;}
 get isConnected(){return this===this.ownerDocument.root||!!this.parentNode?.isConnected;}
 append(...nodes){for(const n of nodes){if(n.parentNode)n.parentNode.children.splice(n.parentNode.children.indexOf(n),1);n.parentNode=this;this.children.push(n);}}
 prepend(n){this.append(n);this.children.unshift(this.children.pop());}
 replaceChildren(...nodes){for(const n of this.children)n.parentNode=null;this.children=[];this._text='';this.append(...nodes);}
 insertBefore(n,b){this.append(n);this.children.pop();this.children.splice(this.children.indexOf(b),0,n);}
 setAttribute(k,v){this.attrs[k]=String(v);}
 removeAttribute(k){delete this.attrs[k];}
 addEventListener(k,f){(this.events[k]||=[]).push(f);}
 dispatch(k){for(const f of this.events[k]||[])f();}
 contains(n){return this===n||this.children.some(c=>c.contains(n));}
 querySelectorAll(sel){const parts=sel.split(',');const match=e=>parts.some(p=>p==='details[open]'?e.tagName==='DETAILS'&&e.open:e.tagName===p.toUpperCase());return walk(this).slice(1).filter(match);}
 querySelector(sel){return this.querySelectorAll(sel)[0]||null;}
 getContext(){return {drawImage(){}};}
 showModal(){assert.equal(this.tagName,'DIALOG');this.open=true;}
 close(){this.open=false;this.dispatch('close');}
 focus(){}
 scrollIntoView(){}
 async click(){if(this.disabled)return;if(this.onclick)await this.onclick();for(const f of this.events.click||[])await f();}
}
function walk(n){return [n,...n.children.flatMap(walk)];}
function document(){const doc={createElement:t=>new Element(t,doc),createTextNode:t=>{const n=new Element('#text',doc);n._text=String(t);return n;}};doc.root=doc.createElement('main');doc.getElementById=id=>walk(doc.root).find(n=>n.id===id)||null;return doc;}
function visible(n){for(let p=n;p;p=p.parentNode)if(p.hidden||(p.tagName==='DIALOG'&&!p.open)||(p.tagName==='DETAILS'&&!p.open&&n.tagName!=='SUMMARY'))return false;return true;}
function button(root,label){const b=walk(root).find(n=>n.tagName==='BUTTON'&&n.textContent===label&&visible(n));assert.ok(b,'Missing visible button: '+label);return b;}
function selectChecks(root){for(const n of walk(root).filter(n=>n.tagName==='INPUT'&&n.type==='checkbox'&&visible(n))){n.checked=true;n.dispatch('change');}}
function tick(){return new Promise(resolve=>setImmediate(resolve));}
async function adminFixture(pending=false,count=1,{submitted=false,accepted=false,legacyShell=false,historyReview={state:'new'}}={}){
 const doc=document(),root=doc.root,add=(tag,id,parent=root)=>{const n=doc.createElement(tag);n.id=id;parent.append(n);return n;};
 const workspace=add('section','business-verification');
 const shell=legacyShell?add('section','legacy-wrapper',workspace):root;
 if(legacyShell)add('section','owner-identity-only',workspace);
 const panel=add('section','real-business-review',shell);add('h3','real-review-title',panel);add('p','real-review-status',panel);add('button','real-review-refresh',panel);
 for(const n of ['declarations','evidence','final']){add('h4',n+'-heading',panel);add('div','real-review-'+n,panel);}
 for(const n of ['prev','next'])add('button','real-review-'+n,panel);const viewer=add('section','real-review-viewer',panel);add('h4','real-review-viewer-title',viewer);add('button','real-review-close',viewer);add('canvas','real-review-canvas',viewer);
 const assets=['selfie','shop_front','id'].map((kind,i)=>({kind,assetId:'asset-'+i}));
 let state=accepted?'evidence_accepted':'pending_review',revision=1,finalState='pending_review';const decisions=[],viewed=[];
 const context=vm.createContext({URL,document:doc,$:id=>doc.getElementById(id),generation:1,isVerificationAdmin:()=>true,handleError:e=>{throw e;},window:{confirm:()=>true},Blob,Uint8Array,atob,createImageBitmap:async()=>({width:1,height:1,close(){}}),api:async(action,input)=>{
  const n=action.split('/').pop();
  if(n==='attestations')return {items:[]};
  if(n==='list')return {items:Array.from({length:count},(_,i)=>({id:i===0?'owner':'owner-'+i,state,revision,details:{name:i===0?'Fixture business':'Fixture business '+i,verifiedEmail:'fixture@example.invalid',primaryLast4:'0000',province:'KwaZulu-Natal',assets,location:{address:'Fixture street',area:'Fixture area',city:'Durban',latitude:pending?null:-29.8,longitude:pending?null:31,directorySearchPending:pending},claimKind:'new'}}))};
  if(n==='final-list')return submitted?{items:[{id:'owner',revision,state:finalState,name:'Fixture business',province:'KwaZulu-Natal',mode:'voucher',evidenceState:state,historyReview,requestedTeyzaServices:['teyza:listing']}],offset:0,total:1}:{items:[],offset:0,total:0};
  if(n==='final-decide'){decisions.push(input);finalState=input.decision==='approve'?'approved':input.decision;return {state:finalState,businessApproved:input.decision==='approve'};}
  if(n==='view'){viewed.push(input.assetId);return {mime:'image/jpeg',base64:'AQID'};}
  if(n==='review'){
   decisions.push(input);
   if(input.decision==='location_lookup')return {candidates:[],claimKind:'new',placeId:null,businessApproved:false};
   if(input.decision==='location_resolve'){pending=false;revision++;return {state,revision,locationResolved:true,businessApproved:false};}
   state=input.decision==='accept_saved_address'?'evidence_accepted':input.decision;return {state,businessApproved:false};
  }
  throw Error(n);
 }});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'admin-public-review-ui.js'),'utf8'),context);await context.loadRealReview(0);
 return {doc,root,panel,decisions,viewed};
}
test('Admin wizard will not advance without checks and opened documents, and accepts only the complete review',async()=>{
 const f=await adminFixture(),r=f.root;
 assert.equal(walk(r).filter(n=>n.tagName==='DIALOG'&&n.open).length,0);await button(r,'Review').click();
 assert.equal(button(r,'Next').disabled,true);assert.match(r.textContent,/Required: Owner identity verified/);
 selectChecks(r);await button(r,'Next').click();assert.equal(button(r,'Next').disabled,true);
 selectChecks(r);assert.equal(button(r,'Next').disabled,true);
 assert.equal(f.decisions.length,0);
 await button(r,'View private owner selfie').click();assert.equal(button(r,'Next').disabled,false);await button(r,'Next').click();
 await button(r,'View private business premises').click();selectChecks(r);await button(r,'Next').click();
 await button(r,'View private legal document').click();selectChecks(r);await button(r,'Next').click();
 selectChecks(r);await button(r,'Next').click();selectChecks(r);await button(r,'Next').click();
 assert.equal(walk(r).filter(n=>n.tagName==='TEXTAREA'&&visible(n)).length,0);
 await button(r,'Accept verification evidence').click();
 assert.deepEqual(f.viewed,['asset-0','asset-1','asset-2']);assert.equal(f.decisions.length,1);assert.equal(f.decisions[0].decision,'evidence_accepted');assert.equal(Object.values(f.decisions[0].checks).every(Boolean),true);
 assert.match(f.root.textContent,/Verification evidence accepted/);
});
test('Admin accepts a saved address with a note without re-entering a pin',async()=>{
 const f=await adminFixture(true),r=f.root;
 await button(r,'Review').click();
 assert.match(r.textContent,/Saved business address: Fixture street/);
 assert.doesNotMatch(r.textContent,/Verified map pin|Check Teyza directory for this pin/);
 selectChecks(r);await button(r,'Next').click();
 for(const label of ['View private owner selfie','View private business premises','View private legal document']){await button(r,label).click();selectChecks(r);await button(r,'Next').click();}
 selectChecks(r);assert.equal(button(r,'Next').disabled,false);
 assert.equal(walk(r).filter(n=>n.tagName==='TEXTAREA'&&visible(n)).length,0);await button(r,'Next').click();selectChecks(r);await button(r,'Next').click();
 await button(r,'Accept verification evidence').click();
 assert.equal(f.decisions.length,1);assert.equal(f.decisions[0].decision,'accept_saved_address');assert.equal(f.decisions[0].province,'KwaZulu-Natal');assert.match(f.decisions[0].note,/Admin confirmed the owner-supplied/);assert(!Object.hasOwn(f.decisions[0],'latitude'));
 assert.match(r.textContent,/Verification evidence accepted/);
});
test('Applicant uploads in order, resumes saved evidence and cannot submit until the location is saved',async()=>{
 const {mountRealEvidence}=await import('../../web/app-first/public/js/registration-real-evidence.mjs');
 const doc=document(),r=doc.root,stages=[],uploads=[];let submitted=0;
 let draft={schema:1,syntheticOnly:false,status:'private_verification_draft',registrationCreated:false,merchantAccess:false,legalType:'individual',province:'KwaZulu-Natal',assets:[{slot:'selfie',kind:'selfie'}],location:null};
 let review={state:'draft',revision:0,businessApproved:false};
 const api={manualLocation:true,readiness:async()=>true,status:async()=>draft,reviewStatus:async()=>review,upload:async(file,slot,kind)=>{uploads.push(slot);draft={...draft,assets:[...draft.assets,{slot,kind}]};return draft;},search:async()=>({schema:1,status:'directory_suggestions',searchId:'12345678-1234-4123-8123-123456789abc',reviewRequired:true,locationReviewRequired:true,directorySearchPending:true,candidates:[]}),saveClaim:async()=>{draft={...draft,location:{kind:'new',placeId:null,reviewRequired:true,details:{directorySearchPending:true}}};return draft;},submit:async()=>{submitted++;review={state:'pending_review',revision:1,businessApproved:false};return review;},withdraw:async()=>{throw Error('unexpected withdraw');}};
 await mountRealEvidence(r,{api,onStage:i=>stages.push(i)});
 assert.match(r.textContent,/Verification step 2 of 5/);assert.equal(walk(r).filter(n=>n.tagName==='INPUT'&&n.type==='file'&&visible(n)).length,1);
 for(const slot of ['frontage','legal']){
  const file=walk(r).find(n=>n.tagName==='INPUT'&&n.type==='file'&&visible(n));file.files=[new Blob(['image'],{type:'image/png'})];if(slot==='legal')walk(r).find(n=>n.tagName==='SELECT'&&visible(n)).value='id';selectChecks(r);
  await button(r,'Upload and continue').click();await tick();assert.equal(uploads.at(-1),slot);
 }
 assert.match(r.textContent,/Verification step 4 of 5/);assert.equal(stages.at(-1),5);assert.equal(submitted,0);
 const fields=walk(r).filter(n=>n.tagName==='INPUT'&&n.type==='text'&&visible(n));fields[0].value='Fixture street';fields[1].value='Fixture area';fields[2].value='Fixture city';selectChecks(r);
 await button(r,'Save address for Admin assistance').click();await tick();selectChecks(r);await button(r,'Save address for review').click();await tick();
 assert.match(r.textContent,/Verification step 5 of 5/);assert.match(r.textContent,/Admin will review the saved address/);assert.equal(submitted,0);
 selectChecks(r);await button(r,'Submit for private evidence review').click();await tick();assert.equal(submitted,1);assert.match(r.textContent,/Awaiting independent Admin evidence review/);
});

async function gpsFixture(accuracy,denied=false){
 const {mountRealEvidence}=await import('../../web/app-first/public/js/registration-real-evidence.mjs');
 const doc=document(),r=doc.root,locations=[],claims=[];
 let draft={schema:1,syntheticOnly:false,status:'private_verification_draft',registrationCreated:false,merchantAccess:false,legalType:'individual',province:'Gauteng',assets:[{slot:'selfie',kind:'selfie'},{slot:'frontage',kind:'shop_front'},{slot:'legal',kind:'id'}],location:null};
 const api={manualLocation:true,readiness:async()=>true,status:async()=>draft,reviewStatus:async()=>({state:'draft',revision:0,businessApproved:false}),search:async loc=>{locations.push(loc);return {schema:1,status:'directory_suggestions',searchId:'12345678-1234-4123-8123-123456789abc',reviewRequired:true,locationReviewRequired:true,directorySearchPending:loc.latitude===null,candidates:[]};},saveClaim:async(...args)=>{claims.push(args);draft={...draft,location:{kind:'new',placeId:null,reviewRequired:true,details:locations.at(-1)}};return draft;}};
 const geolocation={getCurrentPosition:(ok,bad)=>denied?bad({code:1}):ok({coords:{latitude:-29.8,longitude:31,accuracy},timestamp:Date.now()})};
 await mountRealEvidence(r,{api,geolocation});
 const fields=walk(r).filter(n=>n.tagName==='INPUT'&&n.type==='text'&&visible(n));
 assert.equal(fields.length,3);assert.doesNotMatch(r.textContent,/Latitude \(optional\)|Longitude \(optional\)/);
 fields[0].value='Fixture street';fields[1].value='Fixture area';fields[2].value='Fixture city';walk(r).find(n=>n.tagName==='SELECT').value='KwaZulu-Natal';selectChecks(r);
 return {r,locations,claims,fields};
}
test('Accurate device GPS fills the pin and corrected province without coordinate inputs',async()=>{
 const {r,locations,claims}=await gpsFixture(20);
 await button(r,'Use my location and find businesses').click();await tick();
 assert.equal(locations.length,1);assert.equal(locations[0].latitude,-29.8);assert.equal(locations[0].longitude,31);assert.equal(locations[0].locationSource,'gps');assert.equal(locations[0].province,'KwaZulu-Natal');assert.equal(locations[0].accuracyM,20);
 selectChecks(r);await button(r,'My business is not listed').click();await tick();assert.equal(claims.length,1);assert.match(r.textContent,/Verification step 5 of 5/);
});
test('Approximate GPS requires explicit review confirmation and never claims GPS accuracy',async()=>{
 const {r,locations}=await gpsFixture(150);
 await button(r,'Use my location and find businesses').click();await tick();assert.equal(locations.length,0);
 await button(r,'Use approximate pin for Admin review').click();await tick();
 assert.equal(locations.length,1);assert.equal(locations[0].locationSource,'manual');assert.equal(locations[0].accuracyM,null);assert.equal(locations[0].latitude,-29.8);
});
test('Denied or very inaccurate GPS cannot invent a pin and offers address fallback',async()=>{
 for(const [accuracy,denied] of [[20,true],[900,false]]){
  const {r,locations}=await gpsFixture(accuracy,denied);
  await button(r,'Use my location and find businesses').click();await tick();assert.equal(locations.length,0);
  await button(r,'Save address for Admin assistance').click();await tick();assert.equal(locations[0].latitude,null);assert.equal(locations[0].longitude,null);assert.equal(locations[0].locationSource,'manual');
 }
});
test('Changing location fields invalidates old search choices',async()=>{
 const {r,locations,fields}=await gpsFixture(20);
 await button(r,'Use my location and find businesses').click();await tick();assert.equal(locations.length,1);
 fields[0].value='Changed street';fields[0].dispatch('input');
 assert.equal(walk(r).some(n=>n.tagName==='BUTTON'&&n.textContent==='My business is not listed'),false);
});

test('Welcome offer loads automatically and applies only the prefilled unique reference',async()=>{
 const {mountRealEvidence}=await import('../../web/app-first/public/js/registration-real-evidence.mjs');
 const doc=document(),r=doc.root,code='TZ-WELCOME-'+'a'.repeat(32),calls=[];
 const draft={schema:1,syntheticOnly:false,status:'private_verification_draft',registrationCreated:false,merchantAccess:false,legalType:'individual',province:'KwaZulu-Natal',assets:[{slot:'selfie',kind:'selfie'},{slot:'frontage',kind:'shop_front'},{slot:'legal',kind:'id'}],location:{kind:'new',placeId:null,reviewRequired:true}};
 const api={readiness:async()=>true,status:async()=>draft,reviewStatus:async()=>({state:'evidence_accepted',revision:2,businessApproved:false}),membershipStatus:async()=>({state:'choose_membership',welcomeReference:code,finalSubmissionEnabled:true}),finalStatus:async()=>({state:'not_submitted'}),chooseMembership:async(mode,reference)=>{calls.push([mode,reference]);return {state:'voucher_reserved',welcomeReference:code,finalSubmissionEnabled:true};}};
 await mountRealEvidence(r,{api});await tick();
 const input=walk(r).find(n=>n.tagName==='INPUT'&&n.readOnly===true);assert.equal(input.value,code);
 assert.match(r.textContent,/R0 \/ month for 12 months/);
 assert.equal(walk(r).some(n=>n.tagName==='BUTTON'&&n.textContent==='Continue without a voucher'),false);
 await button(r,'Apply free voucher and continue').click();await tick();assert.equal(calls.length,0);
 selectChecks(r);await button(r,'Apply free voucher and continue').click();await tick();
 assert.deepEqual(calls,[['voucher',code]]);assert.match(r.textContent,/Complete your application/);
});

test('Admin lists eight applications per page; review popup opens only on demand and closes securely',async()=>{
 const f=await adminFixture(false,10),r=f.root;
 const reviews=()=>walk(r).filter(n=>n.tagName==='BUTTON'&&n.textContent==='Review'&&visible(n));
 assert.equal(reviews().length,8);
 assert.equal(walk(r).filter(n=>n.tagName==='DIALOG'&&n.open).length,0);
 await reviews()[0].click();assert.equal(walk(r).filter(n=>n.tagName==='DIALOG'&&n.open).length,1);
 await button(r,'Close').click();assert.equal(walk(r).filter(n=>n.tagName==='DIALOG'&&n.open).length,0);
 assert.equal(f.decisions.length,0);await button(r,'Next page').click();assert.equal(reviews().length,2);
 assert.match(r.textContent,/Showing 9–10 of 10/);await button(r,'Previous page').click();assert.equal(reviews().length,8);
});

test('Teyza service selection requires only listing, supports all, and saves optional interest without payment',async()=>{
 const {mountRealEvidence}=await import('../../web/app-first/public/js/registration-real-evidence.mjs');
 const draft={schema:1,syntheticOnly:false,status:'private_verification_draft',registrationCreated:false,merchantAccess:false,legalType:'individual',province:'KwaZulu-Natal',assets:[{slot:'selfie',kind:'selfie'},{slot:'frontage',kind:'shop_front'},{slot:'legal',kind:'id'}],location:{kind:'new',placeId:null,reviewRequired:true}};
 for(const variant of ['listing','selling','advertising','all']){
  const doc=document(),r=doc.root,calls=[];
  const api={readiness:async()=>true,status:async()=>draft,reviewStatus:async()=>({state:'evidence_accepted',revision:2,businessApproved:false}),membershipStatus:async()=>({state:'voucher_reserved',welcomeReference:'TZ-WELCOME-'+'a'.repeat(32),finalSubmissionEnabled:true}),finalStatus:async()=>({state:'not_submitted'}),chooseMembership:async()=>{throw Error('Unexpected membership change');},finalSubmit:async(revision,services)=>{calls.push({revision,services});return {state:'pending_review'};}};
  await mountRealEvidence(r,{api});await tick();
  const find=label=>walk(r).find(n=>n.tagName==='INPUT'&&n.attrs['aria-label']===label&&visible(n));
  const listing=find('Shop listing'),selling=find('Sell on Teyza'),ads=find('Advertise on Teyza'),all=find('All of the above');
  assert.equal(listing.checked,true);assert.equal(listing.disabled,true);assert.equal(selling.checked,false);assert.equal(ads.checked,false);
  assert.match(r.textContent,/FREE for 12 months/);assert.match(r.textContent,/R99 \/ month · optional/);assert.match(r.textContent,/R29 \/ 7 days · optional/);
  assert.doesNotMatch(r.textContent,/separate with commas/);
  if(variant==='selling'){selling.checked=true;selling.dispatch('change');}
  if(variant==='advertising'){ads.checked=true;ads.dispatch('change');}
  if(variant==='all'){
   all.checked=true;all.dispatch('change');assert.equal(selling.checked,true);assert.equal(ads.checked,true);
   ads.checked=false;ads.dispatch('change');assert.equal(all.checked,false);
   all.checked=true;all.dispatch('change');assert.equal(ads.checked,true);
   await button(r,'Previous step').click();await tick();await button(r,'Continue to Teyza services').click();await tick();
   assert.equal(find('All of the above').checked,true);
  }
  await button(r,'Submit business application').click();await tick();assert.equal(calls.length,0);
  const declaration=walk(r).find(n=>n.tagName==='INPUT'&&n.type==='checkbox'&&!n.attrs['aria-label']&&visible(n));
  declaration.checked=true;await button(r,'Submit business application').click();await tick();
  assert.deepEqual(calls,[{revision:2,services:['teyza:listing',...(['selling','all'].includes(variant)?['teyza:selling']:[]),...(['advertising','all'].includes(variant)?['teyza:advertising']:[])]}]);
  assert.match(r.textContent,/Waiting for independent final Admin approval/);
 }
});

test('Public applicant completes membership and service selection before any Admin evidence acceptance',async()=>{
 const {mountRealEvidence}=await import('../../web/app-first/public/js/registration-real-evidence.mjs');
 const doc=document(),r=doc.root,calls=[];
 const code='TZ-WELCOME-'+'a'.repeat(32),draft={schema:1,syntheticOnly:false,status:'private_verification_draft',registrationCreated:false,merchantAccess:false,legalType:'individual',province:'KwaZulu-Natal',assets:[{slot:'selfie',kind:'selfie'},{slot:'frontage',kind:'shop_front'},{slot:'legal',kind:'id'}],location:{kind:'new',placeId:null,reviewRequired:true}};
 const api={finalApprovalOnly:true,readiness:async()=>true,status:async()=>draft,reviewStatus:async()=>({state:'pending_review',revision:1,businessApproved:false}),membershipStatus:async()=>({state:'choose_membership',welcomeReference:code,finalSubmissionEnabled:true}),finalStatus:async()=>({state:'not_submitted'}),chooseMembership:async(mode,ref)=>{calls.push([mode,ref]);return {state:'voucher_reserved',welcomeReference:code,finalSubmissionEnabled:true};},finalSubmit:async(revision,services)=>{calls.push([revision,services]);return {state:'pending_review'};}};
 const handoffs=[];await mountRealEvidence(r,{api,onHandoff:(parent,automatic)=>handoffs.push({parent,automatic})});await tick();assert.equal(handoffs.length,0);
 assert.doesNotMatch(r.textContent,/Awaiting independent Admin evidence review/);
 selectChecks(r);await button(r,'Apply free voucher and continue').click();await tick();
 assert.deepEqual(calls,[['voucher',code]]);assert.match(r.textContent,/Complete your application/);
 const declaration=walk(r).find(n=>n.tagName==='INPUT'&&n.type==='checkbox'&&!n.attrs['aria-label']&&visible(n));declaration.checked=true;
 await button(r,'Submit business application').click();await tick();
 assert.deepEqual(calls,[['voucher',code],[1,['teyza:listing']]]);assert.match(r.textContent,/Registration submitted successfully/);
 assert.doesNotMatch(r.textContent,/Download for Android/);assert.match(r.textContent,/Registration complete!/);assert.equal(handoffs.length,1);assert.equal(handoffs[0].automatic,true);
});

test('Submitted business is prioritized with View and secure document review before Approve',async()=>{
 const f=await adminFixture(false,1,{submitted:true,accepted:true,legacyShell:true}),r=f.root;
 assert.equal(f.doc.getElementById('business-verification').children[0],f.panel);
 assert.equal(f.doc.getElementById('real-review-title').textContent,'Business approvals');
 assert.equal(f.doc.getElementById('real-review-refresh').textContent,'Refresh applications');
 const launch=button(r,'View');assert.match(launch.attrs['aria-label'],/open verification and approval/);
 await launch.click();
 assert.equal(f.decisions.length,0);
 assert.equal(button(r,'Next').disabled,true);
 const dialog=walk(r).find(n=>n.tagName==='DIALOG'&&n.open);
 selectChecks(dialog);await button(dialog,'Next').click();
 for(let i=0;i<3;i++){
  selectChecks(dialog);assert.equal(button(dialog,'Next').disabled,true);
  await button(dialog,'View document').click();assert.equal(button(dialog,'Next').disabled,false);
  await button(dialog,'Next').click();
 }
 selectChecks(dialog);await button(dialog,'Next').click();
 selectChecks(dialog);await button(dialog,'Next').click();
 assert.equal(f.decisions.length,0);assert.deepEqual(f.viewed,['asset-0','asset-1','asset-2']);
 assert.equal(walk(dialog).filter(n=>n.tagName==='TEXTAREA'&&visible(n)).length,0);
 await button(dialog,'Approve').click();
 assert.equal(f.decisions.length,1);assert.equal(f.decisions[0].decision,'approve');
 assert.equal(Object.keys(f.decisions[0].checks).length,9);assert(Object.values(f.decisions[0].checks).every(Boolean));
});
test('Submitted application with unreviewed evidence opens verification, not final approval',async()=>{
 const f=await adminFixture(false,1,{submitted:true,legacyShell:true}),r=f.root;
 await button(r,'View').click();
 assert.equal(f.decisions.length,0);
 const dialog=walk(r).find(n=>n.tagName==='DIALOG'&&n.open);
 assert.ok(dialog);assert.match(dialog.textContent,/Step 1 of 7/);
 assert.equal(button(dialog,'Next').disabled,true);assert.equal(f.decisions.length,0);
});

test('Migration panel displays private history; approval requires confirmation and note, unresolved conflicts stay blocked',async()=>{
 for(const state of ['migration_ready','reconciliation_required','unavailable']){
  const historyReview={state,historicalUidMatches:false,historicalEmailMatches:true,historicalProviderMatches:true,historicalProviderBindingVerified:state==='migration_ready',businesses:[{name:'Historical fixture',approvalStatus:'approved',flags:['legacy_payment_review']}],subscriptions:[{plan:'Fixture plan',status:'attention',amountCents:9900,currency:'ZAR',interval:'monthly',nextPaymentAt:'2027-01-01T00:00:00.000Z'}]};
  const f=await adminFixture(false,1,{submitted:true,accepted:true,historyReview}),r=f.root;
  await button(r,'View').click();
  const dialog=walk(r).find(n=>n.tagName==='DIALOG'&&n.open);
  selectChecks(dialog);await button(dialog,'Next').click();
  for(let i=0;i<3;i++){selectChecks(dialog);await button(dialog,'View document').click();await button(dialog,'Next').click();}
  selectChecks(dialog);await button(dialog,'Next').click();selectChecks(dialog);await button(dialog,'Next').click();
  assert.match(dialog.textContent,/Historical fixture/);assert.match(dialog.textContent,/attention/);
  if(state!=='migration_ready'){assert.equal(button(dialog,'Approve').disabled,true);assert.equal(f.decisions.length,0);continue;}
  const approve=button(dialog,'Approve migrated business');
  await approve.click();assert.equal(f.decisions.length,0);
  selectChecks(dialog);await approve.click();assert.equal(f.decisions.length,0);
  const note=walk(dialog).find(n=>n.tagName==='TEXTAREA'&&visible(n));note.value='Independent ownership and billing review complete';note.dispatch('input');
  await approve.click();assert.equal(f.decisions.length,1);assert.equal(f.decisions[0].migrationConfirmed,true);assert.equal(f.decisions[0].reason,note.value);assert.equal(Object.keys(f.decisions[0].checks).length,9);
 }
});
