'use strict';
const net=require('node:net');
const MAX=10*1024*1024;
function createProcessor(socketPath,{timeout=50000}={}){
 if(typeof socketPath!=='string'||!/^\/run\/teyza-real-evidence\/[a-z-]+\.sock$/.test(socketPath))throw Error('Invalid worker socket');
 return (bytes,mime)=>new Promise((resolve,reject)=>{
  const err=()=>Object.assign(Error('Private image verification unavailable or rejected'),{status:503});
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>MAX||!['image/jpeg','image/png'].includes(mime)){reject(Object.assign(Error('Invalid image'),{status:400}));return;}
  const s=net.createConnection({path:socketPath}),chunks=[];let size=0,expected=null,head=Buffer.alloc(0),settled=false;
  const timer=setTimeout(()=>finish(err()),timeout);
  function finish(e,data){if(settled)return;settled=true;clearTimeout(timer);s.destroy();if(e)reject(e);else resolve(data);}
  s.on('connect',()=>{const h=Buffer.alloc(5);h[0]=mime==='image/jpeg'?1:2;h.writeUInt32BE(bytes.length,1);s.write(h);s.end(bytes);});
  s.on('data',chunk=>{
   if(expected===null){head=Buffer.concat([head,chunk]);if(head.length<4)return;expected=head.readUInt32BE(0);chunk=head.subarray(4);head=Buffer.alloc(0);if(expected<5||expected>MAX){finish(err());return;}}
   size+=chunk.length;if(size>expected){finish(err());return;}chunks.push(chunk);
  });
  s.on('end',()=>{if(expected===null||size!==expected){finish(err());return;}const out=Buffer.concat(chunks,size);if(out[0]!==255||out[1]!==216||out[2]!==255||out.at(-2)!==255||out.at(-1)!==217){finish(err());return;}finish(null,out);});
  s.on('error',()=>finish(err()));s.on('close',()=>{if(!settled)finish(err());});
 });
}
module.exports={createProcessor};
