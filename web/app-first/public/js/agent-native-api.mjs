// Native session transport. Nothing is written to browser storage and no
// social identity SDK is imported. A fresh sign-in is required after reload.
const endpoint='/api/registration/v1/agent-native/';
const tokenShape=/^vps1\.[A-Za-z0-9_-]{43}$/;
export const nativeToken=value=>typeof value==='string'&&tokenShape.test(value);
export const inviteToken=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
export function normalisePhone(value){
 if(typeof value!=='string'||value.length>32)throw Error('Enter a valid South African mobile number.');
 let n=value.trim().replace(/[ ()-]/g,'');
 if(/^0[0-9]{9}$/.test(n))n='+27'+n.slice(1);
 if(!/^\+27[1-9][0-9]{8}$/.test(n))throw Error('Enter a valid South African mobile number.');
 return n;
}
export function ownerInvite(value){
 const u=new URL(value);
 if(u.origin!=='https://teyza.co.za'||u.pathname!=='/agent-native-owner.html'||u.search||u.username||u.password||!inviteToken(u.hash.slice(1)))throw Error('Private invitation unavailable.');
 return u.href;
}
const fail=(status,message)=>Object.assign(Error(message),{status});
async function json(r){
 let x;try{x=await r.json();}catch{throw fail(503,'Service temporarily unavailable.');}
 if(!r.ok||x?.schema!==1)throw fail(r.status,typeof x?.message==='string'&&x.message.length<=200?x.message:'Service temporarily unavailable.');
 return x;
}
export async function readiness(fetchImpl=fetch){
 const x=await json(await fetchImpl(endpoint+'readiness',{credentials:'omit',cache:'no-store',redirect:'error'}));
 if(x.native!==true||typeof x.agentLoginEnabled!=='boolean'||typeof x.enabled!=='boolean'||typeof x.ownerLoginEnabled!=='boolean')throw fail(503,'Native authentication unavailable.');
 return x;
}
export async function action(name,body={},token=null,fetchImpl=fetch){
 if(!/^[a-z_]+$/.test(name)||token!==null&&!nativeToken(token))throw fail(401,'Sign in again.');
 const h={'Content-Type':'application/json'};
 if(token!==null)h.Authorization='Bearer '+token;
 return json(await fetchImpl(endpoint+name,{method:'POST',credentials:'omit',cache:'no-store',redirect:'error',headers:h,body:JSON.stringify(body)}));
}
