'use strict';
// Private handover photos, ID documents and invoices stay on the VPS disk.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
function createPrivateFiles(root){
  if(!root||!path.isAbsolute(root))throw new Error('Private lender file directory must be an absolute path.');
  fs.mkdirSync(root,{recursive:true,mode:0o700});
  return async function savePrivateFile(uid,kind,bytes){
    const id=crypto.randomBytes(16).toString('hex');
    const folder=path.join(root,kind,uid);
    fs.mkdirSync(folder,{recursive:true,mode:0o700});
    const file=path.join(folder,id);
    fs.writeFileSync(file,bytes,{mode:0o600});
    return {saved:true,fileId:id,kind};
  };
}
module.exports={createPrivateFiles};
