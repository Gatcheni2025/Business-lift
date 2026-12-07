'use strict';
// Stage 1 runtime: hard-disabled real capture, local Unix socket only.
// No NGINX route, permit, Firebase admin access, SMS or payment adapter.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {AsyncLocalStorage}=require('node:async_hooks');
const {Pool}=require('pg');
const {createVerifier}=require('./owner-auth-compat.cjs');
const {createRealEvidenceLocation}=require('./real-evidence-location.cjs');
const {createGateway,createServer}=require('./real-evidence-gateway.cjs');
const {createProcessor}=require('./real-evidence-worker-client.cjs');
const {sealNormalizedImage,openEvidence}=require('./real-evidence-crypto.cjs');
const DB='postgresql://teyza_real_evidence@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';
const SOCKET='/run/teyza-real-registration/gateway.sock';
const WORKER='/run/teyza-real-evidence/image.sock';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const fail=status=>Object.assign(Error('Private registration unavailable'),{status});
const pool=new Pool({connectionString:DB,max:2,connectionTimeoutMillis:4000,statement_timeout:8000});
pool.on('error',()=>process.stderr.write('Private database connection interrupted.\n'));
const processImage=createProcessor(WORKER);
async function databaseCheck(){
 const r=(await pool.query("SELECT current_user AS role,teyza_registration.real_evidence_context($1,$2,$3,$4) AS denied",
 ['unregistered-test-only','google.com','unregistered-test-only','unregistered@example.invalid'])).rows[0];
 if(r?.role!=='teyza_real_evidence'||r.denied?.status!==403)throw Error('Private DB role verification failed');
}
async function main(){
 await databaseCheck();
 if(process.argv[2]==='--scanner-test'){
  const chunks=[];let total=0;
  for await(const chunk of process.stdin){total+=chunk.length;if(total>200000)throw Error('Invalid fixture');chunks.push(chunk);}
  const jpeg=await processImage(Buffer.concat(chunks,total),'image/png');
  const key=crypto.randomBytes(32),context={intakeId:crypto.randomUUID(),assetId:crypto.randomUUID(),contextHash:'a'.repeat(64),kind:'selfie',keyVersion:1};
  const sealed=sealNormalizedImage(jpeg,context,key);
  if(!openEvidence(sealed,context,key).equals(jpeg))throw Error('Encryption smoke failed');
  key.fill(0);jpeg.fill(0);process.stdout.write('NODE SCANNER / AUTHENTICATED ENCRYPTION / DEDICATED DB ROLE: PASSED\n');
  await pool.end();return;
 }
 const credentials=process.env.CREDENTIALS_DIRECTORY;
 if(!credentials||!path.isAbsolute(credentials))throw Error('Private credentials unavailable');
 const key=fs.readFileSync(path.join(credentials,'evidence-key'));
 const hash=process.env.TEYZA_REAL_UID_SHA256,api=process.env.TEYZA_FIREBASE_WEB_API_KEY;
 if(key.length!==32||!hex(hash)||!/^AIza[A-Za-z0-9_-]{30,80}$/.test(api||''))throw Error('Private configuration unavailable');
 const verifyCurrent=createVerifier({apiKey:api}),context=new AsyncLocalStorage();
 async function verify(token){
  const s=context.getStore();if(!s)throw fail(401);
  if(!s.verified){s.token=token;s.verified=verifyCurrent(token);}
  if(s.token!==token)throw fail(401);return s.verified;
 }
 async function invitation(key){
  const r=await fetch('http://127.0.0.1:8790/api/registration/v1/identity-pilot/readiness',
   {headers:{'X-Teyza-Pilot-Key':key},redirect:'error',signal:AbortSignal.timeout(5000)});
  if(r.status===429)throw fail(429);return r.ok?r.json():null;
 }
 let tail=Promise.resolve(),last=0;
 const fetchDirectory=(url,init)=>{
  const task=tail.then(async()=>{
   if(url.origin!=='https://api.teyza.co.za'||url.pathname!=='/v1/directory-search'||init.signal?.aborted)throw fail(503);
   const delay=Math.max(0,1250-(Date.now()-last));if(delay)await new Promise(r=>setTimeout(r,delay));
   if(init.signal?.aborted)throw fail(503);last=Date.now();return fetch(url,init);
  });tail=task.then(()=>{},()=>{});return task;
 };
 const service=createRealEvidenceLocation({db:pool,verify,allowedUidHash:hash,encryptionKey:key,processImage,fetchImpl:fetchDirectory});
 // This is intentionally hard-coded. No env toggle can release actual capture.
 const handle=createGateway({verify,allowedUidHash:hash,invitation,service,enabled:false});
 const server=createServer(req=>context.run({},async()=>{
  if(req.method==='GET'&&req.url==='/health'){
   await databaseCheck();
   return {status:200,body:{schema:1,storageReady:true,privateCaptureEnabled:false,adminReviewEnabled:false,publicRegistrationEnabled:false,paymentsEnabled:false}};
  }
  return handle(req);
 }));
 // RuntimeDirectory is owned by this service user, mode 0700. Never expose
 // the socket to NGINX or other services in this installation.
 if(fs.existsSync(SOCKET))throw Error('Unexpected private gateway socket');
 server.on('error',()=>{process.stderr.write('Private socket unavailable.\n');process.exit(1);});
 server.listen(SOCKET,()=>{fs.chmodSync(SOCKET,0o600);process.stdout.write('Private real registration storage gateway staged; capture locked.\n');});
 process.once('SIGTERM',()=>server.close(()=>{key.fill(0);pool.end().finally(()=>process.exit(0));}));
}
main().catch(()=>{process.stderr.write('Private registration startup check failed.\n');pool.end().finally(()=>process.exit(1));});
