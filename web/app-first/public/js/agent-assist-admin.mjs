// Mount only inside authenticated Admin. Server separately requires explicit
// agent-management authority, on every read and write.
export function mountAgentProvisioning(root,{request,isCurrent=()=>false}){
 const node=(tag,text,parent=root)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;parent.append(x);return x;};
 if(!isCurrent())return ()=>{};
 const panel=node('section',null);panel.className='card';let closed=false,busy=false;
 const live=()=>!closed&&isCurrent()&&panel.isConnected;
 node('h2','Business-to-business agents',panel);
 node('p','Create an authorised agent profile. The agent receives password setup instructions for their registered email.',panel);
 const form=node('form',null,panel);
 function field(label,name,type='text'){
  const l=node('label',label,form),i=node('input',null,l);i.name=name;i.type=type;i.required=true;i.maxLength=name==='phone'?32:160;return i;
 }
 field('Agent full name','name');field('Work email','email','email');field('Agent mobile number','phone','tel');
 const l=node('label','Province',form),province=node('select',null,l);province.name='province';province.required=true;
 for(const p of ['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','Northern Cape','North West','Western Cape']){const o=node('option',p,province);o.value=p;}
 field('Assigned town / area','area');
 const save=node('button','Create agent profile',form);save.type='submit';
 const notice=node('p','Checking agent records…',panel);notice.setAttribute('role','status');
 const rows=node('div',null,panel);
 async function refresh(){
  const r=await request('admin_list_agents',{});if(!live())return;
  if(r.schema!==1||!Array.isArray(r.agents))throw Error('Agent records unavailable.');
  rows.replaceChildren();if(!r.agents.length)node('p','No Admin-created agent profiles.',rows);
  for(const a of r.agents){const card=node('div',null,rows);card.className='card';node('strong',a.name||'Agent',card);node('p',[a.area,a.province,'Phone ending '+String(a.last4||'')].filter(Boolean).join(' · '),card);node('p',String(a.state||'awaiting_password_setup').replaceAll('_',' '),card);}
 }
 form.onsubmit=async e=>{
  e.preventDefault();if(!live()||busy||!form.reportValidity())return;busy=true;save.disabled=true;
  try{const data=Object.fromEntries(new FormData(form));const r=await request('admin_create_agent',data);
   if(!live())return;if(r.schema!==1||r.state!=='awaiting_password_setup')throw Error('Agent creation could not be confirmed.');
   form.reset();notice.textContent='Agent profile created. The agent must set their own password and verify their email before registering businesses.';await refresh();
  }catch(e){if(live())notice.textContent=e.message||'Agent creation failed.';}finally{busy=false;if(live())save.disabled=false;}
 };
 save.disabled=true;refresh().then(()=>{if(live()){notice.textContent='Agent profiles loaded.';save.disabled=false;}}).catch(()=>{if(live()){notice.textContent='Agent provisioning is not enabled. Contact Teyza support.';save.disabled=true;}});
 return ()=>{closed=true;panel.remove();};
}
