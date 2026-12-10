// Admin browser cookie transport. Existing host, origin, header, role and
// database session checks remain in the calling gateway.
const TEYZA_COOKIE='__Host-teyza-admin-session';
const TEYZA_COOKIE_MODE='cookie-v1';
const teyzaSessionDigest=t=>require('node:crypto').createHash('sha256').update('teyza-admin-browser-session-v1:').update(t).digest('hex');
const teyzaRawToken=t=>typeof t==='string'&&/^[a-f0-9]{64}$/.test(t);
function teyzaCookieMode(req){return req.headers['x-teyza-session-mode']===TEYZA_COOKIE_MODE;}
function teyzaCookieValue(req){
 const matches=String(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(TEYZA_COOKIE+'='));
 if(matches.length!==1)return undefined;
 const value=matches[0].slice(TEYZA_COOKIE.length+1);
 return teyzaRawToken(value)?value:undefined;
}
function teyzaRequestToken(req){
 if(!teyzaCookieMode(req))return /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization||'')?.[1];
 if(req.headers.authorization!==undefined)throw err(403,'Ambiguous authentication method.');
 if(req.method==='POST'&&req.url==='/admin/login')return undefined;
 const raw=teyzaCookieValue(req);
 if(!raw)return undefined;
 const binding=req.headers['x-teyza-session-key'];
 // A read-only session lookup can restore the binding after reload.
 if(req.method==='GET'&&req.url==='/admin/session'&&binding===undefined)return raw;
 // Other operations must belong to the exact session displayed in this tab.
 if(!teyzaRawToken(binding)||binding!==teyzaSessionDigest(raw))throw err(401,'Session changed. Sign in again.');
 return raw;
}
function teyzaSetSessionCookie(res,raw){
 if(!teyzaRawToken(raw))throw err(503,'Invalid session result.');
 res.setHeader('Set-Cookie',TEYZA_COOKIE+'='+raw+'; Path=/; Secure; HttpOnly; SameSite=Strict');
}
function teyzaClearSessionCookie(res){
 res.setHeader('Set-Cookie',TEYZA_COOKIE+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
}
async function teyzaCookieSession(auth,raw){
 if(!teyzaRawToken(raw))throw err(401,'Invalid credentials or session.');
 const i=await auth.session(raw,true);
 const timing=i.sessionTiming;
 if(!Number.isSafeInteger(timing?.remainingMs)||timing.remainingMs<=0||timing.remainingMs>i.idleMs||!Number.isSafeInteger(timing.activitySeq)||timing.activitySeq<0)throw err(401,'Invalid credentials or session.');
 return {identity:publicIdentity(i),sessionKey:teyzaSessionDigest(raw),remainingMs:timing.remainingMs,activitySeq:timing.activitySeq};
}
