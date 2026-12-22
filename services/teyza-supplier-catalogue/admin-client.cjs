'use strict';
const http=require('node:http');
const {createHash}=require('node:crypto');
const actions=new Set(['summary','list','bulk-review','services','service-add','service-review','preview','commercial-policy','commercial-save','commercial-estimate','launch-readiness','correction-list','correction-add','correction-review']);
const error=status=>Object.assign(Error('Supplier catalogue unavailable or request rejected.'),{status});
function call(id,token,action,input,{socketPath='/run/teyza-supplier-admin.sock',request=http.request}={}){
 if(id?.role!=='admin'||id.scope!=='full'||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw error(403);
 if(!actions.has(action)||!input||typeof input!=='object'||Array.isArray(input))throw error(400);
 const actor=createHash('sha256').update('teyza-supplier-admin-audit\0'+token).digest('hex');
 const body=JSON.stringify({actor,action,input});if(Buffer.byteLength(body)>65536)throw error(400);
 return new Promise((resolve,reject)=>{
  const req=request({socketPath,path:'/operations',method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)},timeout:7000},res=>{
   let n=0,parts=[];res.on('data',c=>{n+=c.length;if(n>2*1024*1024){res.destroy();reject(error(503));}else parts.push(c);});
   res.on('error',()=>reject(error(503)));
   res.on('end',()=>{try{if(res.statusCode!==200)throw error(res.statusCode===400?400:503);resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));}catch(e){reject(e.status?e:error(503));}});
  });
  req.on('timeout',()=>req.destroy());req.on('error',()=>reject(error(503)));req.end(body);
 });
}
module.exports={call};
