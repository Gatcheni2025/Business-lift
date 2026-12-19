'use strict';
const fail=status=>Object.assign(Error('Final registration review unavailable'),{status});
const uidShape=/^teyza-vps-phone-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hash=/^[a-f0-9]{64}$/;
function reviewChecksForMode(mode,legacy){
 if(!Array.isArray(legacy)||legacy.filter(k=>k==='billing').length!==1||legacy.includes('freeListing'))throw fail(503);
 if(mode==='agent_free')return legacy.map(k=>k==='billing'?'freeListing':k);
 if(mode==='card'||mode==='voucher')return legacy;
 throw fail(409);
}
// Native history must be derived by a trusted independent query, bound to
// the exact Admin-authenticated final snapshot; never infer absence from an
// empty Firebase UID/email or match by phone without the historical inventory.
async function assertNativeHistory({ctx,checkNativeHistory,tokenHash,note}={}){
 if(ctx?.mode!=='agent_free'||ctx.provider!=='teyza.phone'||!uidShape.test(ctx.firebaseUid??'')||
    ctx.providerSubject!==ctx.firebaseUid||ctx.verifiedEmail!==null||!hash.test(ctx.snapshotHash??'')||
    typeof note!=='string'||note.trim().length<20||note.length>500||/[\x00-\x1f\x7f]/.test(note)||typeof checkNativeHistory!=='function'||!Buffer.isBuffer(tokenHash)||tokenHash.length!==32)throw fail(409);
 const h=await checkNativeHistory({tokenHash,intakeId:ctx.id,revision:ctx.revision,snapshotHash:ctx.snapshotHash,note:note.trim(),confirm:true});
 if(h?.complete!==true||h.hasRegistration!==false||h.identityConflict!==false||h.snapshotHash!==ctx.snapshotHash||h.intakeId!==ctx.id||h.revision!==ctx.revision)throw fail(409);
 return h;
}
module.exports={reviewChecksForMode,assertNativeHistory};
