'use strict';
// Public metadata only. Firestore client rules deny all direct access to this
// document. Publishing a build never writes this record automatically.
function publicRelease(record,platform,now){
 if(platform!=='android'&&platform!=='ios')return {available:false};
 const row=record?.[platform];
 if(!row||row.publicAvailable!==true||row.market!=='ZA'||
  !Number.isSafeInteger(row.publishedAt)||row.publishedAt<=0||row.publishedAt>now||
  !Number.isInteger(row.build)||row.build<1||row.build>2147483647||
  typeof row.version!=='string'||!/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(row.version))
  return {available:false};
 const notes=typeof row.notes==='string'?row.notes.trim().slice(0,240):'';
 return {available:true,platform,build:row.build,version:row.version,notes};
}
module.exports={publicRelease};
