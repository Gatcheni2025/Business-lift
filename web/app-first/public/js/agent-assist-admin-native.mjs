// Mount only inside authenticated Admin. Server separately requires explicit
// agent-management authority, on every read and write.
export function mountAgentProvisioning(root,{request,isCurrent=()=>false}){
 const node=(tag,text,parent=root)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;parent.append(x);return x;};
 if(!isCurrent())return ()=>{};
 const panel=node('section',null);panel.className='card';let closed=false,busy=false;
 const live=()=>!closed&&isCurrent()&&panel.isConnected;
 node('h2','Business-to-business agents',panel);
 node('p','Create an authorised agent profile. Create a profile, then send a private password setup invitation when the native mail service is enabled. No invitation is sent automatically.',panel);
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
  for(const a of r.agents){
   const card=node('div',null,rows);card.className='card';node('strong',a.name||'Agent',card);
   node('p',[a.area,a.province,'Phone ending '+String(a.last4||'')].filter(Boolean).join(' · '),card);
   node('p',String(a.state||'awaiting_password_setup').replaceAll('_',' '),card);
   if(a.state==='awaiting_password_setup'&&r.nativeInviteEnabled===true&&typeof a.email==='string'){
    node('p',a.email,card);
    const invite=node('button','Email private setup link',card);invite.type='button';
    invite.onclick=async ()=>{
     if(!live()||busy||!window.confirm('Send a private setup invitation to '+a.email+'?'))return;
     busy=true;invite.disabled=true;save.disabled=true;
     try{const x=await request('admin_invite_agent',{id:a.id});if(!live())return;
      if(x.schema!==1||x.state!=='invited')throw Error('Invitation delivery not confirmed.');
      notice.textContent='Setup invitation accepted for delivery. The agent must open it and choose their own password.';
     }catch(e){if(live())notice.textContent='Invitation delivery could not be confirmed. Check with the agent before reissuing.';}
     finally{busy=false;if(live()){invite.disabled=false;save.disabled=false;}}
    };
   }
  }
 }
 form.onsubmit=async e=>{
  e.preventDefault();if(!live()||busy||!form.reportValidity())return;busy=true;save.disabled=true;
  try{const data=Object.fromEntries(new FormData(form));const r=await request('admin_create_agent',data);
   if(!live())return;if(r.schema!==1||r.state!=='awaiting_password_setup')throw Error('Agent creation could not be confirmed.');
   form.reset();notice.textContent='Agent profile created. Use the setup invitation action when available.';await refresh();
  }catch(e){if(live())notice.textContent=e.message||'Agent creation failed.';}finally{busy=false;if(live())save.disabled=false;}
 };
 save.disabled=true;refresh().then(()=>{if(live()){notice.textContent='Agent profiles loaded.';save.disabled=false;}}).catch(()=>{if(live()){notice.textContent='Agent provisioning is not enabled. Contact Teyza support.';save.disabled=true;}});
 return ()=>{closed=true;panel.remove();};
}

