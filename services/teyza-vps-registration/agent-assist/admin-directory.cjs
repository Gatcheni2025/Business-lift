'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs');
const secretFile='/etc/teyza-agent-assist/phone-hmac';
const fail=status=>Object.assign(Error('Agent management unavailable.'),{status});
const exact=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const provinces=new Set(['Eastern Cape','Free State','Gauteng','KwaZulu-Natal','Limpopo','Mpumalanga','North West','Northern Cape','Western Cape']);
function secret(){const s=fs.readFileSync(secretFile,'utf8').trim();if(!/^[a-f0-9]{64}$/.test(s))throw fail(503);return s;}
function createAdminDirectory({db,readSecret=secret}){
 if(!db||typeof db.query!=='function')throw Error('Staff database required');
 return async(id,token,action,input)=>{
  if(id?.role!=='admin'||id?.scope!=='full'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw fail(403);
  const t=crypto.createHash('sha256').update(token).digest();let r;
  if(action==='agent-list'){
   if(!exact(input,[]))throw fail(400);
   r=(await db.query('SELECT teyza_agent_assist.admin_agent_list($1) AS response',[t])).rows[0]?.response;
  }else if(action==='agent-create'){
   if(!exact(input,['name','email','phone','province','area'])||!Object.values(input).every(v=>typeof v==='string')||!provinces.has(input.province))throw fail(400);
   const {name,email,area}=Object.fromEntries(['name','email','area'].map(k=>[k,input[k].trim()]));
   let n=input.phone.trim().replace(/[ ()-]/g,'');
   if(/^0[0-9]{9}$/.test(n))n='+27'+n.slice(1);
   if(!/^\+27[1-9][0-9]{8}$/.test(n)||name.length<2||name.length>160||area.length<2||area.length>120||email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||/[\x00-\x1f\x7f]/.test(name+area))throw fail(400);
   const key=readSecret();if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))throw fail(503);
   const hash=crypto.createHmac('sha256',key).update(n).digest('hex');
   r=(await db.query('SELECT teyza_agent_assist.admin_create_agent($1,$2,$3,$4,$5,$6,$7,$8) AS response',[t,crypto.randomUUID(),name,email.toLowerCase(),hash,n.slice(-4),input.province,area])).rows[0]?.response;
  }else throw fail(404);
  if(![200,201].includes(r?.status)||r.result?.schema!==1)throw fail([400,403,409].includes(r?.status)?r.status:503);
  return r.result;
 };
}
module.exports={createAdminDirectory};
