'use strict';
const {createHash}=require('node:crypto');
const fail=(status,message)=>Object.assign(Error(message),{status});
const filters=new Set(['all','self_registered','nbc_referral','unknown','pending','approved','rejected','needs_correction','cancelled']);
async function registrations(db,id,token,d){
 if(id?.role!=='admin'||id.scope!=='full'||!/^[a-f0-9]{64}$/.test(token||''))throw fail(403,'Administrator access required.');
 if(!d||Object.keys(d).sort().join(',')!=='filter,offset'||!filters.has(d.filter)||!Number.isSafeInteger(d.offset)||d.offset<0||d.offset>1000000)throw fail(400,'Invalid registration filter or page.');
 const r=(await db.query('SELECT teyza_registration.dashboard_business_feed_v1($1,$2,$3) AS r',[createHash('sha256').update(token).digest(),d.filter,d.offset])).rows[0]?.r;
 if(r?.status===403||r?.status===400)throw fail(r.status,r.error||'Registration data unavailable.');
 const v=r?.result,c=v?.counts;
 if(r?.status!==200||v?.feed!=='connected'||v.coverage!=='vps_business_submissions'||!Array.isArray(v.items)||v.items.length>50||v.offset!==d.offset||
 !Number.isSafeInteger(v.total)||v.total<0||!['total','selfRegistered','nbcReferred','unknown','pending'].every(k=>Number.isSafeInteger(c?.[k])&&c[k]>=0)||
 c.total!==c.selfRegistered+c.nbcReferred+c.unknown||c.pending>c.total||v.total>c.total)throw fail(503,'Live registration feed unavailable.');
 return v;
}
module.exports={registrations};
