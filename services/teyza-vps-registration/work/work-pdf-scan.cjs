'use strict';
const net=require('node:net');
const max=524288;
const isPdf=b=>Buffer.isBuffer(b)&&b.length>=10&&b.length<=max&&/^%PDF-[12]\.[0-9]/.test(b.subarray(0,12).toString('ascii'))&&/%%EOF\s*$/.test(b.subarray(-1024).toString('latin1'))&&!/\/(?:Encrypt|JavaScript|JS|Launch|EmbeddedFile|RichMedia|OpenAction|AA)\b/i.test(b.toString('latin1'));
function clamd(b,{socket='/run/clamav/clamd.ctl',timeout=12000}={}){
 return new Promise((resolve,reject)=>{
  const client=net.createConnection(socket);let out='',settled=false;
  const finish=(err,value)=>{if(settled)return;settled=true;client.destroy();err?reject(err):resolve(value);};
  client.setTimeout(timeout,()=>finish(new Error('scanner timeout')));
  client.on('error',()=>finish(new Error('scanner unavailable')));
  client.on('data',d=>{out+=d.toString('utf8');if(out.length>1024)finish(new Error('scanner reply invalid'));else if(out.includes('\0'))finish(null,out.replace(/\0.*$/s,''));});
  client.on('end',()=>finish(new Error('scanner reply incomplete')));
  client.on('connect',()=>{
   if(b===null){client.write('zPING\0');return;}
   client.write('zINSTREAM\0');for(let i=0;i<b.length;i+=16384){const chunk=b.subarray(i,i+16384),len=Buffer.alloc(4);len.writeUInt32BE(chunk.length);client.write(len);client.write(chunk);}client.write(Buffer.alloc(4));
  });
 });
}
async function scanPdf(b,scanner=clamd){return isPdf(b)&&(await scanner(b))==='stream: OK';}
module.exports={scanPdf,isPdf,clamd,max};
