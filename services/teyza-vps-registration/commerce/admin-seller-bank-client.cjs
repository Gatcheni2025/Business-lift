'use strict';
const http=require('node:http'),{createHash}=require('node:crypto');
const fail=status=>Object.assign(Error('Seller settlement review unavailable.'),{status});
function call(token,request){
 return new Promise((resolve,reject)=>{
  if(typeof token!=='string'||!request||typeof request!=='object')return reject(fail(400));
  const raw=Buffer.from(JSON.stringify({tokenHash:createHash('sha256').update(token).digest('hex'),request}));
  if(raw.length>4096){raw.fill(0);return reject(fail(400));}
  const req=http.request({socketPath:'/run/teyza-seller-bank-review.sock',path:'/review',method:'POST',
   headers:{'Content-Type':'application/json','Content-Length':raw.length},timeout:42000},res=>{
    let size=0,parts=[];res.on('data',c=>{size+=c.length;if(size>500000){res.destroy();reject(fail(503));}else parts.push(c);});
    res.on('error',()=>reject(fail(503)));
    res.on('end',()=>{try{
     if(res.statusCode!==200)return reject(fail([400,403,409,429].includes(res.statusCode)?res.statusCode:503));
     resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));
    }catch{reject(fail(503));}});
   });
  req.on('timeout',()=>req.destroy());req.on('error',()=>reject(fail(503)));
  req.end(raw,()=>raw.fill(0));
 });
}
module.exports={call};
