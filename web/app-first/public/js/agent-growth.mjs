const el=(tag,attrs={},...kids)=>{const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs)){if(k==='class')n.className=v;else if(k==='text')n.textContent=v;else if(k==='onclick')n.onclick=v;else n.setAttribute(k,v)}for(const x of kids)n.append(x);return n};
const button=(title,fn)=>el('button',{type:'button',class:'secondary',text:title,onclick:fn});
const choices={businessModel:['Offer type',['products','Products'],['services','Services'],['both','Both'],['unknown','Not sure']],teyzaStatus:['Teyza status',['new','Not registered'],['pending','Application pending'],['active','Existing account'],['unknown','Not sure']],audience:['Target customers','Consumers','Businesses','Both','Not sure'],profile:['Profile / contact details',['complete','Complete/current'],['incomplete','Incomplete/outdated'],['unknown','Not sure']],discovery:['Do intended customers find the business?',['low','Too few'],['good','Generally yes'],['unknown','Not sure']],enquiry:['Relevant enquiries',['low','Few'],['good','Reasonable or many'],['unknown','Not tracked']],conversion:['Enquiries turn into purchases/quotes',['low','Rarely'],['good','Generally yes'],['unknown','Not tracked']],retention:['Repeat customers',['low','Few or service concerns'],['good','Generally return'],['unknown','Not tracked']],costStatus:['Contribution and costs',['positive','Understood, positive'],['weak','Weak or struggling'],['unknown','Not confirmed']],capacity:['Additional orders/appointments',['ready','Capacity available'],['limited','Limited/backlog'],['unknown','Not sure']],supply:['Stock or service resources',['reliable','Reliable'],['unreliable','Unreliable'],['unknown','Not sure']],fulfilment:['Delivery or service arrangements',['clear','Clear/reliable'],['problems','Problems'],['unknown','Not sure']]};
const priorities=[['visibility','Reach more customers'],['enquiries','Get more enquiries'],['conversion','Convert more enquiries'],['profitability','Improve costs/contribution'],['capacity','Improve capacity'],['retention','Improve repeat business'],['expansion','Enter a new market'],['review','Clarify needs']];
choices.goalType=['Growth objective',...priorities];choices.challenge=['Main challenge',...priorities];
const today=()=>new Date(Date.now()+7200000).toISOString().slice(0,10);
const nextDate=days=>new Date(Date.now()+7200000+days*86400000).toISOString().slice(0,10);
function dateChoices(parent,field){const row=el('div',{class:'growth-actions'});for(const days of [7,30,60])row.append(button('In '+days+' days',()=>{field.value=nextDate(days)}));parent.append(row)}
export function ownerReport(record){
 const r=record.recommendation,s=r.solution,a=record.answers;
 return ['Teyza Business Growth Assessment — '+a.name,'Your goal: '+a.goal,'Recommended Teyza solution: '+s.title,'Why: '+s.reason,'Benefit: '+s.benefit,'Next actions:',...s.actions.map((x,i)=>(i+1)+'. '+x),'30-day plan:',...r.plan.map(x=>x.week+': '+x.detail),'Progress indicator: '+r.measure,'Confirm feature availability, eligibility and official terms. No guaranteed results. Registration is optional. https://teyza.co.za'].join('\n');
}
function makeField(f,name,title,{kind='text',required=true,max=500,options=[],value=''}={}){
 const l=el('label',{},title),i=kind==='textarea'?el('textarea',{name,maxlength:max}):kind==='select'?el('select',{name}):el('input',{name,type:kind,maxlength:max,autocomplete:'off'});
 if(kind==='select'){i.append(el('option',{value:'',text:'Choose'}));for(const opt of options){const [v,t]=Array.isArray(opt)?opt:[opt,opt];i.append(el('option',{value:v,text:t}))}}
 if(kind==='number'){i.min='0';i.max='100000000';i.step='0.01'}
 if(kind==='date')i.min=today();
 if(required)i.required=true;i.value=value;l.append(i);f.append(l);return i;
}
function tick(f,name,text){const i=el('input',{name,type:'checkbox'});f.append(el('label',{class:'check'},i,text));return i}
function group(f,name,title,values){const fs=el('fieldset',{},el('legend',{text:title}));for(const v of values){const i=el('input',{name,type:'checkbox',value:v});fs.append(el('label',{class:'check'},i,v==='unknown'?'Not sure':v))}f.append(fs)}
function subtitle(text){return el('h3',{text})}
export function mountGrowth({getToken,onRegister,isRegistrationAvailable}) {
 const panel=el('section',{class:'panel',id:'growthPanel'}),notice=el('p',{role:'status',class:'muted'}),body=el('div');
 panel.append(el('div',{class:'heading'},el('h2',{text:'Business Growth Academy'}),el('span',{class:'status',text:'Assessment & follow-ups'})),el('p',{text:'Listen first. Recommend the right Teyza solution, agree a growth plan and keep supporting businesses after registration.'}),notice,body);
 document.getElementById('workspace').before(panel);
 let epoch=0,current=null,busy=false,alive=true;
 const error=t=>{if(alive)notice.textContent=t};
 const clear=()=>{alive=false;epoch++;current=null;panel.replaceChildren();panel.remove()};
 async function api(action,data={}){
  const token=getToken(),ticket=epoch;if(!token||!alive)throw Error('Sign in again.');
  const response=await fetch('/api/registration/v1/agent-growth',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action,...data}),credentials:'omit',cache:'no-store',redirect:'error'});
  const x=await response.json();if(ticket!==epoch||token!==getToken()||!alive)throw Error('Session changed.');
  if(!response.ok||x.schema!==1)throw Error(x.message||'Growth service unavailable.');return x;
 }
 async function run(fn){if(busy||!alive)return;busy=true;const ticket=epoch;const controls=[...panel.querySelectorAll('button')].map(b=>[b,b.disabled]);controls.forEach(([b])=>b.disabled=true);try{await fn();if(ticket===epoch)error('')}catch(e){if(ticket===epoch)error(e.message)}finally{busy=false;controls.forEach(([b,v])=>{if(b.isConnected)b.disabled=v})}}
 function nav(){return el('div',{class:'growth-actions'},button('New assessment',()=>interview()),button('My businesses & follow-ups',()=>run(list)))}
 async function list(){current=null;const r=await api('list');body.replaceChildren(nav(),subtitle('Your growth consultations'));if(!r.rows.length)body.append(el('p',{text:'No assessments yet. Start a consultation.'}));
 const rows=[...r.rows].sort((a,b)=>String(a.due_date||'9999').localeCompare(String(b.due_date||'9999')));
 for(const row of rows){const due=row.due_date?row.due_date<=today()?'Due now · '+row.due_date:'Next follow-up · '+row.due_date:'No follow-up scheduled';
 body.append(el('article',{class:'growth-card'},el('strong',{text:row.name}),el('p',{text:row.title}),el('p',{text:due}),button('Open growth plan',()=>run(()=>open(row.id)))))}
 }
 function interview(){
 current=null;body.replaceChildren(nav(),subtitle('New growth assessment'));
 const f=el('form'),g=el('div',{class:'growth-fields'});
 f.append(el('p',{text:'Explain to the authorised owner or representative: Teyza SA (Pty) Ltd will use necessary answers to prepare a growth recommendation. It is voluntary; there is no obligation to register or buy. Only authorised staff access records. Contact support@teyza.co.za for access, correction, withdrawal or deletion. Assessment records expire after 180 days; existing registration records are separate. Teyza administrators and the assigned agent may access records for consultation support. Contact details are optional unless you request sharing or follow-up. You may decline without affecting your ability to register independently. See the privacy notice. Do not record ID numbers, OTPs, passwords, payment details or confidential documents.'}),el('p',{},el('a',{href:'/privacy.html',target:'_blank',rel:'noopener noreferrer',text:'Teyza privacy notice'})));
 const permission=tick(f,'assessment','The authorised representative has understood this notice and agrees to the assessment and secure storage.');
 permission.required=true;
 makeField(g,'name','Business name',{max:160});makeField(g,'category','Business category',{max:120});makeField(g,'town','Town / trading area',{max:120});
 makeField(g,'offer','Products or services offered',{kind:'textarea'});makeField(g,'goal','Three-month objective',{kind:'textarea'});makeField(g,'area','Delivery / service area',{required:false});makeField(g,'ownerNotes','Preferred first action',{required:false});
 for(const [name,[label,...opts]] of Object.entries(choices))makeField(g,name,label,{kind:'select',options:opts});
 group(g,'channels','Current customer channels',['Walk-in','Referrals','WhatsApp','Social media','Website','Marketplace','Business relationships','Not sure']);
 group(g,'barriers','Reported sales barriers (optional)',['Unclear prices or quotes','Missing product details','Slow responses','Unavailable stock','Unclear delivery','Other','unknown']);
 const details=el('details',{},el('summary',{text:'Optional cost calculation — enter owner-confirmed figures only'}));const financial=tick(details,'financial','Use the contribution calculation. Leave unknown costs blank; enter zero only if genuinely not applicable.');
 for(const [k,label] of Object.entries({price:'Selling price (R)',materials:'Direct purchase / labour cost (R)',packing:'Packaging (R)',processing:'Processing (R)',deliveryCost:'Delivery cost (R)',otherDirect:'Other direct costs (R)',expense:'Illustrative additional monthly expense (R)'}))makeField(details,k,label,{kind:'number',required:false});
 f.append(g,details,el('button',{type:'submit',text:'Generate Teyza recommendation'}));body.append(f);
 f.onsubmit=e=>{e.preventDefault();run(async()=>{const d=new FormData(f),answers=Object.fromEntries(d);answers.channels=d.getAll('channels');answers.barriers=d.getAll('barriers');answers.financial=financial.checked;delete answers.assessment;if(!permission.checked)throw Error('Permission required.');const x=await api('preview',{answers});showReview(answers,x.recommendation)})};
 }
 function report(r){const s=r.solution;const card=el('div',{class:'growth-recommendation'},el('small',{text:s.status}),el('h3',{text:s.title}),el('p',{text:s.benefit}),el('p',{text:s.reason}),el('p',{text:'Finding: '+r.primary.reasons.join(' ')}),subtitle('How Teyza can help'));
 const ol=el('ol');for(const a of s.actions)ol.append(el('li',{text:a}));card.append(ol,el('p',{text:s.add}),el('p',{text:'Confirm current features, fees and eligibility; no guaranteed results.'}));
 const details=el('div',{class:'growth-card'},subtitle('30-day growth plan'));for(const w of r.plan)details.append(el('p',{},el('strong',{text:w.week+' — '+w.title}),el('br'),w.detail));details.append(el('p',{text:'Measure: '+r.measure}));if(r.unknown.length)details.append(el('p',{text:'Provisional: '+r.unknown.join(' ')}));if(r.finance.status==='complete')details.append(el('p',{text:'Contribution R'+r.finance.contribution.toFixed(2)+' before unaccounted overheads and taxes.'}));
 return el('div',{},card,details);
 }
 function showReview(answers,r){
 body.replaceChildren(nav(),subtitle('Review the recommendation with the owner'),report(r));
 const f=el('form'),reviewed=tick(f,'reviewed','The representative has reviewed the recommendation and agreed the next steps.');reviewed.required=true;
 const email=tick(f,'email','The owner requests this assessment report by email.'),wa=tick(f,'whatsapp','The owner requests this assessment report by WhatsApp.'),follow=tick(f,'followup','The owner agrees to consultation-related follow-ups through the contact details they provide. They can stop at any time.');
 const signup=tick(f,'signup','The owner wants to proceed to Teyza registration using the official process.');if(answers.teyzaStatus!=='new'){signup.disabled=true;signup.parentElement.hidden=true;}
 makeField(f,'emailAddress','Business email (only if needed)',{kind:'email',required:false,max:200});makeField(f,'phone','Business WhatsApp (only if needed)',{kind:'tel',required:false,max:32});const due=makeField(f,'due_date','Agreed next follow-up date (optional)',{kind:'date',required:false});
 dateChoices(f,due);
 f.append(el('p',{text:'No promotional marketing permission is requested or inferred. These contact permissions are only for the consultation and agreed follow-ups. Registration requires separate consent and verification.'}),el('button',{type:'submit',text:'Save reviewed assessment'}));
 body.append(f);
 const id=crypto.randomUUID();
 f.onsubmit=e=>{e.preventDefault();run(async()=>{const d=new FormData(f);const x=await api('create',{id,answers,consent:{version:'growth-consent-v1',assessment:true,reviewed:reviewed.checked,email:email.checked,whatsapp:wa.checked,followup:follow.checked,signup:signup.checked},contact:{email:d.get('emailAddress'),whatsapp:d.get('phone')},due_date:due.value||null});await open(x.record.id)})};
 }
 async function open(id){
 const x=await api('get',{id});current=x.record;const rec=current;
 body.replaceChildren(nav(),subtitle(rec.answers.name),report(rec.recommendation),el('p',{text:'Record saved · '+rec.created_at.slice(0,10)+' · expires '+rec.expires_at.slice(0,10)}));
 if(x.registration)body.append(el('p',{text:'Registration invitation status: '+x.registration.state.replaceAll('_',' ')+' (not proof of business approval)'}));
 else if(rec.case_id)body.append(el('p',{text:'Registration case linked. Check My registrations for current status.'}));
 const sharing=el('section',{class:'growth-card'},subtitle('Share the agreed recommendations'),el('p',{text:'Open a draft, verify recipient and send manually. Prepared drafts are not marked as delivered.'}));
 const linkArea=el('div');
 for(const [channel,title] of [['whatsapp','Prepare WhatsApp'],['email','Prepare email']])if(rec.consent[channel]===true)sharing.append(button(title,()=>run(async()=>{const result=await api('share',{id,channel});const target=result.record.contact[channel],message=ownerReport(result.record);
 const url=channel==='whatsapp'?'https://wa.me/'+target.replace('+','')+'?text='+encodeURIComponent(message):'mailto:'+encodeURIComponent(target)+'?subject='+encodeURIComponent('Your Teyza growth recommendation')+'&body='+encodeURIComponent(message);
 linkArea.replaceChildren(el('a',{class:'button',href:url,target:channel==='whatsapp'?'_blank':'_self',rel:'noopener noreferrer',text:'Open '+channel+' draft for owner'}));})));
 sharing.append(linkArea);if(!rec.consent.email&&!rec.consent.whatsapp)sharing.append(el('p',{text:'No report-sharing permission recorded.'}));body.append(sharing);
 const growth=el('section',{class:'growth-card'},subtitle('Follow-up & progress'),el('p',{text:rec.due_date?'Next agreed follow-up: '+rec.due_date:'No follow-up date scheduled'}));
 for(const item of rec.followups||[])growth.append(el('article',{class:'growth-note'},el('strong',{text:item.at.slice(0,10)+' · '+item.outcome}),el('p',{text:item.progress||''}),el('p',{text:item.next_action||''})));
 if(rec.consent.followup===true){
  const follow=el('form');makeField(follow,'outcome','Outcome',{kind:'select',options:['No response','Action completed','In progress','New concern','Follow-up closed']});makeField(follow,'progress','Progress against the agreed indicator',{kind:'textarea',required:false});makeField(follow,'next_action','Next agreed action',{kind:'textarea',required:false});const next=makeField(follow,'due_date','Next agreed date',{kind:'date',required:false});dateChoices(follow,next);
  follow.append(el('button',{type:'submit',text:'Record follow-up'}));follow.onsubmit=e=>{e.preventDefault();run(async()=>{const d=Object.fromEntries(new FormData(follow));await api('follow',{id,...d,due_date:d.due_date||null});await open(id)})};
  // Follow-up contact details are only displayed in authenticated view.
  if(rec.contact.email)growth.append(el('p',{text:'Agreed email: '+rec.contact.email}));
  if(rec.contact.whatsapp)growth.append(el('p',{text:'Agreed WhatsApp: '+rec.contact.whatsapp}));
  growth.append(follow);
 }else growth.append(el('p',{text:'No permission to contact the business for follow-ups.'}));body.append(growth);
 const registration=el('section',{class:'growth-card'},subtitle('Teyza registration'));
 if(rec.answers.teyzaStatus==='active'||rec.answers.teyzaStatus==='pending')registration.append(el('p',{text:'Continue the existing account or application. Do not duplicate registration.'}));
 else if(rec.consent.signup===true&&!rec.case_id&&isRegistrationAvailable())registration.append(button('Start business registration',()=>{if(onRegister(rec))notice.textContent='Confirm the prefilled business details. Obtain fresh registration permission before sending an owner OTP.'}));
 else registration.append(el('p',{text:rec.case_id?'Existing registration invitation linked.':'No new registration selected or registration is currently unavailable.'}));
 body.append(registration,el('div',{class:'growth-actions'},button('Withdraw contact / registration permissions',()=>{if(confirm('Record withdrawal of sharing, follow-up and registration permissions and remove contact details?'))run(async()=>{await api('withdraw',{id});await open(id)})}),button('Delete assessment',()=>{if(confirm('Permanently delete this assessment and its contact/follow-up history? Existing registration records are separate.'))run(async()=>{await api('delete',{id});await list()})})));
 }
 run(list);
 return {clear,async link(id,caseId){await api('link',{id,case_id:caseId});if(current?.id===id)await open(id)}};
}
