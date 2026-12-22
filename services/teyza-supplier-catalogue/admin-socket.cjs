'use strict';
const http=require('node:http');
const path=require('node:path');
const fs=require('node:fs');
const M=require('./manager.cjs');
const A=require('./admin-operations.cjs');
process.umask(0o077);
const dir=process.env.TEYZA_MANAGER_DATA;
if(!dir||!path.isAbsolute(dir)||fs.realpathSync(dir)!==dir||(fs.statSync(dir).mode&0o077)!==0)throw Error('Private manager directory required');
if(process.env.LISTEN_PID!==String(process.pid)||process.env.LISTEN_FDS!=='1')throw Error('Systemd socket activation required');
const db=M.open(path.join(dir,'catalogue.sqlite'));A.init(db);
const server=http.createServer(async(req,res)=>{
 const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
 try{
  if(req.method!=='POST'||req.url!=='/operations'||req.headers['content-type']!=='application/json')return send(404,{error:'Unavailable'});
  let size=0;const chunks=[];
  for await(const c of req){size+=c.length;if(size>65536){req.destroy();return;}chunks.push(c);}
  const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  return send(200,A.operations(db,body.actor,body.action,body.input));
 }catch{return send(400,{error:'Invalid request or candidate changed'});}
});
server.requestTimeout=10000;server.headersTimeout=5000;server.listen({fd:3});
