import {action,readiness,inviteToken} from './agent-native-api.mjs';
const $=id=>document.getElementById(id),form=$('form');let token=location.hash.slice(1),busy=false;
history.replaceState(null,'',location.pathname);
function notice(text,error=false){$('notice').textContent=text;$('notice').classList.toggle('error',error);}
try{const r=await readiness();if(!r.agentLoginEnabled||!inviteToken(token))throw Error();
 $('setup').hidden=false;notice('Enter your work email and a password of at least 12 characters.');
}catch{token='';notice('This setup link is not available. Request a new private invitation from Teyza Admin.',true);}
form.onsubmit=async e=>{e.preventDefault();if(busy||!inviteToken(token)||!form.reportValidity())return;
 const d=new FormData(form);if(d.get('password')!==d.get('confirmation')){notice('The passwords do not match.',true);return;}
 busy=true;$('save').disabled=true;
 try{const x=await action('agent_setup',{token,email:String(d.get('email')).trim(),password:d.get('password')});
 if(x.state!=='password_created')throw Error('Setup could not be confirmed.');
 token='';form.reset();$('setup').hidden=true;$('complete').hidden=false;notice('Your password has been created securely.');
 }catch(e){notice(e.message||'Setup could not be confirmed.',true);}
 finally{busy=false;$('save').disabled=false;form.elements.password.value='';form.elements.confirmation.value='';}
};
