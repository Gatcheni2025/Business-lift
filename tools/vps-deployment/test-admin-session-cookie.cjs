'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const read=n=>fs.readFileSync(path.join(__dirname,n),'utf8');
test('cookie is host-only, Secure, HttpOnly, Strict; legacy bearer remains explicitly separate',async()=>{
 const raw='a'.repeat(64),other='b'.repeat(64),headers={},ctx=vm.createContext({require,err:(status,message)=>Object.assign(Error(message),{status}),publicIdentity:i=>({accountId:i.accountId,role:i.role,idleMs:i.idleMs})});
 vm.runInContext(read('admin-session-cookie-gateway.cjs')+';globalThis.fn={teyzaRequestToken,teyzaCookieSession,teyzaSetSessionCookie,teyzaClearSessionCookie,teyzaSessionDigest}',ctx);
 const f=ctx.fn,key=f.teyzaSessionDigest(raw),res={setHeader(k,v){headers[k]=v;}};
 f.teyzaSetSessionCookie(res,raw);
 assert.equal(headers['Set-Cookie'],'__Host-teyza-admin-session='+raw+'; Path=/; Secure; HttpOnly; SameSite=Strict');
 const req=(url,method='GET',binding,extra={})=>({url,method,headers:{'x-teyza-session-mode':'cookie-v1',cookie:'__Host-teyza-admin-session='+raw,...(binding?{'x-teyza-session-key':binding}:{}),...extra}});
 assert.equal(f.teyzaRequestToken(req('/admin/session')),raw);
 assert.equal(f.teyzaRequestToken(req('/admin/directory/search','POST',key)),raw);
 assert.throws(()=>f.teyzaRequestToken(req('/admin/directory/search','POST')),e=>e.status===401);
 assert.throws(()=>f.teyzaRequestToken(req('/admin/logout','POST',f.teyzaSessionDigest(other))),e=>e.status===401);
 assert.throws(()=>f.teyzaRequestToken(req('/admin/session','GET',key,{authorization:'Bearer '+raw})),e=>e.status===403);
 assert.equal(f.teyzaRequestToken(req('/admin/session','GET',undefined,{cookie:'__Host-teyza-admin-session='+raw+'; __Host-teyza-admin-session='+other})),undefined);
 assert.equal(f.teyzaRequestToken({headers:{authorization:'Bearer '+raw}}),raw);
 const auth={session:async(t,timing)=>{assert.equal(t,raw);assert.equal(timing,true);return {accountId:'admin',role:'admin',idleMs:600000,sessionTiming:{remainingMs:17000,activitySeq:72}};}};
 const restored=await f.teyzaCookieSession(auth,raw);assert.equal(restored.remainingMs,17000);assert.equal(restored.activitySeq,72);assert.equal(restored.sessionKey,key);assert.ok(!JSON.stringify(restored).includes(raw));
 await assert.rejects(f.teyzaCookieSession({session:async()=>({idleMs:600000,sessionTiming:{remainingMs:0,activitySeq:72}})},raw),e=>e.status===401);
 f.teyzaClearSessionCookie(res);assert.match(headers['Set-Cookie'],/Max-Age=0/);
});
function fixture({expired=false,blocked=false}={}){
 const key='c'.repeat(64),state=new Map(blocked?[['teyza-admin-explicit-logout-v1','1']]:[]),nodes={},calls=[],identity={accountId:'staff',role:'admin',scope:'full',province:null,idleMs:600000};
 let now=100000,seq=17,remaining=45000;
 const ctx=vm.createContext({Date:{now:()=>now},token:null,identity:null,generation:0,activityId:0,deadline:0,sessionStorage:{getItem:k=>state.get(k),setItem:(k,v)=>state.set(k,v),removeItem:k=>state.delete(k)},$:id=>nodes[id]??(nodes[id]={hidden:false,querySelector:()=>({disabled:false})}),resetAdminIdleActivity(){},buildNav(){},syncAdminIdleControls(){},reset(msg){ctx.token=null;ctx.message=msg;},handleError(e){if(e.status===401)ctx.token=null;},api:async(route,data,binding)=>{calls.push({route,data,binding});if(expired)throw Object.assign(Error('Expired'),{status:401});return {identity,sessionKey:key,remainingMs:remaining,activitySeq:seq};}});
 vm.runInContext(read('admin-session-cookie-browser.js')+';globalThis.fn={teyzaRestoreSession,teyzaRefreshSessionTiming,teyzaApplySessionTiming,teyzaBlockRestore}',ctx);
 return {ctx,calls,key,state,identity,set(nowValue,newRemaining,newSeq){now=nowValue;remaining=newRemaining;seq=newSeq;}};
}
test('reload restores server remaining lifetime and sequence without any activity request',async()=>{
 const f=fixture();await f.ctx.fn.teyzaRestoreSession();
 assert.equal(f.ctx.token,f.key);assert.equal(f.ctx.deadline,145000);assert.equal(f.ctx.activityId,17);
 assert.deepEqual(f.calls,[{route:'session',data:undefined,binding:null}]);
 f.set(120000,25000,17);await f.ctx.fn.teyzaRefreshSessionTiming();assert.equal(f.ctx.deadline,145000);
 f.set(130000,590000,18);await f.ctx.fn.teyzaRefreshSessionTiming();assert.equal(f.ctx.deadline,720000);assert.equal(f.ctx.activityId,18);
 f.set(140000,600000,17);await f.ctx.fn.teyzaRefreshSessionTiming();assert.equal(f.ctx.deadline,720000);assert.equal(f.ctx.activityId,18);
});
test('expired session or explicit logout cannot be silently restored',async()=>{
 for(const opts of [{expired:true},{blocked:true}]){
  const f=fixture(opts);await f.ctx.fn.teyzaRestoreSession();assert.equal(f.ctx.token,null);
  if(opts.blocked)assert.equal(f.calls.length,0);
 }
 const f=fixture();await f.ctx.fn.teyzaRestoreSession();f.ctx.fn.teyzaBlockRestore(true);f.ctx.token=null;
 await f.ctx.fn.teyzaRestoreSession();assert.equal(f.calls.length,1);
});

test('new tab may restore cookie while a refreshed existing tab sends its prior session binding',async()=>{
 const f=fixture();await f.ctx.fn.teyzaRestoreSession();
 assert.equal(f.state.get('teyza-admin-session-binding-v1'),f.key);
 f.ctx.token=null;await f.ctx.fn.teyzaRestoreSession();
 assert.equal(f.calls.at(-1).binding,f.key);
 assert.equal(f.ctx.deadline,145000);
});
