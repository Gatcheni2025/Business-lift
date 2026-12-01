import {createAdminMap} from '/js/teyza-admin-map.mjs';
import {createAcquisitionAdmin} from '/js/teyza-business-acquisition.js?v=20261201-nbc-whatsapp-pilot-v2';
import {createFieldAdmin} from '/js/teyza-field-admin.js?v=20261126-rewards';
import {photoBlob} from '/js/teyza-app-admin-model.mjs?v=20261127-idle-area';
import {downloadMandateRequestPdf} from '/js/teyza-mandate-pdf.mjs';
import {money,cents,statementRows} from '/js/teyza-operations-model.mjs?v=R323';
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const titles={acquisition:'Business Acquisition Command Centre',map:'National shop coverage',whatsapp:'WhatsApp delivery status',users:'Users & access',overview:'Your operations, at a glance.',sellers:'Business accounts',products:'Product activity',billing:'Finance & payments',support:'Support inbox',broadcasts:'Phone notifications',finance:'Stock finance review',field:'HR & field team'};
export function createOperations({api,onError,getReviewSummary=()=>({loaded:false,count:0,hasMore:false})}){
 const root=document.getElementById('operationsPanel'),approvals=document.getElementById('approvalView');
 const navButtons=[...document.querySelectorAll('[data-admin-view]')];
 let acquisitionOnly=false,onboardingAccount=false,onboardingOnly=false,registration=null;
 const permitted=v=>!acquisitionOnly||v==='acquisition';
 const enableNavigation=enabled=>{for(const item of navButtons){item.disabled=!enabled||!permitted(item.dataset.adminView);if(!permitted(item.dataset.adminView))item.hidden=true;}};
 let mandatePhotoUrl=null;
 function clearMandatePhoto(){if(mandatePhotoUrl){document.getElementById('largePhoto').removeAttribute('src');URL.revokeObjectURL(mandatePhotoUrl);mandatePhotoUrl=null;}}
 function clearMandateDialogs(){for(const dialog of document.querySelectorAll('.ops-mandate-dialog')){
  if(dialog.open)dialog.close();dialog.replaceChildren();dialog.remove();
 }}
 document.getElementById('photoDialog').addEventListener('close',clearMandatePhoto);
 let generation=0,ready=false,view='map',sellers=[],next=null,selected=null,detail=null,accountTab='summary',archiveExpanded=false,sellerSnapshotLoaded=false,
     users=[],usersNext=null,userSelected=null,userDetail=null,
      tickets=[],finance=[],catalogueQueue=[],catalogueLimited=false,wholesaleAdQueue=[],wholesaleAdError=null,shopperAdQueue=[],shopperAdError=null,shopperAdPreview=null,closures=[],closuresNext=null,mandates=[],mandatesLoaded=false,mandatesLimited=false,
     moreFinance=null,moreTickets=null,busy=false,mandateError=null,whatsappState=null,
     supportSelectedId=null,supportMessages=[],supportGrowthContact=null,supportSearch='',supportFilter='all',broadcastState=null;
 const message=(t,k='')=>{const box=document.getElementById('notice');box.textContent=t;box.className='notice '+k;box.hidden=false;};
 const fieldAdmin=createFieldAdmin({api:(action,data)=>request(action,data),onError,message});
 const acquisitionAdmin=createAcquisitionAdmin({api:(action,data)=>request(action,data),onError,message,canOpenSupport:()=>!acquisitionOnly,openSupport:name=>safely(async()=>{if(acquisitionOnly)return;supportSearch=name;supportFilter='all';supportSelectedId=null;supportMessages=[];supportGrowthContact=null;await navigate('support');})});
 const coverageMap=createAdminMap({api:(action,data)=>request(action,data),report:onError});
 function clear(){coverageMap.clear();acquisitionAdmin.clear();fieldAdmin.clear();clearMandatePhoto();clearMandateDialogs();generation++;ready=false;acquisitionOnly=false;onboardingAccount=false;onboardingOnly=false;registration=null;view='map';sellers=[];next=null;selected=null;detail=null;archiveExpanded=false;sellerSnapshotLoaded=false;users=[];usersNext=null;userSelected=null;userDetail=null;tickets=[];finance=[];catalogueQueue=[];catalogueLimited=false;wholesaleAdQueue=[];wholesaleAdError=null;shopperAdQueue=[];shopperAdError=null;shopperAdPreview=null;closures=[];closuresNext=null;mandates=[];mandatesLoaded=false;mandatesLimited=false;mandateError=null;whatsappState=null;moreFinance=null;moreTickets=null;supportSelectedId=null;supportMessages=[];supportGrowthContact=null;supportSearch='';supportFilter='all';broadcastState=null;busy=false;enableNavigation(false);root.replaceChildren();}
 async function request(action,data={}){const stamp=generation;const reply=await api(action,data);if(!ready||stamp!==generation)throw Object.assign(Error('Session changed.'),{stale:true});return reply;}
 async function safely(fn){if(!ready||busy)return;busy=true;try{await fn();}catch(e){if(!e.stale)onError(e);}finally{busy=false;}}
 function button(text,fn,kind='quiet'){const b=el('button',text,'button '+kind);b.type='button';b.onclick=()=>safely(fn);return b;}
 function card(title,description){const c=el('section',undefined,'panel ops-card');c.append(el('h3',title));if(description)c.append(el('p',description,'footnote'));return c;}
 function field(form,label,name,type='text',value='',required=true){const l=el('label',label);const i=el(type==='textarea'?'textarea':'input');if(type!=='textarea')i.type=type;i.name=name;i.required=required;i.value=value;if(type==='textarea'){i.rows=3;i.maxLength=2000;}l.append(i);form.append(l);return i;}
 function choice(form,label,name,options,value){const l=el('label',label),s=el('select');s.name=name;for(const [v,t] of options){const o=el('option',t);o.value=v;s.append(o);}s.value=value;l.append(s);form.append(l);return s;}
 function check(form,label,name){const l=el('label',undefined,'confirm-check'),i=el('input');i.type='checkbox';i.name=name;i.required=true;l.append(i,el('span',label));form.append(l);return i;}
 function submit(form,text,fn){const b=el('button',text,'button primary');b.type='submit';form.append(b);form.onsubmit=e=>{e.preventDefault();if(form.reportValidity())safely(()=>fn(new FormData(form)));};}
 function table(headers,rows){const wrap=el('div',undefined,'table-wrap'),t=el('table'),head=el('thead'),h=el('tr'),body=el('tbody');for(const v of headers)h.append(el('th',v));head.append(h);for(const values of rows){const tr=el('tr');for(const v of values){const td=el('td');td.append(v instanceof Node?v:document.createTextNode(String(v??'')));tr.append(td);}body.append(tr);}if(!rows.length){const tr=el('tr'),td=el('td','No records to display.');td.colSpan=headers.length;tr.append(td);body.append(tr);}t.append(head,body);wrap.append(t);return wrap;}
 function tag(text){const label=String(text||'pending').replaceAll('_',' '),pill=el('span',label,'status-pill');
  if(/^(approved|active|verified|connected|resolved)\b/i.test(label))pill.classList.add('status-good');
  else if(/^(rejected|declined|suspended|failed)\b/i.test(label))pill.classList.add('status-alert');
  return pill;}
 function heading(){root.replaceChildren();const h=el('div',undefined,'workspace-title');const text=el('div');text.append(el('span','TEYZA OPERATIONS','eyebrow'),el('h2',titles[view]));if(view==='overview')text.append(el('p','The people, reviews and requests that keep your marketplace moving.'));h.append(text,button('Refresh',()=>refresh()));root.append(h);}
 function show(){
  if(!permitted(view))view='acquisition';
  // A periodic chat refresh must not jump an agent back to the newest
  // message while they are reading earlier messages in the scrollable thread.
  const previousMessages=view==='support'?root.querySelector('.ops-chat-messages'):null;
  const previousList=view==='support'?root.querySelector('.ops-chat-list'):null;
  const listScrollTop=previousList?.scrollTop||0;
  const previousScroll=previousMessages?{
    ticketId:previousMessages.dataset.ticketId,top:previousMessages.scrollTop,
    nearBottom:previousMessages.scrollHeight-previousMessages.clientHeight-previousMessages.scrollTop<=48
  }:null;
  for(const b of document.querySelectorAll('[data-admin-view]')){
    const active=b.dataset.adminView===view;
    b.classList.toggle('active',active);
    b.setAttribute('aria-current',active?'page':'false');
  }
  approvals.hidden=view!=='approvals';root.hidden=view==='approvals';
  if(view==='approvals')return;
  if(view==='map')root.replaceChildren();else heading();
  if(!ready)return;
  if(view==='map'){root.append(coverageMap.panel);coverageMap.activate();}
  if(view==='whatsapp')whatsappView();
  if(view==='broadcasts')broadcastView();
  if(view==='field')fieldAdmin.render(root);
  if(view==='acquisition'){
    if(onboardingOnly){const c=card('Consultant registration complete','Your individual login is ready. Operational Business Acquisition is not yet enabled for your account.');
     c.append(el('p','Allocated provinces: '+(registration?.provinces||[]).join(', ')),el('p',registration?.manualSender?'Company WhatsApp: '+registration.manualSender+(registration.shared?' · Shared company account':'')+' · Reserved / inactive':'Company WhatsApp: not allocated'),el('p','Awaiting operational pilot activation. No business records or outgoing messages are accessible in this release.','notice warning'));root.append(c);
    }else acquisitionAdmin.render(root);
  }
  if(view==='users')userManagement();
  if(view==='overview')overview();
  if(view==='products')productsView();
  if(view==='sellers'||view==='billing')registry();
  if(view==='support'){
    support();
    const currentMessages=root.querySelector('.ops-chat-messages');
    const currentList=root.querySelector('.ops-chat-list');
    if(currentList)currentList.scrollTop=listScrollTop;
    if(currentMessages){
      const continuing=previousScroll?.ticketId===currentMessages.dataset.ticketId;
      currentMessages.scrollTop=continuing&&!previousScroll.nearBottom?
        previousScroll.top:currentMessages.scrollHeight;
    }
  }
  if(view==='finance')financeView();
 }
 function broadcastView(){
  const c=card('Send a Teyza service announcement','Full Admin only. Service notices, maintenance and app updates; no advertising, personal information or external links. Phone delivery depends on registration, permissions and connectivity.');
  if(!broadcastState?.enabled)c.append(el('p','Sending is disabled. A project owner must enable the server-side control after device acceptance.','notice warning'));
  const form=el('form'),aud=choice(form,'Audience','audience',[['all','All registered shoppers and business owners'],['shoppers','Shoppers'],['sellers','Business owners']],'all');
  const title=field(form,'Notification title','title'),body=field(form,'Message','body','textarea');
  title.maxLength=70;body.maxLength=180;
  const preview=el('div',undefined,'panel');
  const renderPreview=()=>{preview.replaceChildren(el('strong','TEYZA · Now'),el('h3',title.value||'Notification title'),el('p',body.value||'Your message will appear here.'));};
  title.addEventListener('input',renderPreview);body.addEventListener('input',renderPreview);renderPreview();
  form.append(preview);
  const confirm=el('label',undefined,'confirm-check'),checkBox=el('input');
  checkBox.type='checkbox';checkBox.required=true;
  confirm.append(checkBox,document.createTextNode(' This is a non-promotional service notice. It contains no private information.'));form.append(confirm);
  const send=el('button','Send notification','button');send.type='submit';send.disabled=!broadcastState?.enabled;
  form.append(send);c.append(form);
  const requestId=crypto.randomUUID();
  form.onsubmit=ev=>{ev.preventDefault();void safely(async()=>{
   if(!broadcastState?.enabled||!checkBox.checked||!form.reportValidity())return;
   if(!window.confirm('Send this service announcement to '+aud.options[aud.selectedIndex].text+'?\n\n'+title.value+'\n'+body.value))return;
   const result=await request('ops_broadcast_create',{requestId,audience:aud.value,title:title.value,body:body.value,kind:'service',confirmed:true});
   message('Announcement queued: '+result.id.slice(0,12)+'. Firebase acceptance is not proof of phone delivery.','success');
   await refresh();
  });};
  root.append(c);
  const history=card('Announcement history','Counts refer to unique registered recipients. Provider acceptance is not a read or delivery receipt.');
  for(const row of broadcastState?.broadcasts||[]){
   const item=el('section',undefined,'panel');
   item.append(el('strong',row.title),el('p',row.body),el('p','Audience: '+row.audience+' · '+row.status),
    el('p','Queued: '+(row.queued||0)+' · Provider accepted: '+(row.providerAccepted||0)+' · Skipped: '+(row.skipped||0)+' · Failed: '+(row.failed||0)),
    el('p','Created: '+new Date(row.createdAt).toLocaleString()+' · Admin: '+row.createdBy,'footnote'));
   history.append(item);
  }
  if(!broadcastState?.broadcasts?.length)history.append(el('p','No announcements recorded.'));
  root.append(history);
 }
 function whatsappView(){
  const cardNode=card('Meta WhatsApp approval messages','Only opted-in verified sellers should receive the approved template after account approval. Meta template approval alone does not authenticate the sender.');
  if(!whatsappState){cardNode.append(el('p','Unable to retrieve the WhatsApp readiness snapshot.','footnote'));root.append(cardNode);return;}
  const s=whatsappState;
  cardNode.append(el('p',s.enabled?'API configuration: WhatsApp notifications enabled':'API configuration: WhatsApp notifications disabled or not configured'));
  cardNode.append(el('p','This reads the API instance configuration. The separate sending worker has not been checked.','notice warning'));
  cardNode.append(el('p','Configured template: '+(s.fields?.templateName||'Not configured')));
  cardNode.append(el('p','Phone ID: '+(s.fields?.phoneNumberId?'Format configured':'Missing or invalid')));
  cardNode.append(el('p','Meta API version: '+(s.fields?.apiVersion?'Format configured':'Missing or invalid')));
  cardNode.append(el('p','Body fields: '+(s.fields?.bodyFields||'Not configured')));
  cardNode.append(el('p','Image header: '+(s.fields?.headerImage?(s.fields?.headerImageUrlConfigured?'URL configured':'Missing URL'):'Disabled')));
  cardNode.append(el('p','Sender credentials and current webhook subscription are not verified by this status check.'));
  const counts=Object.entries(s.counts||{}).sort((a,b)=>a[0].localeCompare(b[0]));
  cardNode.append(table(['Outbox status','Records (sample)'],counts.map(([state,count])=>[state,count])));
  cardNode.append(el('p','Based on '+s.sampled+' outbox entries in document-ID order'+(s.sampleLimited?' (first '+(s.sampleLimit||100)+'; more exist)':'')+'. This is a bounded sample, not a recent-time total. Provider “accepted” means API acceptance, not delivered to recipient.','footnote'));
  cardNode.append(el('h3','Welcome message delivery receipts'));
  if(s.deliveryCounts){
   const labels={delivered:'Delivered',read:'Read by recipient',failed:'Delivery failed',sent:'Sent; delivery not confirmed',
    awaiting_receipt:'Accepted; awaiting delivery receipt',uncertain:'Delivery uncertain',not_sent:'Not sent / no acceptance recorded'};
   cardNode.append(table(['Matched receipt status','Records in same sample'],
    Object.entries(labels).map(([key,label])=>[label,s.deliveryCounts[key]||0])));
   cardNode.append(el('p','Delivered and Read require a signed Meta receipt matched to the welcome message. The two rows are separate latest states; read messages are not counted again as delivered.','footnote'));
  }else cardNode.append(el('p','Matched delivery receipts are not provided by this backend.','notice warning'));
  const webhook=s.webhookEvents||{counts:{},sampled:0,sampleLimited:false};
  cardNode.append(el('h3','Signed WhatsApp webhook events'));
  cardNode.append(table(['Event status','Records (sample)'],Object.entries(webhook.counts||{}).sort((a,b)=>a[0].localeCompare(b[0])).map(([kind,count])=>[kind,count])));
  cardNode.append(el('p','Sampled '+webhook.sampled+' signed metadata events in document-ID order'+(webhook.sampleLimited?' (more exist)':'')+'. These events include other messages and do not establish delivery of a particular welcome message. Zero events does not establish subscription status.','footnote'));

  cardNode.append(el('p',s.warning||'Never share Meta API tokens or private WhatsApp phone numbers.','footnote'));
  root.append(cardNode);
 }
 function sellerWelcomeCard(value){
  const node=card('WhatsApp welcome message','Current business verification submission. Approval, message acceptance and delivery are tracked separately.');
  node.dataset.whatsappWelcome='true';
  if(!value){node.append(el('p','This backend has not provided a current welcome-message record. Delivery is unverified.','notice warning'));return node;}
  const consentLabels={opted_in:'Opted in for the registered number',opted_out:'Opted out',phone_changed:'Saved consent uses a different number; new consent is needed',not_recorded:'No current consent recorded'};
  node.append(el('p','Current WhatsApp consent: '+(consentLabels[value.currentConsent]||'Unavailable')));
  const queues={not_queued:'No welcome queued for this submission',unavailable:'Message record does not match this seller and submission',
   queued:'Queued',sending:'Sending attempt in progress',accepted:'Accepted by Meta',skipped:'Skipped',
   configuration_required:'Template configuration needed',needs_review:'Sending attempt needs review',unknown:'Unknown'};
  node.append(el('p','Sending status: '+(queues[value.queueStatus]||'Unavailable')));
  const states={sent:'Sent by Meta; delivery not yet confirmed',delivered:'Delivered to the recipient',read:'Read by the recipient',
   failed:'Delivery failed',awaiting_receipt:'Awaiting a signed delivery receipt',uncertain:'Delivery is uncertain; review required',not_sent:'No delivery receipt for this submission'};
  node.append(el('p','Delivery: '+(states[value.deliveryStatus]||'Unverified'),
   value.deliveryConfirmed?'notice success':value.deliveryStatus==='failed'?'notice warning':'footnote'));
  const reasons={before_general_rollout:'The message predates the general sending rollout.',approval_or_consent_changed:'Approval, account or consent changed before sending.',
   phone_not_verified:'The registered phone was not verified.',approved_template_parameters_missing:'Approved template parameters are missing.',
   provider_response:'Meta rejected or did not confirm the sending request.',delivery_uncertain:'The sending response was uncertain; an automatic resend could duplicate the message.'};
  if(reasons[value.reason])node.append(el('p',reasons[value.reason]));
  if(value.providerErrorCode)node.append(el('p','Meta sending error code: '+value.providerErrorCode));
  if(value.deliveryErrorCode)node.append(el('p','Meta delivery error code: '+value.deliveryErrorCode));
  if(value.acceptedAt)node.append(el('p','Accepted: '+new Date(value.acceptedAt).toLocaleString('en-ZA')));
  if(value.receiptAt)node.append(el('p','Receipt observed: '+new Date(value.receiptAt).toLocaleString('en-ZA')));
  node.append(el('p','Current consent does not change the recorded outcome of a previous sending attempt. API acceptance alone does not confirm delivery.','footnote'));
  return node;
 }
 function overview(){
  const review=getReviewSummary(),stats=el('div',undefined,'overview-stats');
  const stat=(label,value,note,target,tone)=>{
   const b=el('button',undefined,'overview-stat '+tone);b.type='button';
   b.append(el('span',label,'overview-stat-label'),el('strong',String(value)),el('small',note),el('span','Open →','overview-stat-link'));
   b.onclick=()=>safely(()=>navigate(target));stats.append(b);
  };
  stat('Seller verification',review.loaded?review.count:'—',review.loaded?(review.hasMore?'Loaded queue · more available':'Loaded review queue'):'Queue unavailable — open to retry','approvals','tone-mint');
  stat('Seller records',sellerSnapshotLoaded?sellers.length:'—',sellerSnapshotLoaded?(next?'Loaded page · more available':'Loaded seller records'):'Registry unavailable — open to retry','sellers','tone-cream');
  stat('Approved sellers',sellerSnapshotLoaded?sellers.filter(s=>s.approvalStatus==='approved').length:'—','Among loaded seller records','sellers','tone-blue');
  stat('Historic mandate records',mandatesLoaded?mandates.length:'—',mandatesLoaded?(mandatesLimited?'First 50 archived records':'Archived for audit only'):'Mandate archive unavailable','billing','tone-sand');
  root.append(stats);

  const grid=el('div',undefined,'overview-grid');
  const desk=el('section',undefined,'panel overview-panel overview-desk');
  const deskHead=el('div',undefined,'overview-panel-heading');
  const deskTitle=el('div');deskTitle.append(el('h3','Your review desk'),el('p','Pick up where your team needs you.'));
  deskHead.append(deskTitle,el('span','QUICK ACTIONS','overview-kicker'));desk.append(deskHead);
  const actions=el('div',undefined,'overview-actions');
  for(const [target,label,desc,number] of [
   ['map','National business coverage map','Compare Teyza-verified shops with nearby Google business listings.','Open map'],
   ['sellers','Business accounts & approvals','One profile: verify the business and view what is missing.',review.loaded?String(review.count)+' loaded':'Open queue'],
   ['billing','Finance and membership','Check Paystack membership, settlement and archived mandates.',mandatesLoaded?String(mandates.length)+' loaded':'Open inbox'],
   ['support','Manage support requests','Follow up on the cases your team has recorded.','Open cases'],
   ['field','Manage the field team','Review applications, areas and visits.','Open HR']]){
    const b=el('button',undefined,'overview-action');b.type='button';
    const copy=el('span',undefined,'overview-action-copy');copy.append(el('strong',label),el('small',desc));
    b.append(el('span',label.slice(0,1),'overview-action-icon'),copy,el('span',number,'overview-action-meta'),el('span','→','overview-action-arrow'));
    b.onclick=()=>safely(()=>navigate(target));actions.append(b);
  }
  desk.append(actions);grid.append(desk);

  const mix=el('section',undefined,'panel overview-panel overview-mix');
  mix.append(el('h3','Seller status'),el('p',sellerSnapshotLoaded?
   (next?'Based on the loaded page; more records are available.':'Based on the currently loaded seller records.'):
   'Seller records have not loaded yet.'));
  if(sellerSnapshotLoaded&&sellers.length){
   const groups=[['Approved',sellers.filter(s=>s.approvalStatus==='approved').length,'approved'],
    ['Pending',sellers.filter(s=>s.approvalStatus==='pending').length,'pending'],
    ['Other',sellers.filter(s=>!['approved','pending'].includes(s.approvalStatus)).length,'other']];
   for(const [label,count,tone] of groups){const row=el('div',undefined,'mix-row');
    const line=el('div',undefined,'mix-label');line.append(el('span',label),el('strong',String(count)));
    const bar=el('div',undefined,'mix-bar');bar.setAttribute('aria-hidden','true');
    const fill=el('span',undefined,'mix-fill '+tone);fill.style.width=(count/sellers.length*100)+'%';bar.append(fill);row.append(line,bar);mix.append(row);}
  }else mix.append(el('p',sellerSnapshotLoaded?'No seller records were returned.':'Open the seller directory to retry.','overview-empty'));
  mix.append(button('Open seller directory',()=>navigate('sellers')));grid.append(mix);

  const recent=el('section',undefined,'panel overview-panel overview-sellers');
  const recentHead=el('div',undefined,'overview-panel-heading'),recentTitle=el('div');
  recentTitle.append(el('h3','Seller directory'),el('p','A quick look at loaded shops.'));
  recentHead.append(recentTitle,button('View all',()=>navigate('sellers')));recent.append(recentHead);
  if(sellerSnapshotLoaded&&sellers.length){
   const rows=sellers.slice(0,5).map(s=>{
    const name=el('div',undefined,'overview-seller-name');name.append(el('strong',s.shopName||'Unnamed shop'),el('small',s.category==='spaza'?'Spaza shop':s.category==='retail'?'Retail or wholesale':'Business'));
    return [name,tag(s.approvalStatus||'unknown'),button('Open account',async()=>{await navigate('sellers');await choose(s);})];
   });recent.append(table(['Shop','Verification',''],rows));
  }else recent.append(el('p',sellerSnapshotLoaded?'No seller records to show.':'Seller information is unavailable.','overview-empty'));
  grid.append(recent);

  const guidance=el('section',undefined,'panel overview-panel overview-guide');
  guidance.append(el('span','A LITTLE GUIDANCE','overview-kicker'),el('h3','A clear next step for every seller.'),
   el('p','Verify the owner first. Review any mandate separately; a submitted form is not a collected payment.'));
  guidance.append(button('Open seller verification',()=>navigate('approvals')));grid.append(guidance);
  root.append(grid);
 }
 async function choose(s){if(view==='products')view='sellers';const sameAccount=selected?.sellerUid===s.sellerUid&&detail!==null;selected=s;if(!sameAccount)accountTab=view==='billing'?'finance':'summary';detail=null;const loading=card('Opening seller account…',s.shopName);loading.setAttribute('role','status');root.replaceChildren(loading);loading.scrollIntoView({block:'start',behavior:'instant'});try{
    try{detail=await request('ops_seller_detail',{sellerUid:s.sellerUid});}
    catch(error){
      if(error.stale||![500,502,503,504].includes(error.status))throw error;
      detail=await request('ops_seller_profile',{sellerUid:s.sellerUid});
      accountTab='summary';
    }
    show();const account=root.querySelector('[data-seller-account]');
    account?.scrollIntoView({block:'start',behavior:'instant'});
    account?.focus({preventScroll:true});
   }catch(error){
     if(!error.stale){
       selected=null;detail=null;show();
       message('Business account details are temporarily unavailable. No approval or payment was changed. Refresh the backend and try again.','warning');
       root.scrollIntoView({block:'start',behavior:'instant'});
     }
     throw error;
   }}
 function sellerPicker(form){return choice(form,'Seller','sellerUid',sellers.map(s=>[s.sellerUid,s.shopName+' · '+s.sellerUid]),selected?.sellerUid||sellers[0]?.sellerUid);}
 function registry(){
   if(!detail&&view!=='billing')root.append(button('Review pending business verifications',()=>navigate('approvals')));
   const c=card(view==='billing'?'Choose a business for finance':'Business account directory',
     next?'Load more to find an account.':'Select a business to view one unified account profile.');const input=el('input');input.type='search';input.placeholder='Search shop, phone or email';input.setAttribute('aria-label','Search loaded sellers');const list=el('div');const draw=()=>{const term=input.value.toLowerCase();list.replaceChildren(table(['Shop / owner','Status','Subscription',''],sellers.filter(s=>[s.shopName,s.ownerEmail,s.phone].join(' ').toLowerCase().includes(term)).map(s=>[[s.shopName,s.ownerEmail].filter(Boolean).join(' · '),tag(s.accountConflict?'Account ownership conflict':s.approvalStatus==='approved'?'Business approved':'Verification in progress'),
      tag(s.accountConflict?'Review required':s.subscription==='premium'?'Premium account':s.subscription==='temporary_access'?'Temporary access':'Free account'),
      s.accountConflict?button('Review conflict',()=>showAccountConflict(s)):button('Open account',()=>choose(s))])));};input.oninput=draw;c.append(input,list);draw();if(next)c.append(button('Load more sellers',async()=>{const r=await request('ops_sellers',{after:next});sellers=[...sellers,...r.sellers];next=r.next;show();}));if(!detail){
      root.append(c);
      if(view==='billing'){closureReview();mandateQueue();}
      root.append(el('p','Select a business account to inspect its verification, shop visibility, membership, support and financial history.','footnote'));
      return;
   }

 function showAccountConflict(s){
   const warning=card('Account ownership conflict · '+s.ownerEmail,
     'Multiple historical seller documents share one email. We cannot infer which record owns Firebase Auth, nor copy approval, documents or Paystack history between UIDs.');
   warning.append(el('p','Affected seller UIDs: '+(s.conflictingSellerUids||[]).join(' · '),'notice warning'),
     el('p','Verify the authoritative Firebase Authentication UID and investigate historical records before any account migration. No seller approval, billing, or deletion has been changed.','footnote'));
   root.replaceChildren(warning,button('← Back to business directory',()=>show()));
 }
 function mandateQueue(){
   const box=el('details',undefined,'panel ops-card ops-legacy-archive');
   box.open=archiveExpanded;
   box.addEventListener('toggle',()=>{archiveExpanded=box.open;});
   const archiveToggle=el('summary');archiveToggle.append(el('h3','Historic Netcash mandate archive — read-only'));
   box.append(archiveToggle,
     el('p','Archived consent only. These mandates cannot authorise a new debit or prove a Paystack subscription.','footnote'));
   box.append(table(['Seller','Account ending','Bank','Mandate','Action'],
     mandates.map(m=>[m.shopName||m.sellerUid,'•••• '+(m.accountLast4||'—'),
       m.bankName||'—',tag(m.status),
       button('Open mandate',()=>choose(sellers.find(s=>s.sellerUid===m.sellerUid)||
         {sellerUid:m.sellerUid,shopName:m.shopName||'Seller'}))])));
   if(!mandatesLoaded)box.append(el('p','Unable to load mandates: '+(mandateError||'An unknown error occurred.')+'. Select Refresh to check again.','notice warning'));
   else if(!mandates.length)box.append(el('p','No mandates have been submitted.','footnote'));
   box.append(button('Refresh mandates',()=>refresh()));
   root.append(box);
 }
 async function inspectMandate(m){
   if(!m||!selected)return;
   const info=await request('ops_mandate_detail',{sellerUid:selected.sellerUid,mandateId:m.mandateId});
   const dialog=el('dialog');dialog.className='ops-mandate-dialog';
   const content=el('div',undefined,'ops-mandate-content');
   content.append(el('h3','R99 debit-order consent request · provider approval pending'),
     el('p','Shop: '+info.shopName+' · '+info.shopAddress),
     el('p','Seller email: '+(info.ownerEmail||'—')),
     el('p','Status: '+info.mandate.status+' · No debit has been collected by Teyza.'),
     el('p','Bank: '+info.mandate.bankName+' · Branch: '+info.mandate.branchCode),
     el('p','Account holder: '+info.sensitive.accountHolder),
     el('p','Account number: '+info.sensitive.accountNumber),
     el('p','Account type: '+info.sensitive.accountType),
     el('p','Contact: '+info.sensitive.firstName+' '+info.sensitive.surname+' · '+info.sensitive.phone),
     el('p','Owner ID: '+info.sensitive.documentKind+' '+info.sensitive.documentNumber),
     el('p','Mandate reference: '+info.mandate.mandateId),
     el('p','First collection: '+info.mandate.firstDate+' · day '+info.mandate.collectionDay+' monthly'),
     el('p','Accepted: '+new Date(info.mandate.acceptedAt).toLocaleString('en-ZA')),
     el('p','Consent text: '+info.mandate.terms),
     el('p','Sensitive details are displayed only to authorised administrators and this view is audited.',
       'notice warning'));
   const exportedSellerUid=info.sellerUid,exportedId=info.mandate.mandateId;
   const download=button('Download historical mandate PDF',async()=>{
     if(!confirm('This historical document contains full bank and identity details. It is not authority for a new debit. Continue?'))return;
     const exportData=await request('ops_mandate_export',{
       sellerUid:exportedSellerUid,mandateId:exportedId});
     downloadMandateRequestPdf(exportData);
     message('Confidential mandate request downloaded. Keep this historical document private. New Netcash collection is retired.','success');
   },'primary');
   content.append(download,el('p','Includes seller consent, shop address, bank details and R99 dates. It is NOT a Netcash-approved signed mandate; a checkbox alone is insufficient.','footnote'));
   const close=el('button','Close and clear details','button primary');
   close.type='button';close.onclick=()=>dialog.close();
   content.append(close);dialog.append(content);
   dialog.addEventListener('close',()=>{dialog.replaceChildren();dialog.remove();});
   document.body.append(dialog);dialog.showModal();
 }
 function mandateReview(m){
   const box=card('Historic Netcash mandate · '+(m.shopName||'Seller'),
     'Archived consent only. New Netcash collections and approvals are disabled; no payment is recorded.');
   box.append(tag(m.status),el('p',m.bankName+' · account ending '+m.accountLast4),
     el('p','First requested collection date: '+m.firstDate),
     button('View private mandate (audited)',()=>inspectMandate(m)));
   if(detail?.mandateAccessActive&&detail.mandateAccessUntil)box.append(el('p',
     (detail.mandateAccessKind==='processing_7d'?'Processing access until ':'Provider-confirmed access until ')+
       new Date(detail.mandateAccessUntil).toLocaleString('en-ZA'),'notice success'));
   box.append(el('p','This Netcash record is retained for audit only. Future selling access requires independently verified Paystack payment.','notice warning'));
   root.append(box);
 }
 function closureReview(){const box=card('Account closures and payment review','Cancellation is complete only when Paystack confirms it. Investigate needs-attention items and any checkout or refund still open.');
  const relevant=closures.filter(x=>x.seller&&x.needsBillingReview);
  box.append(table(['Seller ID','Deletion reference','Paystack cancellation',''],relevant.map(x=>[
   x.uid,x.reference,tag(x.paystackCancellationStatus||'billing review'),
   button('Open seller payment review',()=>choose(sellers.find(s=>s.sellerUid===x.uid)||{sellerUid:x.uid,shopName:'Seller'}))])));
  if(closuresNext)box.append(button('Load more account closures',async()=>{const r=await request('ops_account_deletion_queue',{after:closuresNext});closures.push(...(r.requests||[]));closuresNext=r.nextAfter||null;show();}));
  root.append(box);
 }
  const d=detail,account=card(d.seller.shopName,'Seller account · '+d.seller.sellerUid);account.dataset.sellerAccount=d.seller.sellerUid;account.tabIndex=-1;account.append(button('← Back to seller directory',async()=>{selected=null;detail=null;show();root.scrollIntoView({block:'start',behavior:'instant'});}));account.append(el('p',d.seller.ownerEmail+' · '+d.seller.phone),
    el('p',d.seller.address),
    tag(d.seller.approvalStatus==='approved'?'Business approved':'Verification pending'),
    tag(d.membershipPaid?'Premium account':d.complimentaryAccess?'Temporary access · not paid':'Free account'));
  account.append(el('p','Account ID: '+d.seller.sellerUid+' · '+(d.businessAccount?.type||'Business')));
  if(d.seller.approvalStatus!=='approved')
    account.append(el('p','The registration is recorded. Final identity and business verification is pending; payment is a separate decision.','notice warning'));if(d.seller.approvalStatus==='approved')
    account.append(el('p','Business approval is complete. Your shop listing can be free and live; subscription status is separate. Do not approve the seller or products again.','notice success'));
  else account.append(button('Open approval desk',()=>navigate('approvals')));
  root.append(account);
  const accountTabs=el('nav',undefined,'ops-account-tabs');
  accountTabs.setAttribute('aria-label','Business account sections');
  for(const [key,label] of [
    ['summary','Overview'],['verification','Verification'],['shop','Shop & selling'],
    ['finance','Finance'],['chat','Support']
  ]){
    const control=el('button',label,'button '+(accountTab===key?'primary':'quiet'));
    control.type='button';control.setAttribute('aria-current',accountTab===key?'page':'false');
    control.onclick=()=>{accountTab=key;show();root.querySelector('[data-seller-account]')?.scrollIntoView({block:'start',behavior:'instant'});};
    accountTabs.append(control);
  }
  root.append(accountTabs);
  if(d.partial){
    const limited=card('Business account summary · limited service',
      'Full account details returned a server error. The basic registration status is available, but documents, payments, shop product counts and financial history have NOT been loaded.');
    limited.append(el('p','Business verification: '+(d.seller.approvalStatus==='approved'?'Approved':'Pending')),
      el('p','Community listing: '+(d.businessAccount?.isPublic?'Live':'Not yet live')),
      el('p','Selling: '+(d.membershipPaid?'Verified Premium':d.complimentaryAccess?'Temporary access':'Free')),
      el('p','The detailed backend must recover before financial or verification decisions can be made.','notice warning'),
      button('Retry complete account',()=>choose({...sellers.find(x=>x.sellerUid===d.seller.sellerUid),sellerUid:d.seller.sellerUid,shopName:d.seller.shopName})));
    root.append(limited);
    return;
  }
  if(accountTab==='summary'){
    const life=d.businessAccount||{},isApproved=d.seller.approvalStatus==='approved';
    const summary=card('Business account overview',
      'One business verification outcome. Membership and settlement are separate finance decisions.');
    summary.append(el('p','Business type: '+(life.type||'Registered business')),
      el('p','Business verification: '+(isApproved?'Approved':'Verification pending')),
      el('p','Community visibility: '+(life.isPublic?'Shop is live':'Not yet live')),
      el('p','Selling entitlement: '+(d.membershipPaid?'Premium account':
        d.complimentaryAccess?'Temporary access · not a payment':'Free account · unable to sell')),
      el('p','Product approval: Not required; products publish automatically after verified membership.'));
    if(!isApproved){
      const remaining=life.missingRequirements||[];
      summary.append(el('p',remaining.length?
        'Registration checklist still missing: '+remaining.join(', ').replaceAll('_',' '):
        'Uploaded requirements look complete; final identity review has not yet been recorded.',
        'notice warning'),button('Open one verification checklist',()=>{accountTab='verification';show();}));
    }
    if(isApproved&&!life.isPublic)
      summary.append(el('p','Check shop location and publication status under Shop & selling.','notice warning'));
    summary.append(button('View membership & finance',()=>{accountTab='finance';show();}),
      button('View seller support',()=>{accountTab='chat';show();}));
    root.append(summary);
    root.append(sellerWelcomeCard(d.whatsappWelcome));
  }
  if(accountTab==='verification'){
    const life=d.businessAccount||{},checks=life.verificationChecks||[];
    const review=card('One business verification checklist','Registration is free. Email and phone checks are automatic. An uploaded ID and selfie still require genuine identity review; uploading does not prove identity.');
    if(checks.length)review.append(table(['Requirement','Status'],checks.map(x=>[
      x.label,tag(x.complete?'Complete':'Missing')
    ])));
    review.append(el('p',d.seller.approvalStatus==='approved'?
      'Final business approval: Approved. No repeat approval required.':
      'Final business approval: Awaiting business and identity review. No payment is required to be verified.',
      d.seller.approvalStatus==='approved'?'notice success':'notice warning'));
    if(d.seller.approvalStatus!=='approved')
      review.append(button('Review final verification decision',()=>navigate('approvals')));
    root.append(review);
    root.append(sellerWelcomeCard(d.whatsappWelcome));
    sellerDocuments();
  }
  if(accountTab==='shop'){
  const status=d.sellingStatus;
  if(status){
    const review=card('Business approval · free listing · premium selling','One final seller approval only. Free shop discovery is separate from verified membership; products do not require individual admin approval.');
    review.append(el('p','Business verification: '+(status.sellerApproved?'Approved':'Still in progress')),
      el('p','Registration: '+(status.shopSetupComplete?'Complete':'Needs finishing')),
      el('p','Community listing: '+(d.businessAccount?.isPublic?'Shop is live':'Not yet live')),
      el('p','Selling account: '+(d.membershipPaid?'Premium account':
        d.complimentaryAccess?'Temporary access · not subscribed':'Free · upgrade needed after verification')),
      el('p','Public products: '+Number(status.publicProductCount||0)+' · No individual product approvals'));
    if(status.publicProductsAllowed===false){
      review.append(el('p','Wholesaler listing only. Supplier products and prices are not shown on the public shopper app.','notice'));
    }else{
      review.append(el('p','Saved seller products: '+(status.savedDraftCount??'Not checked')+
        ' · Live-priced products: '+(status.publicProductCount||0)));
      if(status.draftLimitReached)review.append(el('p','More than 200 private drafts found. Contact Teyza support before publishing.','notice warning'));
      if(status.canSell&&status.publicProductCount>0&&
          (status.savedDraftCount||0)<=status.publicProductCount)
        review.append(el('p','These products are already published. There is no need to approve them again. Check their public-directory and nearby-location status below.','notice success'));
      if(status.canSell&&((status.savedDraftCount||0)>(status.publicProductCount||0))){
        const form=el('form',undefined,'ops-form');
        field(form,'Reason to repair the seller catalogue sync','reason','textarea');
        check(form,'I checked the shop approval and selling entitlement. This publishes the seller’s saved product prices and stock, without collecting or recording R99.','confirmed');
        submit(form,'Repair saved-product sync',async fd=>{
          const reason=String(fd.get('reason')||'').trim();
          if(reason.length<15)throw Error('Explain this publication in at least 15 characters.');
          if(!confirm('Repair the approved seller’s existing product sync? This is not an extra product approval or a payment.'))return;
          const result=await request('ops_catalogue_publish',{sellerUid:d.seller.sellerUid,reason,confirmed:true});
          await choose(selected);
          message((result.publicProductCount||0)+' products synced to the shopper catalogue. No extra approval was recorded.','success');
        });
        review.append(form);
      }
    }
    const visibility=d.shopperVisibility;
    if(visibility){
      const details=el('div',undefined,'ops-visibility-diagnostic');
      details.append(el('h4','Shopper discovery and location check'),
        el('p','Public directory eligibility: '+(visibility.directoryEligible?'Approved and active':'Not currently eligible')+
          ' · Public-feed priced products: '+Number(visibility.publicProductCount||0)));
      if(!visibility.hasValidPin){
        const problem=visibility.status==='address_changed'
          ?'The seller changed the shop address after setting the location. Save a new shop pin matching the updated address.'
          :visibility.status==='pin_expired'
          ?'The saved Google shop coordinates have expired. Refresh and save the shop location.'
          :visibility.status==='seller_not_public'
          ?'This shop is not eligible for the public directory yet. Check the current seller verification and approval.'
          :'No valid shop coordinates are available. Ask the seller to open My business → Shop location, confirm the address, and save the pin.';
        details.append(el('p',problem,'notice warning'));
      }else{
        details.append(el('p','Valid physical shop pin: '+Number(visibility.latitude).toFixed(5)+
          ', '+Number(visibility.longitude).toFixed(5)+
          '. Customer results use the distance from their saved delivery location within the selected search radius.','notice success'));
      }
      review.append(details);
    }
    if(!status.sellerApproved){
      review.append(el('p','Business verification is still pending. Uploaded identity evidence is not a separate final approval. Use the one checklist in this account.','notice warning'),
        button('Open verification checklist',()=>{accountTab='verification';show();}));
    }else if(!status.shopSetupComplete)
      review.append(el('p','Registration is approved. Finish shop setup and phone verification.','notice warning'));
    else if(!status.sellingAccessActive)
      review.append(el('p','Shop approval is complete and is not a charge. The free listing can be discoverable; to sell or advertise the business needs a verified premium membership (or an audited temporary access grant). The seller upgrades independently. No product-by-product approval is required.','notice warning'));
    if(d.mandateAccessActive)review.append(el('p',
      (d.mandateAccessKind==='processing_7d'?'7-day processing access until ':'30-day provider-accepted access until ')+
      new Date(d.mandateAccessUntil).toLocaleString('en-ZA'),'notice success'));
    root.append(review);
  }
  }
  if(accountTab==='finance'){
  const sellerMandate=mandates.find(m=>m.sellerUid===d.seller.sellerUid);
  if(sellerMandate)mandateReview(sellerMandate);
  // Seller ID approval is independent from Paystack purchase confirmation.
  const billing=card('Paystack seller membership',d.membershipPaid?'Seller membership verified by Paystack.':
    'No active verified Paystack membership. Shop review can be completed, but products remain disabled until payment is confirmed.');
  billing.append(tag(d.membershipPaid?'Paystack paid':d.complimentaryAccess?'Admin promotional access · not a payment':'Not paid'));
  billing.append(el('p','Mode: '+(d.paystackMode==='live'?'Live Paystack':'Paystack TEST — not real money')));
  billing.append(el('p','Membership: '+(d.billing?.status||'not started')+
    ' · Plan: '+(d.seller.listingPlan||'free')+
    ' · Renewal: '+(d.billing?.renewalSetup||'not scheduled')));
  if(d.billing?.paidUntil)
    billing.append(el('p','Paid until: '+new Date(d.billing.paidUntil).toLocaleString('en-ZA')));
  if(d.complimentaryAccess){
    billing.append(el('p','Promotional access ends: '+new Date(d.complimentaryUntil).toLocaleString('en-ZA')+' · Reason: '+(d.complimentaryReason||'')));
    billing.append(button('Revoke promotional access',async()=>{
      const reason=prompt('Enter a reason for revoking temporary access (at least 15 characters):');
      if(!reason||reason.trim().length<15)throw Error('A revocation reason of at least 15 characters is required.');
      if(!confirm('Revoke this complimentary grant now? This does not refund any real payment.'))return;
      await request('ops_complimentary_revoke',{sellerUid:d.seller.sellerUid,
        reason:reason.trim(),confirmed:true});
      message('Temporary access revoked and audited. Public product eligibility updated.','success');
      await choose(selected);
    }));
  }
  billing.append(el('p','New subscriptions must be authorised by the seller with Paystack card checkout on the Teyza website. Historic Netcash mandates remain read-only and are not chargeable.','footnote'));
  billing.append(el('p','Standard Premium remains R99/month. Admins may run occasional audited 7-, 14-, or 30-day promotional access grants for approved shops; these are not price discounts or Paystack payments.','footnote'));
  if(d.paystackMode!=='live')
    billing.append(el('p','TEST MODE: a successful sandbox payment does not mean real funds were collected. Do not activate a live seller on test transactions.','notice warning'));
  if(d.seller.approvalStatus==='approved'&&!d.membershipPaid&&!d.complimentaryAccess){
    const exception=el('form',undefined,'ops-form');
    choice(exception,'Admin promotional access','days',[[7,'7 days'],[14,'14 days'],[30,'30 days']],7);
    field(exception,'Campaign name / reason (audited)','reason','textarea');
    const confirmText=check(exception,'This is a time-limited complimentary grant, not a Paystack payment.','confirmed');
    submit(exception,'Grant promotional access',async fd=>{
      const reason=String(fd.get('reason')||'').trim();
      if(reason.length<15)throw Error('Enter a reason of at least 15 characters.');
      if(!confirm('Grant time-limited Premium access as an admin promotion without recording payment? Seller approval and identity verification remain mandatory. The standard R99 subscription price does not change.'))return;
      await request('ops_complimentary_access',{sellerUid:d.seller.sellerUid,
        days:Number(fd.get('days')),reason,confirmed:true});
      message('Admin promotional access granted with an audit record and expiry. No Paystack payment was recorded.','success');
      await choose(selected);
    });
    billing.append(exception);
  }
  root.append(billing);
  const payment=card('Payment references','Only references issued for this seller are eligible for confirmation. The server independently verifies payment with Paystack.');
  payment.append(table(['Reference','Type','Amount','Status','Action'],
    (d.payments||[]).map(row=>[
      row.reference,row.kind,money(row.amountCents),tag(row.status),
      row.status==='pending'&&/^TZM[_-]/.test(row.reference)?
        button('Verify with Paystack',async()=>{
          const result=await request('ops_paystack_confirm',{sellerUid:d.seller.sellerUid,reference:row.reference});
          await choose(selected);
          message(result.verified?'Paystack payment verified. Seller product eligibility has been refreshed.':'Payment needs refund review before this account can be closed.',result.verified?'success':'warning');
        }):row.status==='refund_review'?button('Verify processed refund',async()=>{
          const refundId=prompt('Enter the numeric Paystack refund ID after issuing a full refund:');
          if(refundId===null)return;
          if(!/^[0-9]{1,20}$/.test(refundId.trim()))throw Error('Enter a valid numeric Paystack refund ID.');
          await request('ops_paystack_refund_confirm',{sellerUid:d.seller.sellerUid,reference:row.reference,refundId:refundId.trim()});
          await choose(selected);message('Paystack confirmed the full refund was processed.','success');
        }):''
    ])));
  if(!(d.payments||[]).length)
    payment.append(el('p','No Paystack checkout reference has been recorded for this seller. The seller must use a supported checkout channel.','footnote'));
  root.append(payment);
  const settlement=card('Shopper order payments · Paystack','Paystack checkout for physical goods uses a verified seller subaccount. This is separate from Teyza seller membership fees.');
  if(d.payout?.connected)settlement.append(tag('Connected '+d.payout.mode),
    el('p',d.payout.businessName+' · '+d.payout.subaccountCode+' · Platform percentage configured at Paystack: '+d.payout.percentageCharge+'%'));
  else settlement.append(el('p','No settlement subaccount linked for this shop. Buyers cannot pay this seller through Paystack yet.','notice warning'));
  const payoutForm=el('form',undefined,'ops-form');
  field(payoutForm,'Verified Paystack subaccount code (ACCT_)','subaccountCode','text',d.payout?.subaccountCode||'');
  check(payoutForm,'I inspected this approved shop beneficiary and its bank settlement information in Paystack.','confirmed');
  submit(payoutForm,'Verify and connect Paystack',async fd=>{
    const code=String(fd.get('subaccountCode')||'').trim();
    if(!confirm('Link Paystack '+code+' to '+d.seller.shopName+' after verification? No debit or transfer will be initiated.'))return;
    const result=await request('ops_order_subaccount',{sellerUid:d.seller.sellerUid,
      subaccountCode:code,confirmed:true});
    message('Seller Paystack subaccount '+result.subaccountCode+' verified in '+result.mode+' mode.','success');
    await choose(selected);
  });
  settlement.append(payoutForm);root.append(settlement);
  }
  if(accountTab==='shop'){
  const catalogue=card('Seller products','An approved shop with active Paystack or temporary selling access can publish saved stock. Private drafts are not made public by approval or temporary access alone; use the seller’s Publish saved products action, or an audited admin catalogue repair.');
  const submitted=d.catalogue?.products||[];
  catalogue.append(tag(d.catalogue?.status||'not submitted'));
  catalogue.append(el('p',submitted.length+' products in the current listing.'));
  catalogue.append(table(['Product','Category','Price','Stock'],submitted.map(p=>[
    p.name||p.id,p.category||'Other',money(p.priceCents||0),p.stock??'Not supplied'
  ])));
  if(d.sellingStatus?.canSell===true&&d.sellingStatus?.publicProductsAllowed!==false&&Number(d.sellingStatus?.savedDraftCount||0)>0&&!Number(d.sellingStatus?.publicProductCount||0)){
    catalogue.append(el('p','This business has saved products and valid selling access, but no public products. Ask the seller to select Publish saved products, or use Repair saved-product sync in Shop & selling. Neither action creates a payment or adds another business approval.','notice warning'));
  }
  if(!d.canApproveCatalogue)catalogue.append(el('p','Products remain private until seller approval, shop setup and verified or temporary selling access are complete. Check the publication status above.','notice warning'));
  root.append(catalogue);
  }
  if(accountTab==='finance'){
  const statement=card('Historical seller statement','Existing manual invoices and receipts are kept for audit only. They no longer enable product selling.');
  statement.append(button('Print historical statement',()=>printStatement(d)));
  statement.append(table(['Date','Description','Period','Reference','Charge','Payment','Balance'],
    d.entries.map(e=>statementRows([e])[0])));
  root.append(statement);
  }
  if(accountTab==='chat')sellerAccountSupport(d);
 }

 function sellerAccountSupport(d){
   const sellerUid=d.seller.sellerUid,ticketId='seller_'+sellerUid;
   const panel=card('Teyza Support · '+d.seller.shopName,
     'Private business-owner conversation. Customer chat is separate. Support cannot activate memberships or send payment links.');
   const history=el('div',undefined,'ops-support-thread');
   const load=async()=>{
     try{
       const response=await request('ops_support_thread',{ticketId});
       if(detail?.seller?.sellerUid!==sellerUid||accountTab!=='chat')return;
       history.replaceChildren();
       const rows=response.messages||[];
       if(!rows.length)history.append(el('p','No messages have been sent.'));
       for(const m of rows){
         const bubble=el('div',undefined,'ops-support-bubble');
         bubble.append(el('strong',m.sender==='admin'?'Teyza Support':'Business owner'),el('p',m.text));
         history.append(bubble);
       }
     }catch(error){
       if(error.stale)return;
       if(error.status===404)history.replaceChildren(el('p','No conversation yet. The seller can start one from the app.'));
       else throw error;
     }
   };
   panel.append(button('Load conversation',load),history);
   const reply=el('form',undefined,'ops-form');
   field(reply,'Message to business owner (no payment links)','message','textarea');
   submit(reply,'Reply to seller',async fd=>{
     const msg=String(fd.get('message')||'').trim();
     if(msg.length<2)throw Error('Write a reply before sending.');
     await request('ops_support_reply',{ticketId,message:msg,
       messageId:'a'+Date.now().toString()+Math.random().toString(36).slice(2,10)});
     message('Support reply sent. No billing or approval changed.','success');
     await load();
   });
   panel.append(reply,button('Open support inbox',()=>navigate('support')));
   root.append(panel);
 }
 function productsView(){
   root.append(el('p','Only submitted seller catalogues appear here. Approving products never bypasses ID/selfie checks or Paystack payment verification.','footnote'));
   root.append(table(['Shop','Products','Seller approval','Paystack','Action'],
     catalogueQueue.map(row=>[
       row.shopName+' · '+row.ownerEmail,row.productCount,tag(row.approvalStatus),
       tag(row.paidMembership?'verified Paystack':row.complimentaryAccess?'temporary complimentary access':row.paymentStatus),
       button('Review products',()=>choose(row))
     ])));
   if(!catalogueQueue.length)
     root.append(el('p','No product catalogue submissions are waiting for review.','footnote'));
   if(catalogueLimited)
     root.append(el('p','Showing the first 50 pending submissions. Ask Teyza operations for additional review pagination.','footnote'));
   const adPanel=card('Wholesale advertising review',
     'In-app supplier promotions go only to spaza shops that opt in. Wholesaler products do not appear publicly.');
   if(wholesaleAdError)adPanel.append(el('p','Campaigns could not be loaded: '+wholesaleAdError,'notice warning'));
   if(!wholesaleAdQueue.length&&!wholesaleAdError)adPanel.append(el('p','No new wholesaler campaigns.','footnote'));
   for(const ad of wholesaleAdQueue){
     const item=el('section',undefined,'ops-review-item');
     item.append(el('h4',ad.supplierName+' · '+ad.title),el('p',ad.message),
       el('p','Participating spaza targets: '+ad.targetCount));
     const form=el('form',undefined,'ops-form');
     choice(form,'Decision','decision',[['approved','Approve moderated offer'],['rejected','Reject offer']],'approved');
     field(form,'Review note','reason','textarea','',false);
     check(form,'I checked the content. It will be visible only to spaza shops that opted in.','confirmed');
     submit(form,'Save advertising decision',async fd=>{
       const decision=fd.get('decision'),reason=String(fd.get('reason')||'').trim();
       if(decision==='rejected'&&reason.length<12)throw Error('Explain the rejection.');
       await request('ops_wholesale_ad_review',{campaignId:ad.id,decision,reason,confirmed:true});
       await refresh();message('Wholesaler advertising decision saved.','success');
     });
     item.append(form);adPanel.append(item);
   }
   root.append(adPanel);
   const panel=card('Teyza Ads · Shopper home review',
     'A spaza or local-business ad needs separate content approval and verified one-time payment before the sponsored card is visible to shoppers.');
   if(shopperAdError)panel.append(el('p','Shopper ad queue unavailable: '+shopperAdError,'notice warning'));
   if(!shopperAdQueue.length&&!shopperAdError)panel.append(el('p','No shopper-facing ads awaiting review.','footnote'));
   for(const ad of shopperAdQueue){
     const item=el('section',undefined,'ops-review-item');
     item.append(el('h4',ad.shopName+' · '+ad.title),el('p',ad.message),
       el('p',ad.radiusKm+' km radius · R'+(ad.amountCents/100).toFixed(2)+' for 7 days · Not yet paid'));
     item.append(button(shopperAdPreview?.id===ad.id?'Hide ad creative':'Inspect ad creative',async()=>{
       if(shopperAdPreview?.id===ad.id){shopperAdPreview=null;show();return;}
       const preview=await request('ops_ads_preview',{advertisementId:ad.id});
       if(typeof preview.imageBase64!=='string'||!preview.imageBase64)throw Error('Ad creative missing');
       shopperAdPreview={id:ad.id,bytes:preview.imageBase64};show();
     }));
     if(shopperAdPreview?.id===ad.id){
       const img=el('img');img.alt='Creative submitted by '+ad.shopName;
       img.src='data:image/jpeg;base64,'+shopperAdPreview.bytes;
       img.style.cssText='display:block;max-width:100%;max-height:300px;object-fit:contain;margin:12px 0';
       item.append(img);
       const form=el('form',undefined,'ops-form');
       choice(form,'Decision','decision',[['approved','Approve creative'],['rejected','Reject creative']],'approved');
       field(form,'Review note (mandatory for rejection)','reason','textarea','',false);
       check(form,'I personally inspected the image and advertiser. Approval alone does not charge or publish this campaign.','confirmed');
       submit(form,'Save shopper ad decision',async fd=>{
         const decision=String(fd.get('decision')),reason=String(fd.get('reason')||'').trim();
         if(decision==='rejected'&&reason.length<12)throw Error('Explain the rejection in 12 or more characters.');
         await request('ops_ads_review',{advertisementId:ad.id,decision,reason,confirmed:true});
         shopperAdPreview=null;await refresh();
         message('Shopper ad moderated. Verified payment is still required for display.','success');
       });
       item.append(form);
     }else item.append(el('p','Inspect the uploaded image before taking an approval decision.','footnote'));
     panel.append(item);
   }
   root.append(panel);
 }
 async function chooseUser(user){
  userSelected=user.uid;userDetail=null;
  userDetail=(await request('ops_user_detail',{userUid:user.uid}));
  if(view==='users'){
    show();
    const accountCard=root.querySelector('[data-user-detail]');
    accountCard?.setAttribute('tabindex','-1');
    accountCard?.scrollIntoView({block:'start',behavior:'instant'});
    accountCard?.focus({preventScroll:true});
  }
 }
 const consultantProvinces=['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape'];
 function nbcProvinceFields(form,selected=[]){
  const box=el('fieldset',undefined,'ops-form');
  box.append(el('legend','Consultant provincial allocation'),el('p','The first province opens automatically at sign-in. Additional provinces are optional.','footnote'));
  const primary=choice(box,'Primary province','primaryProvince',[['','Select province'],...consultantProvinces.map(p=>[p,p])],selected[0]||'');primary.required=true;
  const extras=el('fieldset');extras.append(el('legend','Additional provinces (optional)'));
  const checks=consultantProvinces.map(p=>{const label=el('label',undefined,'confirm-check'),input=el('input');input.type='checkbox';input.value=p;input.checked=selected.slice(1).includes(p);label.append(input,el('span',p));extras.append(label);return input;});
  box.append(extras);
  function sync(){for(const c of checks){if(c.value===primary.value)c.checked=false;c.disabled=c.value===primary.value;}}
  primary.addEventListener('change',sync);sync();form.append(box);
  return {box,values:()=>primary.value?[primary.value,...checks.filter(c=>c.checked&&!c.disabled).map(c=>c.value)]:[]};
 }
 function nbcSenderFields(form,existing=null){
  const box=el('fieldset',undefined,'ops-form');
  box.append(el('legend','Company WhatsApp allocation'),el('p','Separate from the consultant login email. Use a verified company-controlled manual WhatsApp number, not the official Meta number. Sharing requires explicit linked-device authorisation.','footnote'));
  const number=field(box,'Authorised company WhatsApp number','manualSender','tel',existing?.sender||'',false);
  number.maxLength=40;number.placeholder='e.g. 07… or +27…';number.readOnly=!!existing?.sender;
  const note=field(box,'Company ownership and linked-device verification','manualSenderNote','textarea','',false);note.maxLength=300;
  const sharing=check(box,'Allow controlled sharing of this company WhatsApp account','manualSenderShared');sharing.required=false;sharing.checked=existing?.shared===true;
  const verified=check(box,'I verified company ownership and the authorised linked-device allocation.','manualSenderConfirmed');
  function sync(){const entered=Boolean(number.value.trim());note.required=entered;verified.required=entered;note.disabled=!entered;sharing.disabled=!entered;verified.disabled=!entered;if(!entered){sharing.checked=false;verified.checked=false;}}
  number.addEventListener('input',sync);sync();form.append(box);
  return {box,number,value:()=>number.value.trim()?{sender:number.value.trim(),note:note.value.trim(),shareConfirmed:sharing.checked,confirmed:verified.checked}:null};
 }
 function userManagement(){
  root.append(el('p','Create shoppers, sellers or National Business Development Consultants using a private Firebase account setup email. Consultants have Business Acquisition access only. Newly invited sellers still must verify their phone, upload documents and pass the normal administrator review. Full administrator privileges are granted separately by the project owner.','footnote'));
  const create=card('Add a user','The user chooses their own password from an email link; Teyza never displays or stores it in this admin screen.'),
    form=el('form',undefined,'ops-form');
  field(form,'Full name','displayName','text');
  field(form,'Email address','email','email');
  const role=choice(form,'User type','requestedRole',[['shopper','Shopper'],['seller','Seller (registration still required)'],['acquisition_admin','National Business Development Consultants (Business Acquisition only)']],'shopper');
  const allocation=nbcProvinceFields(form),sender=nbcSenderFields(form);
  sender.box.append(el('p','Optional: reserve the sender now, or allocate it later. The reservation cannot send until email verification, Admin activation and the pilot gate are complete.','footnote'));
  const syncRole=()=>{const show=role.value==='acquisition_admin';for(const box of [allocation.box,sender.box]){box.hidden=!show;box.disabled=!show;}};role.addEventListener('change',syncRole);syncRole();
  check(form,'I confirm this person requested a Teyza account and may receive an email invitation.','confirmed');
  submit(form,'Create account and send setup email',async fd=>{
    const address=String(fd.get('email')||'').trim();
    const restricted=fd.get('requestedRole')==='acquisition_admin';
    const provinces=allocation.values(),manualSender=restricted?sender.value():null;
    if(restricted&&!provinces.length)throw Error('Select a primary province.');
    if(!confirm('Create a Teyza account and send a password-setup email to '+address+'?'+(restricted?' Allocate '+provinces.join(', ')+'. Business Acquisition access only. No full administrator privileges will be granted.'+(manualSender?' Reserve company sender '+manualSender.sender+' (inactive until verified).':''):'')))return;
    const reply=await request('ops_user_create',{
      displayName:fd.get('displayName'),email:address,
      requestedRole:fd.get('requestedRole'),confirmed:true,...(restricted?{provinces,...(manualSender?{manualSender}: {})}: {})
    });
    message(reply.inviteSent?
      (restricted?'Consultant registered and allocated to '+provinces.join(', ')+'. ':'Account created. ')+'Firebase sent a password-setup email; the user must also verify their email.'+(reply.user?.nbcManualSender?' Company WhatsApp reserved; activate after verification.':''):
      'Account created, but Firebase could not send the setup email. Select this account and use Resend setup email.','success');
    if(reply.user?.uid)userSelected=reply.user.uid;
    await refresh();
  });
  create.append(form);root.append(create);
  const directory=card('Firebase users',usersNext?'More accounts available; load additional pages to search.':'Search the loaded accounts.'),
    search=el('input'),list=el('div');
  search.type='search';search.placeholder='Search email, name or UID';search.setAttribute('aria-label','Search loaded Firebase users');
  function draw(){
    const q=search.value.toLowerCase();
    list.replaceChildren(table(['Account','Email status','Access',''],users.filter(u=>
      [u.email,u.displayName,u.uid].join(' ').toLowerCase().includes(q)).map(u=>[
        (u.displayName||'Anonymous shopper')+' · '+(u.email||'No email')+' · '+u.uid,
        tag(u.verified?'Email verified':'Not verified'),
        tag(u.admin?'Administrator':u.disabled?'Suspended':u.acquisitionAdmin?'NBC · '+(u.nbcAllocation?.provinces?.[0]||'Province not allocated'):'Active'),
        button('View user',()=>chooseUser(u))])));
  }
  search.oninput=draw;directory.append(search,list);draw();
  if(usersNext)directory.append(button('Load more users',async()=>{
    const page=await request('ops_users',{after:usersNext});
    users.push(...page.users.filter(u=>!users.some(existing=>existing.uid===u.uid)));
    usersNext=page.next;show();
  }));
  root.append(directory);
  if(!userDetail)return;
  const {user,seller}=userDetail,
    view=card(user.displayName||user.email||'Account',user.uid);
  view.dataset.userDetail=user.uid;
  view.append(button('← Back to users',()=>{userSelected=null;userDetail=null;show();root.querySelector('[aria-label="Search loaded Firebase users"]')?.focus();}));
  view.append(el('p',user.email||'No email linked'),
    el('p','Email: '+(user.verified?'verified':'not verified')+
      ' · Account: '+(user.disabled?'suspended':'active')+
      ' · Authentication: '+(user.providers.length?user.providers.join(', '):'email / anonymous')),
    el('p',user.acquisitionAdmin?'Role: National Business Development Consultant (Business Acquisition only)':user.admin?'Role: Full administrator':'Role: Standard account'),
    el('p',seller?'Seller: '+seller.shopName+' · '+seller.category+' · Account approval: '+seller.approvalStatus:
      user.acquisitionAdmin?'No seller profile (National Business Development Consultant)':'Shopper / no registered seller profile'),
    el('p',user.invitationStatus?
      'Invitation: '+user.invitationStatus:'Account invitation not created through admin.'));
  if(user.acquisitionAdmin){
    if(user.nbcRegistrationOnly)view.append(el('p',user.nbcOperationalEnabled?'Operational pilot approved for this account.':'Registration complete / awaiting operational pilot approval.','notice '+(user.nbcOperationalEnabled?'success':'warning')));
    const team=el('form',undefined,'ops-form'),allocation=nbcProvinceFields(team,user.nbcAllocation?.provinces||[]);
    view.append(el('p',user.nbcAllocation?'Allocated: '+user.nbcAllocation.provinces.join(', ')+' · '+(user.nbcAllocation.active?'Active allocation':'Inactive allocation'):'Province not yet allocated. Allocate before inviting or reactivating this consultant.','footnote'));
    const active=check(team,'Activate provincial allocation','active');active.required=false;active.checked=user.nbcAllocation?.active??true;
    check(team,'Confirm the updated coverage. Transfer businesses outside the new coverage separately; history is retained.','confirmed');
    submit(team,'Save province allocation',async fd=>{
     const provinces=allocation.values();if(!provinces.length)throw Error('Select a primary province.');
     await request('ops_acquisition_nbc_configure',{consultantUid:user.uid,provinces,active:active.checked,confirmed:fd.get('confirmed')==='on'});
     message('Province allocation saved. Existing business history retained.','success');await refresh();
    });view.append(team);
    const current=user.nbcManualSender;
    view.append(el('p',current?'Company WhatsApp: '+current.sender+' · '+(current.shared?'Shared account · ':'')+(current.active?(current.pilotEnabled?'Authorised for pilot':'Authorised; pilot disabled'):'Reserved / inactive'):'Company WhatsApp: not allocated','footnote'));
    const senderForm=el('form',undefined,'ops-form'),sender=nbcSenderFields(senderForm,current);
    const activeSender=check(senderForm,'Activate authorised company sender','active');activeSender.required=false;activeSender.checked=current?.active===true;
    if(!user.verified||user.disabled||!user.nbcAllocation?.active||user.nbcRegistrationOnly&&!user.nbcOperationalEnabled){activeSender.checked=false;activeSender.disabled=true;senderForm.append(el('p','Sender activation requires an active, email-verified consultant with an active provincial allocation and operational pilot approval. You can reserve the number while waiting.','notice warning'));}
    submit(senderForm,'Save company WhatsApp allocation',async()=>{
     const assignment=sender.value();if(!assignment)throw Error('Enter the company WhatsApp number.');
     await request('ops_acquisition_nbc_sender',{consultantUid:user.uid,...assignment,active:activeSender.checked});
     message(activeSender.checked?'Company WhatsApp authorisation saved. The pilot gate still applies.':'Company WhatsApp reserved / inactive.','success');await refresh();
    });view.append(senderForm);
  }
  if(seller){
    const identityReviewed=seller.verifiedOwner===true;
    const onboardingReady=seller.registrationReady===true;
    const membership=seller.membershipPaid?'Verified live Paystack membership':
      seller.complimentaryAccess?'Time-limited administrator access':'No verified product membership';
    view.append(el('p','Business verification: '+(seller.approvalStatus==='approved'?'Approved':'Pending verification')+
      ' · Registration: '+(onboardingReady?'Complete':'Incomplete')+
      ' · Selling: '+(seller.sellingUnlocked===true?'Enabled':'Membership or verification required')));
    view.append(el('p','Product membership: '+membership,'footnote'));
    if(seller.sellingUnlocked!==true)view.append(el('p',!identityReviewed?
      'This business still needs genuine identity and registration verification. Open the complete business account to see one checklist.':
      !onboardingReady?'The seller must finish onboarding, including verified mobile registration, before selling.':
      'Seller verification is complete. Products require a verified Paystack membership or a recorded administrator exception.',
      'notice warning'));
    view.append(button('Open complete business account',async()=>{
      await navigate('sellers');
      await choose(sellers.find(x=>x.sellerUid===user.uid)||{sellerUid:user.uid,shopName:seller.shopName||'Business'});
    }));
  }
  if(!user.admin){
    if(user.email)view.append(button('Send password setup email',async()=>{
      if(!confirm('Send a password reset/setup email to '+user.email+'?'))return;
      await request('ops_user_invite',{userUid:user.uid});
      message('Firebase sent the email. The user should check their inbox and complete verification.','success');
    }));
    view.append(button(user.disabled?'Reactivate user':'Suspend user',async()=>{
      if(!confirm((user.disabled?'Reactivate':'Suspend')+' '+(user.email||user.uid)+'?'+
        (user.disabled?'':' The user will lose access until reactivated.')))return;
      await request('ops_user_set_disabled',{userUid:user.uid,disabled:!user.disabled,confirmed:true});
      message(user.disabled?'Account reactivated.':'Account suspended and sessions revoked.','success');
      await refresh();
      if(users.some(u=>u.uid===user.uid))await chooseUser(users.find(u=>u.uid===user.uid));
    },user.disabled?'primary':'quiet'));
  }else view.append(el('p','Administrator accounts are protected. Only the project owner can grant or revoke administrator privileges.','notice warning'));
  root.append(view);
 }
 async function viewSellerEvidence(kind){
  if(!detail||!selected)return;
  const record=detail.documents?.[kind];
  if(!record?.available)throw Error('The current document is unavailable or expired. Ask the seller to submit a new copy.');
  const data={sellerUid:selected.sellerUid,
    ...(kind==='identity'?{evidenceId:record.evidenceId}:{submissionId:record.submissionId})};
  const response=await request(kind==='identity'?'seller_identity_read':'verification_read',data);
  clearMandatePhoto();
  mandatePhotoUrl=URL.createObjectURL(photoBlob(response.imageBase64));
  const photo=document.getElementById('largePhoto');
  photo.alt=kind==='identity'?'Private seller identity document':'Private owner selfie';
  photo.src=mandatePhotoUrl;
  document.getElementById('photoDialog').showModal();
 }
 function sellerDocuments(){
  const box=card('Verification documents','Current encrypted identity document and selfie. Only verified Teyza administrators can open these files; expired evidence must be resubmitted.');
  for(const [key,label] of [['identity','ID / passport / company registration'],['selfie','Owner verification selfie']]){
    const doc=detail.documents?.[key];
    const row=el('div',undefined,'ops-document-row');
    row.append(el('span',label+' · '+(!doc?'Not submitted':!doc.available?'Expired or unavailable':'Current')));
    if(doc?.available)row.append(button('View private document',()=>viewSellerEvidence(key)));
    else row.append(el('small','New evidence required.'));
    box.append(row);
  }
  box.append(button('Go to approval queue',()=>navigate('approvals')));
  root.append(box);
 }
 function printStatement(d){const w=window.open('','_blank');if(!w)throw Error('Allow popups to print the statement.');const doc=w.document;doc.title='Teyza seller statement';const style=doc.createElement('style');style.textContent='body{font:13px system-ui;padding:30px;color:#183c43}table{border-collapse:collapse;width:100%}th,td{padding:10px;border-bottom:1px solid #ddd;text-align:left}h1{font-size:28px}@media print{button{display:none}}';doc.head.append(style);const body=doc.body;body.append(el('h1','Teyza · Seller statement'),el('p',d.seller.shopName+' · '+d.seller.sellerUid),el('p',d.seller.ownerEmail),el('p','Generated '+new Date().toLocaleString('en-ZA')+' · Currency ZAR'),table(['Date','Description','Month','Reference','Charge','Payment','Balance'],statementRows(d.entries)),el('p','Closing balance: '+money(d.entries.at(-1)?.balanceCents||0)),el('p','Subscription ledger. Not a bank statement or a VAT tax invoice.'));const b=el('button','Print / save PDF');b.onclick=()=>w.print();body.append(b);w.focus();}
 function support(){
   const conversations=tickets.filter(t=>t.source==='seller_admin_chat')
     .sort((a,b)=>(b.lastMessageAt||b.updatedAt||0)-(a.lastMessageAt||a.updatedAt||0));
   const cases=tickets.filter(t=>t.source!=='seller_admin_chat');
   const workspace=el('section',undefined,'ops-chat-workspace');
   const bar=el('div',undefined,'ops-chat-bar');
   const headline=el('div');headline.append(el('h3','Messages & conversations'),
     el('p','Private Teyza seller and WhatsApp support. Select a business to see the two-way conversation.','footnote'));
   const portal=el('a','Open dedicated agent inbox ↗','button quiet ops-agent-portal');
   portal.href='/support-inbox.html';portal.rel='noopener noreferrer';
   bar.append(headline,portal);workspace.append(bar);
   const layout=el('div',undefined,'ops-chat-layout');
   const sidebar=el('section',undefined,'ops-chat-sidebar');
   const searchLabel=el('label','Find conversations');
   const search=el('input');search.type='search';search.placeholder='Search business or message';
   search.value=supportSearch;search.setAttribute('aria-label','Search support conversations');
   search.addEventListener('input',()=>{supportSearch=search.value;paintList();});
   searchLabel.append(search);
   const select=el('select');select.setAttribute('aria-label','Filter support channel');
   for(const [v,txt] of [['all','All conversations'],['whatsapp','WhatsApp only'],['app','In-app support']]){
     const option=el('option',txt);option.value=v;select.append(option);
   }
   select.value=supportFilter;select.onchange=()=>{supportFilter=select.value;paintList();};
   const filters=el('div',undefined,'ops-chat-filter');filters.append(searchLabel,select);
   const list=el('div',undefined,'ops-chat-list');list.setAttribute('aria-label','Seller support conversations');
   const count=el('p',undefined,'ops-chat-count');
   sidebar.append(filters,count,list);
   const threadPanel=el('section',undefined,'ops-chat-thread-panel');
   layout.append(sidebar,threadPanel);workspace.append(layout);root.append(workspace);
   async function openConversation(t){
     supportSelectedId=t.id;supportMessages=[];supportGrowthContact=null;show();
     try{
       const response=await request('ops_support_thread',{ticketId:t.id});
       if(supportSelectedId!==t.id)return;
       supportMessages=response.messages||[];
       supportGrowthContact=response.ticket?.growthContact||null;
       show();
     }catch(e){if(!e.stale)throw e;}
   }
   function paintList(){
     list.replaceChildren();
     const term=supportSearch.trim().toLocaleLowerCase();
     const visible=conversations.filter(t=>
       (supportFilter==='all'||(supportFilter==='whatsapp'?t.whatsAppActive===true:t.whatsAppActive!==true))&&
       [t.shopName,t.subject,t.lastMessage].some(x=>String(x||'').toLocaleLowerCase().includes(term)));
     count.textContent=visible.length+' conversation'+(visible.length===1?'':'s')+
       (cases.length?' · '+cases.length+' internal cases':'');
     for(const t of visible){
       const option=el('button',undefined,'ops-chat-item'+(supportSelectedId===t.id?' selected':''));
       option.type='button';option.setAttribute('aria-current',String(supportSelectedId===t.id));
       const avatar=el('span',String(t.shopName||'T').charAt(0).toLocaleUpperCase(),'ops-chat-avatar');
       const info=el('span',undefined,'ops-chat-item-info');
       const title=el('span',undefined,'ops-chat-item-title');
       title.append(el('strong',t.shopName||'Seller'));
       title.append(el('small',t.whatsAppActive===true?'WhatsApp':'Seller app'));
       const preview=el('span',t.lastMessage||'No messages yet','ops-chat-preview');
       const meta=el('span',undefined,'ops-chat-item-meta');
       const updated=t.lastMessageAt||t.updatedAt||t.createdAt;
       if(updated)meta.append(el('span',new Date(updated).toLocaleString('en-ZA')));
       if((t.adminUnread||0)>0)meta.append(el('span',String(t.adminUnread)+' new','ops-chat-unread'));
       info.append(title,preview,meta);option.append(avatar,info);
       option.onclick=()=>safely(()=>openConversation(t));list.append(option);
     }
     if(!visible.length)list.append(el('p',conversations.length?'No matching conversations.':'No seller messages yet.','ops-chat-empty'));
   }
   paintList();
   const current=conversations.find(t=>t.id===supportSelectedId);
   if(!current){
     threadPanel.append(el('div',undefined,'ops-chat-placeholder'));
     const placeholder=threadPanel.firstElementChild;
     placeholder.append(el('div','💬','ops-chat-empty-icon'),
       el('h3','Select a conversation'),
       el('p','Choose a business on the left to view and reply to their messages.'));
   }else{
     const header=el('header',undefined,'ops-chat-thread-header');
     const info=el('div');info.append(el('h3',current.shopName||'Teyza business'));
     const meta=el('p',current.whatsAppActive===true?
       'Meta WhatsApp · Approved seller support':'Teyza in-app support','ops-chat-channel');
     info.append(meta);header.append(info,tag(current.status));
     if(supportGrowthContact&&/^\+[1-9]\d{7,14}$/.test(supportGrowthContact.phone||'')){
       const callback=el('div',undefined,'ops-chat-channel');
       callback.append(el('p','Seller requested a WhatsApp callback: '+supportGrowthContact.label));
       const link=el('a','Open WhatsApp callback','button quiet');
       link.href='https://wa.me/'+supportGrowthContact.phone.slice(1);
       link.target='_blank';link.rel='noopener noreferrer';
       callback.append(link);header.append(callback);
     }
     const messages=el('div',undefined,'ops-chat-messages');
     messages.setAttribute('role','log');messages.setAttribute('aria-label','Conversation messages');
     messages.setAttribute('tabindex','0');messages.dataset.ticketId=current.id;
     if(!supportMessages.length)messages.append(el('p','Open conversation to load the message history.','ops-chat-empty'));
     for(const m of supportMessages){
       const bubble=el('article',undefined,'ops-chat-bubble '+(m.sender==='admin'?'outgoing':'incoming'));
       const name=m.sender==='admin'?'Teyza Support':m.source==='meta_whatsapp_support'?'Seller · WhatsApp':'Business owner';
       bubble.append(el('strong',name),el('p',m.text||''));
       const foot=el('small',new Date(m.createdAt||0).toLocaleString('en-ZA'));
       if(m.sender==='admin'&&current.whatsAppActive===true){
         const statuses={accepted:'Meta accepted · delivery not confirmed',
           sending:'Sending to Meta…',needs_review:'Delivery needs review',
           window_expired:'Not sent · reply window expired',
           configuration_required:'Not sent · WhatsApp unavailable'};
         foot.textContent+=' · '+(statuses[m.whatsAppReplyStatus]||'Reply saved · WhatsApp processing');
       }
       bubble.append(foot);messages.append(bubble);
     }
     header.append(button('Reload messages',async()=>{
       const reply=await request('ops_support_thread',{ticketId:current.id});
       supportMessages=reply.messages||[];supportGrowthContact=reply.ticket?.growthContact||null;show();
     }));
     threadPanel.append(header,messages);
     const windowOpen=current.whatsAppActive!==true||
       (Number(current.whatsAppLastInboundAt)>0&&Date.now()-Number(current.whatsAppLastInboundAt)<23*60*60*1000);
     const form=el('form',undefined,'ops-chat-composer');
     const input=field(form,'Reply to '+(current.shopName||'business owner'),'message','textarea');
     input.placeholder='Type your response…';input.maxLength=1000;input.rows=3;
     const hint=el('p',current.whatsAppActive===true?
       windowOpen?'Your reply is saved securely and forwarded to Meta. Delivery is not guaranteed until Meta confirms it.':
       'The WhatsApp customer-service window is closed. Ask the seller to message again first.':
       'This reply appears in the seller’s Teyza app support conversation.','ops-chat-hint');
     form.append(hint);
     submit(form,current.whatsAppActive===true?'Send WhatsApp reply':'Send reply',async fd=>{
       const text=String(fd.get('message')||'').trim();
       if(text.length<2)throw Error('Write a reply before sending.');
       if(current.whatsAppActive===true&&!windowOpen)throw Error('WhatsApp reply window expired.');
       await request('ops_support_reply',{ticketId:current.id,message:text,
         messageId:'a'+Date.now().toString()+Math.random().toString(36).slice(2,10)});
       message('Reply saved. WhatsApp delivery is processed separately.','success');
       const response=await request('ops_support_thread',{ticketId:current.id});
       supportMessages=response.messages||[];supportGrowthContact=response.ticket?.growthContact||null;input.value='';show();
     });
     if(!windowOpen){
       input.disabled=true;form.querySelector('button[type=submit]').disabled=true;
     }
     threadPanel.append(form);
     // The scroll position is restored by show() after this panel renders.
   }
   if(moreTickets)root.append(button('Load more conversations',async()=>{
     const response=await request('ops_support_list',{after:moreTickets});
     tickets.push(...response.tickets);moreTickets=response.next;show();
   }));
   const casesPanel=el('details',undefined,'ops-support-cases');
   const label=el('summary','Internal support cases & historical requests ('+cases.length+')');
   casesPanel.append(label,el('p',
     'Advertising reviews belong in Ads & product reviews. Older WhatsApp requests here are historical records, not two-way conversations.','footnote'));
   const create=card('Log an email or telephone request','Internal notes are not sent to customers.');
   const f=el('form',undefined,'ops-form');sellerPicker(f);
   field(f,'Subject','subject');field(f,'Request details','message','textarea');
   submit(f,'Create internal case',async fd=>{
     await request('ops_support_create',Object.fromEntries(fd));await refresh();
     message('Internal case recorded.','success');
   });
   create.append(f);casesPanel.append(create);
   for(const t of cases){
     const item=card(t.subject||'Internal support request',
       (t.shopName||'')+' · '+new Date(t.createdAt||0).toLocaleString('en-ZA'));
     item.append(el('p',t.message||''),tag(t.status));
     const notes=el('div');item.append(button('View internal notes',async()=>{
       const response=await request('ops_support_detail',{ticketId:t.id});
       notes.replaceChildren(...(response.notes||[]).map(n=>
         el('p',new Date(n.createdAt||0).toLocaleString('en-ZA')+' · '+n.note)));
       if(!response.notes?.length)notes.append(el('p','No notes yet.'));
     }),notes);
     const form=el('form',undefined,'ops-form');
     choice(form,'Status','status',['open','in_progress','waiting_for_seller','resolved']
       .map(v=>[v,v.replaceAll('_',' ')]),t.status);
     choice(form,'Priority','priority',['normal','high','urgent'].map(v=>[v,v]),t.priority);
     field(form,'Internal note','note','textarea');
     submit(form,'Save case update',async fd=>{
       await request('ops_support_update',{ticketId:t.id,revision:t.revision,...Object.fromEntries(fd)});
       await refresh();message('Internal support case updated.','success');
     });
     item.append(form);casesPanel.append(item);
   }
   root.append(casesPanel);
 }
 function financeView(){root.append(el('p','Finance decisions require a manual review. Approval in principle does not create a loan agreement or release funds.','notice warning'));for(const a of finance){const c=card('Stock finance · '+money(a.amountCents),a.ownerUid+' · '+new Date(a.createdAt).toLocaleDateString('en-ZA'));c.append(tag(a.status),el('p',a.purpose),el('p','Contact: '+a.phone));if(a.reviewNote)c.append(el('p','Review note: '+a.reviewNote));if(!['approved_in_principle','declined'].includes(a.status)){const f=el('form',undefined,'ops-form');choice(f,'Review outcome','status',[['under_review','Under review'],['more_information','Request more information'],['approved_in_principle','Approve in principle'],['declined','Decline']],a.status==='enquiry_received'?'under_review':a.status);field(f,'Approved amount (R) — only for approval','approved','text',String((a.amountCents||0)/100),false);field(f,'Review note / conditions','note','textarea');check(f,'I completed the manual review and checked the seller’s approval and supporting information.','reviewConfirmed');submit(f,'Save finance review',async fd=>{if(!confirm('Save this stock finance review outcome? No funds will be disbursed.'))return;await request('ops_finance_decide',{path:a.path,expectedStatus:a.status,status:fd.get('status'),approvedAmountCents:fd.get('status')==='approved_in_principle'?cents(fd.get('approved')):0,note:fd.get('note'),reviewConfirmed:true});await refresh();message('Finance review saved. Funds have not been disbursed.','success');});c.append(f);}else c.append(el('p','Reviewed outcome · '+money(a.approvedAmountCents||0)+' · Not disbursed','footnote'));root.append(c);}if(!finance.length)root.append(el('p','No stock finance requests loaded.','footnote'));if(moreFinance)root.append(button('Load more finance requests',async()=>{const r=await request('ops_finance_queue',{after:moreFinance});finance.push(...r.requests);moreFinance=r.next;show();}));}
 async function refreshMandates(){
   try{
     const answer=await request('ops_mandate_queue');
     if(!Array.isArray(answer.mandates))throw Error('The mandate inbox response was incomplete.');
     mandates=answer.mandates;mandatesLoaded=true;mandatesLimited=answer.limited===true;mandateError=null;
   }catch(e){
     if(e.stale||e.status===401||e.status===403)throw e;
     mandates=[];mandatesLoaded=false;mandatesLimited=false;
     mandateError=e.message||'The secure mandate service could not be reached.';
   }
 }
 async function refresh(){
   if(view==='map'){show();return;}
   if(view==='whatsapp'){whatsappState=await request('ops_whatsapp_status');show();return;}
   if(view==='broadcasts'){broadcastState=await request('ops_broadcast_list');show();return;}
   if(view==='field'){await fieldAdmin.refresh();show();return;}
   if(view==='acquisition'){
     if(onboardingAccount){
       try{const r=await request('admin_session_status');if(!r.registration||typeof r.registration.onboardingOnly!=='boolean'||!Array.isArray(r.registration.provinces))throw Error('Consultant registration could not be verified.');registration=r.registration;onboardingOnly=registration.onboardingOnly;}
       catch(e){onboardingOnly=true;registration=null;acquisitionAdmin.clear();if(ready&&!e.stale)show();throw e;}
       if(onboardingOnly){acquisitionAdmin.clear();show();return;}
     }
     await acquisitionAdmin.refresh();show();return;
   }
   if(view==='users'){
     const page=await request('ops_users');users=page.users;usersNext=page.next;
     if(userSelected)userDetail=await request('ops_user_detail',{userUid:userSelected});
   }else if(view==='support'){
     const r=await request('ops_support_list');tickets=r.tickets;moreTickets=r.next;
   }else if(view==='finance'){
     const r=await request('ops_finance_queue');finance=r.requests;moreFinance=r.next;
   }else if(view==='products'){
     const r=await request('ops_catalogue_queue');catalogueQueue=r.submissions;catalogueLimited=r.limited;
     try{const q=await request('ops_wholesale_ads_queue');wholesaleAdQueue=q.campaigns||[];wholesaleAdError=null;}
     catch(e){if(e.stale||e.status===401||e.status===403)throw e;
       wholesaleAdQueue=[];wholesaleAdError=e.message||'Advertising review service unavailable';}
     try{const q=await request('ops_ads_queue');shopperAdQueue=q.ads||[];shopperAdError=null;}
     catch(e){if(e.stale||e.status===401||e.status===403)throw e;
       shopperAdQueue=[];shopperAdError=e.message||'Shopper ad review unavailable';}
   }else{
     // Keep the mandate inbox available even when the seller directory fails.
     if(view==='overview'||view==='billing')await refreshMandates();
     try{
       const r=await request('ops_sellers');
       if(!Array.isArray(r.sellers))throw Error('The seller directory returned an invalid response.');
       sellers=r.sellers;next=r.next;sellerSnapshotLoaded=true;
     }catch(e){
       if(e.stale||e.status===401||e.status===403)throw e;
       sellers=[];next=null;sellerSnapshotLoaded=false;
       if(view!=='overview'&&view!=='billing')throw e;
     }
     if(view==='billing'){
       try{
         const q=await request('ops_account_deletion_queue');
         closures=q.requests||[];closuresNext=q.nextAfter||null;
       }catch(e){
         if(e.stale||e.status===401||e.status===403)throw e;
         closures=[];closuresNext=null;
       }
     }
     if(selected)detail=await request('ops_seller_detail',{sellerUid:selected.sellerUid});
   }
   show();
 }
 async function navigate(v){
  if(!ready||!permitted(v))return;
  coverageMap.clear();acquisitionAdmin.clear();fieldAdmin.hideSensitive();clearMandatePhoto();clearMandateDialogs();
  document.dispatchEvent(new Event('teyza-admin-view-change'));
  if(v!==view){selected=null;detail=null;accountTab='summary';userSelected=null;userDetail=null;}
  generation++;view=v;
  if(v==='approvals'){show();return;}
  // Do not render clickable forms while the previous view is loading.
  // All operations are guarded by a busy lock and early clicks would otherwise
  // silently be ignored until the first server response finishes.
  approvals.hidden=true;root.hidden=false;
  root.replaceChildren(el('p','Loading administrator workspace…','footnote'));
  await refresh();
}
 // Quietly refresh active chat data, without erasing a message being typed.
 // Requests remain bound to the current authenticated administrator session.
 setInterval(()=>{
  if(!ready||view!=='support'||busy||document.hidden)return;
  if(document.activeElement?.closest?.('.ops-chat-composer'))return;
  safely(async()=>{
   const result=await request('ops_support_list');
   tickets=result.tickets||[];moreTickets=result.next||null;
   if(supportSelectedId){
    const chosen=tickets.find(t=>t.id===supportSelectedId);
    if(chosen){
     const thread=await request('ops_support_thread',{ticketId:supportSelectedId});
     supportMessages=thread.messages||[];supportGrowthContact=thread.ticket?.growthContact||null;
    }else{supportSelectedId=null;supportMessages=[];supportGrowthContact=null;}
   }
   show();
  });
 },20000);
 for(const b of navButtons)b.onclick=()=>safely(()=>navigate(b.dataset.adminView));
 document.getElementById('backToBusinessAccounts').onclick=()=>safely(()=>navigate('sellers'));
 return {clear,setAcquisitionOnly(value,pending=false){acquisitionOnly=value===true;onboardingAccount=acquisitionOnly&&pending===true;onboardingOnly=onboardingAccount;registration=null;if(acquisitionOnly)view='acquisition';enableNavigation(false);},currentView:()=>view,canPauseAcquisition:()=>ready&&view==='acquisition'&&!!root.querySelector('[data-acquisition]'),navigate,async load(){ready=true;const stamp=generation;try{await refresh();}catch(e){if(!e.stale){onError(e);if(ready)show();}}finally{if(ready&&generation===stamp)enableNavigation(true);}},hideSensitive(){coverageMap.clear();acquisitionAdmin.clear();fieldAdmin.hideSensitive();clearMandatePhoto();clearMandateDialogs();generation++;selected=null;detail=null;root.replaceChildren();},show};
}
