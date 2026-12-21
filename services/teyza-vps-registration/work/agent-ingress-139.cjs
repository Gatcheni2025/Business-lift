'use strict';
const {createHash}=require('node:crypto');
const {scanPdf}=require('./work-pdf-scan.cjs');
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const str=(s,min,max)=>typeof s==='string'&&s.trim()===s&&s.length>=min&&s.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s);
const deny=status=>({status,body:{ok:false,schema:1,error:'Teyza Work request unavailable.'}});
const valid=(a,d)=>{
 if(a==='agent_apply')return exact(d,['message'])&&str(d.message,1,1000);
 if(['profile_get','profile_delete','my_applications','invitations','my_vacancies','my_invitations','pdf_begin','pdf_delete','projects'].includes(a))return exact(d,[]);
 if(['jobs','talent'].includes(a))return exact(d,['query'])&&str(d.query,0,100);
 if(a==='pdf_chunk')return exact(d,['ticket','offset','base64'])&&uuid(d.ticket)&&Number.isSafeInteger(d.offset)&&d.offset>=0&&d.offset<=524288&&typeof d.base64==='string'&&d.base64.length>=4&&d.base64.length<=12000&&/^[A-Za-z0-9+/]+={0,2}$/.test(d.base64)&&d.base64.length%4===0;
 if(a==='pdf_finish')return exact(d,['ticket'])&&uuid(d.ticket);
 if(a==='pdf_read')return exact(d,['source','id','offset','sha'])&&['own','application','invitation'].includes(d.source)&&(d.source==='own'?d.id==='':uuid(d.id))&&Number.isSafeInteger(d.offset)&&d.offset>=0&&d.offset<=524288&&(d.offset===0?d.sha==='':typeof d.sha==='string'&&/^[0-9a-f]{64}$/.test(d.sha));
 if(a==='project_save')return exact(d,['query','kind','budget','rateUnit','brief','area'])&&str(d.query,2,100)&&str(d.brief,10,1000)&&str(d.area,2,100)&&['fulltime','parttime','freelance','temporary','any'].includes(d.kind)&&Number.isSafeInteger(d.budget)&&d.budget>=0&&d.budget<=1000000&&['hour','day','month','project'].includes(d.rateUnit);
 if(a==='project_close')return exact(d,['id'])&&uuid(d.id);
 if(a==='match')return (exact(d,['query','kind','budget','rateUnit'])||exact(d,['query','kind','budget','rateUnit','area'])&&str(d.area,0,100))&&str(d.query,2,100)&&['fulltime','parttime','freelance','temporary','any'].includes(d.kind)&&Number.isSafeInteger(d.budget)&&d.budget>=0&&d.budget<=1000000&&['hour','day','month','project'].includes(d.rateUnit);
 if(a==='profile_save')return exact(d,['name','headline','area','skills','experience','education','kind','visible','rate','rateUnit'])&&Number.isSafeInteger(d.rate)&&d.rate>=0&&d.rate<=1000000&&['hour','day','month','project'].includes(d.rateUnit)&&str(d.name,2,80)&&str(d.headline,3,100)&&str(d.area,2,100)&&str(d.skills,2,500)&&str(d.experience,0,2000)&&str(d.education,0,1000)&&['fulltime','parttime','freelance','temporary','any'].includes(d.kind)&&typeof d.visible==='boolean';
 if(a==='vacancy_create')return exact(d,['title','kind','area','description','salary'])&&str(d.title,3,100)&&['fulltime','parttime','freelance','temporary','internship'].includes(d.kind)&&str(d.area,2,100)&&str(d.description,20,2000)&&str(d.salary,0,100);
 if(a==='apply')return exact(d,['id','consent'])&&uuid(d.id)&&d.consent===true;
 if(['withdraw','vacancy_close','applicants'].includes(a))return exact(d,['id'])&&uuid(d.id);
 if(a==='report')return exact(d,['id','reason'])&&uuid(d.id)&&['fee','fraud','unsafe','other'].includes(d.reason);
 if(a==='invite')return exact(d,['id','message'])&&uuid(d.id)&&str(d.message,10,500);
 if(a==='invite_reply')return exact(d,['id','state','consent'])&&uuid(d.id)&&['accepted','declined'].includes(d.state)&&d.consent===(d.state==='accepted');
 if(a==='application_update')return exact(d,['id','state'])&&uuid(d.id)&&['shortlisted','interview','hired','declined'].includes(d.state);
 return false;
};
function createWorkIngress({db,verify,other,clock=Date.now,pdfScanner=scanPdf}){
 let window=-Infinity,total=0,inflight=0;
 return async req=>{
  const h=req?.headers||{};
  if(req?.url!=='/api/commerce/v1'||h['x-teyza-work']!=='1')return other(req);
  if(req.method!=='POST')return deny(405);
  if(h.origin!==undefined&&h.origin!=='https://teyza.co.za')return deny(403);
  if(typeof h.authorization!=='string'||!/^Bearer [A-Za-z0-9_.-]{20,12000}$/.test(h.authorization))return deny(401);
  const len=Number(h['content-length']);
  if(h['transfer-encoding']!==undefined||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(h['content-type']||'')||!Number.isSafeInteger(len)||len<1||len>16000)return deny(400);
  const now=clock();if(now-window>=60000){total=0;window=now;}
  if(++total>240||inflight>=6)return deny(429);
  inflight++;
  try{
   const token=h.authorization.slice(7);
   let mode,ids;
   if(/^vps1\.[A-Za-z0-9_-]{43}$/.test(token)){mode='native';ids=[null,null,null,null,createHash('sha256').update(token).digest('hex')];}
   else{
    const v=await verify(token);
    if(!v||v.emailVerified!==true||!['google.com','apple.com','facebook.com'].includes(v.providerId)||!str(v.firebaseUid,1,200)||!str(v.providerSubject,1,300)||!str(v.email,3,254))return deny(401);
    mode='social';ids=[v.firebaseUid,v.providerId,v.providerSubject,v.email,null];
   }
   const raw=await req.readBytes(len);
   if(!Buffer.isBuffer(raw)||raw.length!==len)return deny(400);
   let b;try{b=JSON.parse(raw.toString('utf8'));}catch{return deny(400);}
   if(!exact(b,['action','data'])||!valid(b.action,b.data))return deny(400);
   const call=async(action,data)=>(await db.query('SELECT teyza_registration.work_136($1,$2,$3,$4,$5,$6,$7,$8::jsonb) AS response',[mode,...ids,action,JSON.stringify(data)])).rows[0]?.response;
   let x;
   if(b.action==='pdf_finish'){
    const draft=await call('pdf_scan_internal',b.data);
    if(draft?.status!==200)return deny(404);
    const bytes=Buffer.from(draft.result.base64,'base64');
    if(!await pdfScanner(bytes))return deny(400);
    x=await call('pdf_publish_internal',{ticket:b.data.ticket,sha:createHash('sha256').update(bytes).digest('hex')});
   }else x=await call(b.action,b.data);
   if(x?.status!==200||!x.result)return deny([400,401,403,404,409,429].includes(x?.status)?x.status:503);
   return {status:200,body:{...x.result,ok:true,schema:1}};
  }catch{return deny(503);}finally{inflight--;}
 };
}
module.exports={createWorkIngress,valid};
