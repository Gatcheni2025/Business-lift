// Candidate stage, not mounted on the existing synthetic pilot.
import {businessTypes,provinces} from './registration-form-model.mjs';
import {createRealEvidenceApi,mountRealEvidence} from './registration-real-evidence.mjs';
export const noticeVersion='real-evidence-pilot-v1';
const prefix='/api/registration/v1/private-evidence';
// Check invitation and explicit real-mode readiness before importing social authentication.
export async function checkRealEntryAvailability(key,{fetchImpl=globalThis.fetch,clock=Date.now}={}){
 if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))return false;
 try{
  const response=await fetchImpl(prefix+'/entry-availability',{method:'GET',credentials:'omit',cache:'no-store',redirect:'error',headers:{'X-Teyza-Pilot-Key':key,Accept:'application/json'}});
  if(!response.ok)return false;
  const r=await response.json();
  return r?.schema===1&&r.enabled===true&&r.syntheticOnly===false&&r.publicRegistrationEnabled===false&&r.noticeVersion===noticeVersion&&r.retentionDays===7&&r.phoneProvider==='twilio'&&Number.isSafeInteger(r.expiresAt)&&r.expiresAt>clock();
 }catch{return false;}
}
export function createRealEntryApi({session,invitation,fetchImpl=globalThis.fetch,clock=Date.now}={}){
 let until=0,uid=null;
 async function call(action,body){
  const u=session?.(),k=invitation?.();
  if(!u?.uid||!(/^[a-f0-9]{64}$/).test(k||''))throw Error('Private sign-in required.');
  const token=await u.getIdToken();
  if(session()?.uid!==u.uid||invitation?.()!==k)throw Error('Session changed.');
  const response=await fetchImpl(prefix+'/'+action,{method:action==='entry-readiness'?'GET':'POST',credentials:'omit',cache:'no-store',redirect:'error',
   headers:{'Authorization':'Bearer '+token,'X-Teyza-Pilot-Key':k,'Content-Type':'application/json','Accept':'application/json'},
   ...(action==='entry-readiness'?{}:{body:JSON.stringify(body)})});
  if(!response.ok||session()?.uid!==u.uid||invitation?.()!==k)throw Error('Private registration unavailable.');
  return response.json();
 }
 async function readiness(){
  until=0;uid=null;
  const r=await call('entry-readiness');
  if(r?.schema!==1||r.enabled!==true||r.syntheticOnly!==false||r.publicRegistrationEnabled!==false||
   r.noticeVersion!==noticeVersion||r.retentionDays!==7||!Number.isSafeInteger(r.expiresAt)||r.expiresAt<=clock())throw Error('Real registration is not yet open.');
  uid=session()?.uid;until=r.expiresAt;
 }
 async function run(action,body){
  if(!uid||session()?.uid!==uid||clock()>=until)throw Error('Private registration is not yet open.');
  const r=await call(action,body);
  if(r?.businessApproved!==false)throw Error('Unexpected registration response.');
  if(action==='entry-withdraw'){if(r.withdrawn!==true)throw Error('Withdrawal unavailable.');until=0;return r;}
  if(r.schema!==1||r.publicRegistrationEnabled!==false||!['not_attested','awaiting_review','capture_permitted','context_changed'].includes(r.state))throw Error('Unexpected registration response.');
  return r;
 }
 return {readiness,status:()=>run('entry-status',{}),save:(details,genuine,consent)=>run('entry-save',{details,noticeVersion,genuine,consent}),withdraw:()=>run('entry-withdraw',{confirm:true})};
}
export async function mountRealEntry(root,{session,invitation,fetchImpl=globalThis.fetch,onStage=()=>{},entryApi=null,evidenceApi=null,publicMode=false,onHandoff=()=>{}}={}){
 const api=entryApi||createRealEntryApi({session,invitation,fetchImpl});
 root.replaceChildren();await api.readiness();let busy=false;
 const doc=root.ownerDocument;
 const add=(tag,txt,parent=root)=>{const n=doc.createElement(tag);if(txt!==undefined)n.textContent=txt;parent.append(n);return n;};
 const button=(text,cb)=>{const b=add('button',text);b.type='button';b.className='primary block';b.onclick=async()=>{if(busy)return;busy=true;b.disabled=true;try{await cb();}catch{if(b.isConnected)message.textContent='Request not confirmed. Check your details and try again.';}finally{busy=false;if(b.isConnected)b.disabled=false;}};return b;};
 let message;
 async function render(){
  const r=await api.status();root.replaceChildren();message=add('p','');message.setAttribute('role','status');
  onStage(3);
  if(!publicMode||r.state!=='capture_permitted')add('h3',publicMode?'Business information':'Real business registration — private verification');
  if(r.state==='capture_permitted'){
   const evidence=evidenceApi||createRealEvidenceApi({session,invitation,fetchImpl});const panel=add('section');
   await mountRealEvidence(panel,{api:evidence,onStage,onHandoff});return;
  }
  if(r.state==='awaiting_review'){
   add('p',publicMode?'Your business details are saved. Refresh secure document upload availability.':'Your real business details for '+r.businessName+' are awaiting independent permission to upload documents.');
   button('Refresh status',render);
  }else if(r.state==='context_changed'){
   add('p','Your declaration expired or your contact details changed. Withdraw this private declaration before restarting.');
  }else{
   add('p','Enter your real business information. Previous synthetic test information is not copied.');
   const field=(label,max)=>{const l=add('label',label),n=add('input',undefined,l);l.className='field';n.maxLength=max;n.type='text';return n;};
   const select=(label,options)=>{const l=add('label',label),n=add('select',undefined,l);l.className='field';for(const [v,t] of options){const o=add('option',t,n);o.value=v;}return n;};
   const check=label=>{const l=add('label',''),n=add('input',undefined,l);l.className='check';n.type='checkbox';const span=add('span',label,l);return n;};
   const name=field('Business name',120),category=select('Business category',[['','Select category'],['spaza','Shop / product seller'],['retail','Services / other local business'],['wholesale','Wholesaler']]);
   const type=select('Business type',[['','Select business type']]),province=select('Province',[['','Select province'],...provinces.map(p=>[p,p])]);
   const legal=select('Legal type',[['individual','Individual / informal business'],['company','Registered company']]);
   const company=field('Registered company name',160),number=field('Company registration number',50);
   function update(){company.parentElement.hidden=number.parentElement.hidden=legal.value!=='company';}
   legal.onchange=update;update();category.onchange=()=>{type.replaceChildren();for(const v of [' ',...(businessTypes[category.value]||[])]){const o=add('option',v.trim()?v.replaceAll('_',' '):'Select business type',type);o.value=v.trim();}};
   const genuine=check('I confirm that these are genuine business details and I am authorized to represent this business.');
   add('p',publicMode?'Your declaration and verification evidence are stored privately for up to seven days for independent review. You can withdraw it. Evidence acceptance alone does not approve or publish your business, collect payment or activate membership.':'This restricted pilot stores the declaration and requested verification evidence for up to seven days for independent review. You can withdraw it. It does not approve or publish your business, collect payment or activate membership.');
   const consent=check('I consent to private verification and the stated retention period. No marketing consent is granted.');
   button(publicMode?'Continue to document upload':'Request permission to upload verification documents',async()=>{
    const details={name:name.value.trim(),category:category.value,businessType:type.value,province:province.value,legalType:legal.value,companyName:legal.value==='company'?company.value.trim():'',registrationNumber:legal.value==='company'?number.value.trim():''};
    if(!genuine.checked||!consent.checked||details.name.length<2||!(businessTypes[details.category]||[]).includes(details.businessType)||!provinces.includes(details.province)||(details.legalType==='company'&&(!details.companyName||!details.registrationNumber))){message.textContent='Complete the real business details and both declarations.';return;}
    await api.save(details,true,true);await render();
   });
  }
  if(r.state!=='not_attested'){
   const l=add('label',''),c=add('input',undefined,l);l.className='check';c.type='checkbox';add('span','I confirm withdrawal of this private declaration and evidence.',l);
   button('Withdraw private declaration',async()=>{if(!c.checked){message.textContent='Confirm withdrawal first.';return;}await api.withdraw();root.replaceChildren();add('p','Private declaration withdrawn. No business was approved.');});
  }
 }
 await render();
}
