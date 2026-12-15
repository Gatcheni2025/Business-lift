"""Source transformations for the installed profile-picture Local API.
No live deployment or service restart is performed by importing this module.
"""
def once(s,a,b):
    if s.count(a)!=1:raise RuntimeError('Installed source anchor differs: '+a[:80])
    return s.replace(a,b,1)

def patch_local(s):
    s=once(s,"const picture=action==='profilePicture';","const cover=action==='businessCover';\n   const picture=action==='profilePicture'||cover;")
    s=once(s,"check(!Array.isArray(data)&&['read','save','cancel','remove'].includes(data.op));","check(!Array.isArray(data)&&['read','save','cancel','remove'].includes(data.op));\n    if(cover)check(business&&['read','save','remove'].includes(data.op));")
    s=once(s,"header.readUInt32BE(16)===640&&header.readUInt32BE(20)===640","header.readUInt32BE(16)===(cover?960:640)&&header.readUInt32BE(20)===(cover?540:640)")
    s=once(s,"db.query('SELECT tz_local.edit_picture_v1($1,$2,$3,$4,$5,$6,$7,$8) result',","db.query(cover?'SELECT tz_local.edit_cover_v1($1,$2,$3,$4,$5,$6,$7,$8) result':'SELECT tz_local.edit_picture_v1($1,$2,$3,$4,$5,$6,$7,$8) result',")
    s=once(s,"}else result=await execute(db,v,action,data,media);",r''' }else if(action==='businessAbout'){
    const save=data.op==='save';
    const keys=['op','owner',...(save?['revision','aboutBusiness']:[])];
    check(!Array.isArray(data)&&['read','save'].includes(data.op)&&keys.length===Object.keys(data).length&&keys.every(k=>Object.hasOwn(data,k))&&!media);
    id(data.owner);
    if(save)check(typeof data.revision==='string'&&data.revision.length<=110&&typeof data.aboutBusiness==='string'&&data.aboutBusiness.length>=10&&data.aboutBusiness.length<=1000&&data.aboutBusiness===data.aboutBusiness.trim()&&!/[\x00-\x1f\x7f]/.test(data.aboutBusiness));
    result=(await db.query('SELECT tz_local.edit_about_v1($1,$2,$3,$4,$5,$6,$7,$8) result',[v.firebaseUid,v.providerId,v.providerSubject,v.email,data.owner,data.op,data.revision??null,data.aboutBusiness??null])).rows[0].result;
    if(result?.code===403)check(false,'Check your approved business and listing status.',403);
    if(result?.code===409)check(false,'The description changed. Refresh before trying again.',409);
    check(result&&typeof result.revision==='string','Could not save the description.',422);
   }else result=await execute(db,v,action,data,media);''')
    return s
