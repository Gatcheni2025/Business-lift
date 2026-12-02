'use strict';
// Validate the exact approved master artwork before any release. This command
// never writes to Firebase, sends WhatsApp or enables the campaign.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const manifest=require('./listing-offer-assets.json');
const root=path.resolve(__dirname,'../..');
function readAssets(base=root){
 const files=manifest.files.map(({source,destination,sha256})=>{
  const raw=fs.readFileSync(path.join(base,source));
  const digest=crypto.createHash('sha256').update(raw).digest('hex');
  if(sha256&&digest!==sha256)throw Error('Approved artwork checksum mismatch: '+destination);
  if(destination.endsWith('.png')&&(raw.length>5*1024*1024||raw.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'))throw Error('Invalid approved PNG');
  return {source,destination,sha256:digest,bytes:raw.length};
 });
 return {ready:true,productionWrites:false,files};
}
if(require.main===module){try{console.log(JSON.stringify(readAssets(),null,2));}catch(e){console.error('Listing asset release blocked: '+e.message);process.exitCode=1;}}
module.exports={readAssets,manifest};
