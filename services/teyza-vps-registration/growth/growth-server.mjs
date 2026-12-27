import http from 'node:http';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {recommend} from './growth-engine.mjs';
import path from 'node:path';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TOKEN=/^Bearer vps1\.[A-Za-z0-9_-]{43}$/;
const fail=(status=400)=>Object.assign(Error('Request unavailable.'),{status});
const strings=(v,max=250)=>{if(typeof v!=='string'||v.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v))throw fail();return v.trim()};
const enumValue=(v,values)=>{if(!values.includes(v))throw fail();return v};
function date(v){if(v===null||v==='')return null;if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))throw fail();const d=Date.parse(v+'T00:00:00Z'),today=Date.parse(new Date(Date.now()+7200000).toISOString().slice(0,10)+'T00:00:00Z');if(!Number.isFinite(d)||new Date(d).toISOString().slice(0,10)!==v||d<today||d>today+180*86400000)throw fail();return v}
const choices={businessModel:['products','services','both','unknown'],teyzaStatus:['new','pending','active','unknown'],audience:['Consumers','Businesses','Both','Not sure'],profile:['complete','incomplete','unknown'],discovery:['low','good','unknown'],enquiry:['low','good','unknown'],conversion:['low','good','unknown'],retention:['low','good','unknown'],costStatus:['positive','weak','unknown'],capacity:['ready','limited','unknown'],supply:['reliable','unreliable','unknown'],fulfilment:['clear','problems','unknown'],goalType:['visibility','enquiries','conversion','profitability','capacity','retention','expansion','review'],challenge:['visibility','enquiries','conversion','profitability','capacity','retention','expansion','review']};
export function validateAnswers(raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw fail();
 const a={};for(const k of ['name','category','town','offer','goal','ownerNotes','area'])a[k]=strings(raw[k]??'',k==='name'?160:500);
 for(const k of ['name','category','town','offer','goal'])if(!a[k])throw fail();
 for(const [k,values] of Object.entries(choices))a[k]=enumValue(raw[k],values);
 a.channels=Array.isArray(raw.channels)?raw.channels.map(x=>enumValue(x,['Walk-in','Referrals','WhatsApp','Social media','Website','Marketplace','Business relationships','Not sure'])):[];
 if(!a.channels.length||a.channels.length>8)throw fail();
 a.barriers=Array.isArray(raw.barriers)?raw.barriers.map(x=>enumValue(x,['Unclear prices or quotes','Missing product details','Slow responses','Unavailable stock','Unclear delivery','Other','unknown'])):[];
 if(a.barriers.length>7)throw fail();
 a.financial=raw.financial===true;
 if(a.financial)for(const k of ['price','materials','packing','processing','deliveryCost','otherDirect','expense']){const v=raw[k]??'';if(typeof v!=='string'||v.length>20||v!==''&&(!/^\d+(\.\d{1,2})?$/.test(v)||Number(v)>100000000))throw fail();a[k]=v}
 return a;
}
function contact(raw,consent){const c={};if(consent.email||(consent.followup&&raw?.email)){c.email=strings(raw?.email,200);if(!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(c.email))throw fail()}if(consent.whatsapp||(consent.followup&&raw?.whatsapp)){let phone=strings(raw?.whatsapp,32).replace(/[ ()-]/g,'');if(/^0\d{9}$/.test(phone))phone='+27'+phone.slice(1);if(!/^\+27[1-9]\d{8}$/.test(phone))throw fail();c.whatsapp=phone}if(consent.followup&&!Object.keys(c).length)throw fail();return c}
export function payload(action,body){
 if(action==='list')return {};
 if(action==='preview')return {answers:validateAnswers(body.answers)};
 if(action==='create'){
  const answers=validateAnswers(body.answers),c=body.consent||{};
  if(c.assessment!==true||c.reviewed!==true||c.version!=='growth-consent-v1')throw fail();
  const consent={version:'growth-consent-v1',assessment:true,reviewed:true,email:c.email===true,whatsapp:c.whatsapp===true,followup:c.followup===true,signup:c.signup===true&&answers.teyzaStatus==='new'};
  return {id:UUID.test(body.id??'')?body.id:randomUUID(),answers,recommendation:recommend(answers),consent,contact:contact(body.contact,consent),due_date:consent.followup?date(body.due_date):null};
 }
 if(!UUID.test(body.id??''))throw fail();
 const id=body.id;
 if(['get','withdraw','delete'].includes(action))return {id};
 if(action==='follow')return {id,outcome:enumValue(body.outcome,['No response','Action completed','In progress','New concern','Follow-up closed']),progress:strings(body.progress??'',500),next_action:strings(body.next_action??'',500),due_date:body.outcome==='Follow-up closed'?null:date(body.due_date)};
 if(action==='share')return {id,channel:enumValue(body.channel,['email','whatsapp'])};
 if(action==='link'&&UUID.test(body.case_id??''))return {id,case_id:body.case_id};
 throw fail();
}
export function createServer({query}) {
 return http.createServer({requestTimeout:15000,headersTimeout:8000,maxHeaderSize:8192},async(req,res)=>{
  let status=503,body={message:'Service temporarily unavailable.'};
  try{
   if(req.url!=='/api/registration/v1/agent-growth'||req.method!=='POST')throw fail(404);
   if(req.headers.origin!=='https://teyza.co.za'||req.socket.remoteAddress!=='127.0.0.1')throw fail(403);
   if(!TOKEN.test(req.headers.authorization??''))throw fail(401);
   if(String(req.headers['content-type']).split(';')[0]!=='application/json'||req.headers['transfer-encoding'])throw fail(400);
   const length=Number(req.headers['content-length']);if(!Number.isInteger(length)||length<2||length>8192)throw fail(400);
   let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>8192||size>length)throw fail(400);chunks.push(chunk)}if(size!==length)throw fail(400);
   const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!data||typeof data!=='object'||Array.isArray(data))throw fail();
   const {action,...raw}=data,hash=createHash('sha256').update(req.headers.authorization.slice(7)).digest('hex');
   // Preview still verifies an approved, unexpired native agent session.
   if(action==='preview'){
    const p=payload(action,raw),auth=await query(hash,'list',{});
    if(auth.status!==200)throw fail(auth.status);
    body={recommendation:recommend(p.answers)};status=200;
   }else{const result=await query(hash,action,payload(action,raw));status=result.status;if(status!==200)throw fail(status);body=result}
  }catch(e){status=e instanceof SyntaxError?400:[400,401,403,404,409,429].includes(e.status)?e.status:503;body={message:status===401?'Sign in again.':status===403?'Permission unavailable.':status===404?'Assessment not found.':status===429?'Daily assessment limit reached.':status===409?'Record changed or limit reached.':status===400?'Check required answers, consent, contact details and date.':'Service temporarily unavailable.'}}
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(JSON.stringify({schema:1,...body}));
 });
}
if(process.argv[1]&&path.resolve(process.argv[1])===new URL(import.meta.url).pathname){
 const root=process.env.TEYZA_PG_MODULE_ROOT;if(!root||!root.startsWith('/opt/teyza-staff-')||!path.isAbsolute(root))throw Error('Existing pg dependency required');
 const {Pool}=createRequire(path.join(root,'gateway.cjs'))('pg');
 const pool=new Pool({host:'/var/run/postgresql',database:'teyza_staff',user:'teyza_agent_native',max:3,connectionTimeoutMillis:5000,statement_timeout:5000,application_name:'teyza-agent-growth'});
 if((await pool.query('SELECT current_user AS role')).rows[0]?.role!=='teyza_agent_native')throw Error('Unexpected database role');
 const purge=()=>pool.query('SELECT teyza_agent_assist.growth_purge()').catch(()=>console.error('Growth retention purge unavailable'));
 await purge();const timer=setInterval(purge,3600000);timer.unref();
 const server=createServer({query:async(hash,action,data)=>(await pool.query('SELECT teyza_agent_assist.growth_request($1,$2,$3::jsonb) AS response',[hash,action,JSON.stringify(data)])).rows[0]?.response??{status:503}});
 server.maxConnections=32;server.listen(18429,'127.0.0.1');process.on('SIGTERM',()=>{clearInterval(timer);server.close(()=>pool.end().finally(()=>process.exit(0)))});
}
