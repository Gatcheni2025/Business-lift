'use strict';
// Candidate encryption boundary, NOT a live storage or retrieval endpoint.
// A future isolated evidence service must take normalized bytes only from
// the trusted image worker. Never let a request mark its own scan accepted.
const crypto=require('node:crypto');
const MAX=10*1024*1024;
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const kinds=new Set(['selfie','shop_front','company_registration','identity_document','id','passport']);
function aad(context){
 if(!context||!uuid(context.intakeId)||!uuid(context.assetId)||!hex(context.contextHash)||
    !kinds.has(context.kind)||!Number.isSafeInteger(context.keyVersion)||context.keyVersion<1)
  throw Error('Invalid evidence context');
 return Buffer.from(JSON.stringify(['teyza-private-pilot-evidence-v1',context.intakeId,context.assetId,
  context.contextHash,context.kind,context.keyVersion,'image/jpeg']),'utf8');
}
function checkKey(key){if(!Buffer.isBuffer(key)||key.length!==32)throw Error('Evidence key unavailable');}
function sealNormalizedImage(data,context,key){
 checkKey(key);
 if(!Buffer.isBuffer(data)||data.length<5||data.length>MAX||data[0]!==255||data[1]!==216||data[2]!==255||
    data[data.length-2]!==255||data[data.length-1]!==217)throw Error('Normalized image required');
 const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
 cipher.setAAD(aad(context));
 const ciphertext=Buffer.concat([cipher.update(data),cipher.final()]);
 return {version:1,iv,tag:cipher.getAuthTag(),ciphertext,bytes:data.length};
}
function openEvidence(envelope,context,key){
 checkKey(key);
 if(envelope?.version!==1||!Buffer.isBuffer(envelope.iv)||envelope.iv.length!==12||
    !Buffer.isBuffer(envelope.tag)||envelope.tag.length!==16||!Buffer.isBuffer(envelope.ciphertext)||
    envelope.ciphertext.length<5||envelope.ciphertext.length>MAX||
    envelope.bytes!==envelope.ciphertext.length)throw Error('Invalid evidence envelope');
 const decipher=crypto.createDecipheriv('aes-256-gcm',key,envelope.iv);
 decipher.setAAD(aad(context));decipher.setAuthTag(envelope.tag);
 // Never return plaintext until authentication succeeds.
 return Buffer.concat([decipher.update(envelope.ciphertext),decipher.final()]);
}
module.exports={sealNormalizedImage,openEvidence};
