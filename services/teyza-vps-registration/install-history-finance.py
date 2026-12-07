#!/usr/bin/env python3
"""Install the private history registry, DB payment guard, read-only Paystack
sync and Admin view. Never starts checkout or the R99 renewal timer."""
import argparse,hashlib,importlib.util,io,json,os,pwd,re,shutil,stat,subprocess,tempfile,zipfile
from pathlib import Path
P='services/teyza-vps-registration/'
FILES=set(["services/teyza-vps-registration/024_history_finance.sql","services/teyza-vps-registration/finance-provider-sync.cjs","services/teyza-vps-registration/public-review-runtime.cjs","services/teyza-vps-registration/public-review-transport.cjs","services/teyza-vps-registration/public-payment-runtime.cjs","services/teyza-vps-registration/patch-admin-finance.py","services/teyza-vps-registration/admin-finance-ui.js","services/teyza-vps-registration/admin-finance-panel.html","services/teyza-vps-registration/install-registration-live-services.py","services/teyza-vps-registration/install-publication-and-refunds.py","services/teyza-vps-registration/deploy-admin-verification.py","services/teyza-vps-registration/fix-pilot-csp.py"])
ROOT=Path('/opt/teyza-history-finance')
LIVE=Path('/opt/teyza-registration-live-services')
STAFF=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
UNITS=Path('/etc/systemd/system')
ROLE='teyza_finance_sync'
SVC='teyza-finance-sync.service'
TIMER='teyza-finance-sync.timer'
SECRET=Path('/opt/teyza-registration-payment/private/paystack-secret')
OLD_REVIEW="'use strict';\n// Isolated real review runtime. Evidence key is a systemd credential, not\n// an environment variable or a file readable by the ordinary staff gateway.\nconst fs=require('node:fs'),path=require('node:path');\nconst {createAdminBridge}=require('./real-business-attestation.cjs');\nconst {createReviewHandler,SOCKET}=require('./public-review-transport.cjs');\nconst {createServer}=require('./real-evidence-gateway.cjs');\nconst DB='postgresql://teyza_real_review@localhost/teyza_staff?host=%2Fvar%2Frun%2Fpostgresql';\nasync function createReviewRuntime({db,key,enabled=false,membershipReady=false,finalReview=null}={}){\n if(!db||!Buffer.isBuffer(key)||key.length!==32)throw Error('Isolated review dependencies required');\n const r=(await db.query(\"SELECT current_user AS role,teyza_registration.real_attestation_queue($1) AS denied\",[Buffer.alloc(32)])).rows[0];\n if(r?.role!=='teyza_real_review'||r.denied?.status!==403)throw Error('Review database role not verified');\n const bridge=createAdminBridge({db,keyForVersion:v=>{if(v!==1)throw Error('Unsupported evidence key');return key;},enabled,membershipReady,finalReview});\n return createReviewHandler({bridge,enabled});\n}\nasync function main(){\n const {Pool}=require('pg');\n const db=new Pool({connectionString:DB,max:2,connectionTimeoutMillis:4000,statement_timeout:8000});\n db.on('error',()=>process.stderr.write('Private review DB interrupted.\\n'));\n let key;\n try{\n  const dir=process.env.CREDENTIALS_DIRECTORY;\n  if(!dir||!path.isAbsolute(dir))throw Error('Evidence credential unavailable');\n  key=fs.readFileSync(path.join(dir,'evidence-key'));\n  // This entry point does not supply the historical reconciliation or final\n  // approval adapter. It cannot be used for complete registration launch.\n  const handle=await createReviewRuntime({db,key,enabled:process.env.TEYZA_PUBLIC_REVIEW_ENABLED==='true'});\n  if(fs.existsSync(SOCKET))throw Error('Unexpected review socket');\n  const s=createServer(handle);\n  s.on('error',()=>{key.fill(0);db.end().finally(()=>process.exit(1));});\n  s.listen(SOCKET,()=>{fs.chmodSync(SOCKET,0o660);process.stdout.write('Isolated review socket; final approval disabled.\\n');});\n  const stop=()=>s.close(()=>{key.fill(0);db.end().finally(()=>process.exit(0));});\n  process.once('SIGTERM',stop);process.once('SIGINT',stop);\n }catch{key?.fill(0);process.stderr.write('Review runtime startup check failed.\\n');await db.end();process.exitCode=1;}\n}\nif(require.main===module)void main();\nmodule.exports={createReviewRuntime};\n"
OLD_TRANSPORT="'use strict';\n// Private Unix-socket transport between the authenticated staff gateway\n// and the isolated database review role. Never expose this via NGINX.\n// Every operation is independently session-checked by the DB review functions.\nconst http=require('node:http');\nconst SOCKET='/run/teyza-public-review/review.sock';\nconst PREFIX='/internal/registration-review/';\nconst ACTIONS=Object.freeze(['attestations','grant','list','view','review','membership-status','final-list','final-decide']);\nconst MAX=14*1024*1024,REQUEST=8192;\nconst tokenValid=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);\nconst object=x=>x&&typeof x==='object'&&!Array.isArray(x);\nconst fail=status=>Object.assign(Error('Secure business review unavailable.'),{status});\nfunction createReviewHandler({bridge,enabled=false}={}){\n if(typeof bridge!=='function')throw Error('Private review bridge required');\n let active=0;\n return async req=>{\n  const deny=status=>({status,body:{error:'Secure business review unavailable.'}});\n  if(req.method==='GET'&&req.url==='/health')return {status:200,body:{schema:1,reviewReady:enabled===true}};\n  if(enabled!==true||typeof req.url!=='string'||!req.url.startsWith(PREFIX))return deny(404);\n  const action=req.url.slice(PREFIX.length),h=req.headers||{};\n  if(!ACTIONS.includes(action))return deny(404);\n  if(req.method!=='POST')return deny(405);\n  if(h.origin!==undefined||h['transfer-encoding']!==undefined)return deny(400);\n  const token=typeof h.authorization==='string'&&h.authorization.startsWith('Bearer ')?h.authorization.slice(7):null;\n  if(!tokenValid(token))return deny(401);\n  if(h['content-type']!=='application/json'||!/^[1-9][0-9]{0,3}$/.test(h['content-length']||''))return deny(400);\n  const len=Number(h['content-length']);\n  if(len>REQUEST)return deny(400);\n  if(active>=2)return deny(429);\n  active++;\n  try{\n   const b=await req.readBytes(len);\n   if(!Buffer.isBuffer(b)||b.length!==len)return deny(400);\n   let input;try{input=JSON.parse(b.toString('utf8'));}catch{return deny(400);}finally{b.fill(0);}\n   if(!object(input))return deny(400);\n   // The staff gateway has already checked role/scope; the protected DB\n   // functions resolve the *actual* reviewer from this original session\n   // token again. No owner/staff identity supplied by the browser is used.\n   const r=await bridge({role:'admin',scope:'full'},token,action,input);\n   if(action==='view'){\n    if(r?.mime!=='image/jpeg'||!Buffer.isBuffer(r.bytes)||r.bytes.length<5||r.bytes.length>10*1024*1024){r?.bytes?.fill?.(0);return deny(503);}\n    try{return {status:200,body:{mime:'image/jpeg',base64:r.bytes.toString('base64')}};}finally{r.bytes.fill(0);}\n   }\n   if(!object(r))return deny(503);\n   return {status:200,body:r};\n  }catch(e){return deny([400,401,403,404,409,429].includes(e?.status)?e.status:503);}\n  finally{active--;}\n };\n}\nfunction makeReviewClient({socketPath=SOCKET,requestImpl=http.request}={}){\n // The path is trusted installation configuration, never an HTTP input.\n if(typeof socketPath!=='string'||!socketPath.startsWith('/')||socketPath.includes('\\0'))throw Error('Private review socket required');\n return async(id,token,action,input)=>{\n  if(id?.role!=='admin'||id.scope!=='full'||!tokenValid(token))throw fail(403);\n  if(!ACTIONS.includes(action)||!object(input))throw fail(400);\n  const body=Buffer.from(JSON.stringify(input));\n  if(body.length>REQUEST)throw fail(400);\n  return new Promise((resolve,reject)=>{\n   const req=requestImpl({socketPath,path:PREFIX+action,method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Content-Length':String(body.length),Connection:'close'}},res=>{\n    let size=0;const chunks=[];\n    res.on('data',c=>{size+=c.length;if(size>MAX){res.destroy();req.destroy();reject(fail(503));return;}chunks.push(c);});\n    res.on('error',()=>reject(fail(503)));\n    res.on('end',()=>{\n     if(res.statusCode!==200){reject(fail([400,401,403,404,409,429].includes(res.statusCode)?res.statusCode:503));return;}\n     if(!/^application\\/json(?:;|$)/i.test(res.headers['content-type']||'')){reject(fail(503));return;}\n     try{\n      const x=JSON.parse(Buffer.concat(chunks,size).toString('utf8'));\n      if(!object(x))throw fail(503);\n      if(action==='view'&&(x.mime!=='image/jpeg'||typeof x.base64!=='string'||x.base64.length>13981016||!/^[A-Za-z0-9+/]+={0,2}$/.test(x.base64)))throw fail(503);\n      resolve(x);\n     }catch{reject(fail(503));}finally{for(const chunk of chunks)chunk.fill(0);}\n    });\n   });\n   req.setTimeout(20000,()=>req.destroy());\n   req.on('error',()=>reject(fail(503)));\n   req.end(body,()=>body.fill(0));\n  });\n };\n}\nmodule.exports={createReviewHandler,makeReviewClient,SOCKET,PREFIX,ACTIONS};\n"
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def read(p,max_size,digest=None):
    s=p.lstat();need(stat.S_ISREG(s.st_mode) and 0<s.st_size<=max_size,'Unexpected private release file')
    fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'rb') as f:b=f.read(max_size+1)
    need(len(b)<=max_size and (digest is None or hashlib.sha256(b).hexdigest()==digest),'Private release checksum mismatch')
    return b
def bundle(p,digest):
    b=read(p,2_000_000,digest)
    with zipfile.ZipFile(io.BytesIO(b)) as z:
        es=z.infolist();fs=[x for x in es if not x.is_dir()]
        dirs={str(d)+'/' for p in FILES for d in Path(p).parents if str(d)!='.'}
        need(len({x.filename for x in es})==len(es) and all(x.filename in dirs and x.file_size==0 for x in es if x.is_dir()),'Unexpected bundle directories')
        need(len(fs)==len(FILES) and {x.filename for x in fs}==FILES and all(x.file_size<250000 and stat.S_IFMT(x.external_attr>>16) in (0,stat.S_IFREG) for x in fs),'Unexpected bundle files')
        return {x.filename:z.read(x) for x in fs}
def helper(t,src,n):
    p=t/n;p.write_bytes(src[P+n]);s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def validate_registry(b):
    x=json.loads(b);keys={'schema','sourceSha256','sourceReadTime','authLookupCompletedAt','totals','ownerIds','emails','subjects','places','subscriptionCodes','accounts'}
    need(isinstance(x,dict) and set(x)==keys and x['schema']==1 and re.fullmatch('[a-f0-9]{64}',x['sourceSha256']) is not None,'Historical registry shape invalid')
    for n in ['ownerIds','emails','subjects','places','subscriptionCodes']:
        v=x[n];need(isinstance(v,list) and len(v)<=25000 and all(isinstance(s,str) and 0<len(s)<=512 and '\x00' not in s for s in v) and len(v)==len(set(v)),'Historical index contract invalid: '+n)
    need(isinstance(x['totals'],dict) and isinstance(x['accounts'],list) and len(x['accounts'])==x['totals'].get('sellerOwners') and len(x['accounts'])<=5000 and len(x['subscriptionCodes'])==x['totals'].get('legacySubscriptionCodes'),'Historical counts not accepted')
    for a in x['accounts']:
        need(isinstance(a,dict) and set(a)=={'uid','name','email','approvalStatus','authMatched','flags','disposition'} and a['uid'] in x['ownerIds'] and isinstance(a['authMatched'],bool) and isinstance(a['flags'],list) and all(isinstance(s,str) and len(s)<=100 for s in a['flags']) and a['disposition'] in ('candidate_for_independent_review','hold_for_reconciliation'),'Historical account projection invalid')
    return x
def norm(b):return b.replace(b'\r\n',b'\n')
def main():
    a=argparse.ArgumentParser();a.add_argument('archive');a.add_argument('--sha256',required=True);a.add_argument('--registry',required=True);a.add_argument('--registry-sha256',required=True);args=a.parse_args()
    need(os.geteuid()==0,'Sudo required')
    archive=Path(args.archive);reg=Path(args.registry)
    folder=reg.parent
    need(folder==archive.parent and folder.is_dir() and not folder.is_symlink() and stat.S_IMODE(folder.stat().st_mode)==0o700 and folder.stat().st_uid==int(os.environ.get('SUDO_UID','-1')),'Protected SSH staging folder required')
    src=bundle(archive,args.sha256);raw=read(reg,2_000_000,args.registry_sha256);registry=validate_registry(raw)
    with tempfile.TemporaryDirectory(prefix='teyza-finance-release-') as tmp:
        t=Path(tmp);d=helper(t,src,'install-registration-live-services.py');p=helper(t,src,'install-publication-and-refunds.py');h=helper(t,src,'fix-pilot-csp.py');admin=helper(t,src,'deploy-admin-verification.py');patch=helper(t,src,'patch-admin-finance.py')
        d.closed(h)
        for u in ['teyza-staff.service','teyza-public-review.service','teyza-payment-reconciliation.timer','teyza-approved-listings.service']:
            need(d.value(['systemctl','is-active',u])=='active','Existing service inactive: '+u)
        # The separate billing service must stay disabled.
        need(d.value(['systemctl','show','teyza-listing-billing.timer','-p','UnitFileState','--value'])=='disabled','Renewal timer is not disabled')
        need(d.value(['systemctl','show','teyza-listing-billing.timer','-p','ActiveState','--value'])=='inactive','Renewal timer is not inactive')
        need(d.value(['systemctl','show','teyza-staff.service','-p','WorkingDirectory','--value'])==str(STAFF),'Unexpected staff installation')
        p.safe_secret(SECRET)
        node=Path(admin.service_node());modules=STAFF/'node_modules'
        need((modules/'pg/package.json').is_file() and re.fullmatch(r'/[A-Za-z0-9_./-]+',str(node)) is not None,'Existing Node runtime unavailable')
        before=h.baseline()
        live_review=LIVE/P/'public-review-runtime.cjs';live_transport=LIVE/P/'public-review-transport.cjs';staff_transport=STAFF/'public-review-transport.cjs'
        gateway=STAFF/'gateway.cjs';app=STAFF/'app-real-review.js';index=STAFF/'index.html'
        files=(live_review,live_transport,staff_transport,gateway,app,index)
        need(all(f.is_file() and not f.is_symlink() for f in files),'Unexpected Admin or review source')
        old={f:f.read_bytes() for f in files}
        expected={live_review:src[P+'public-review-runtime.cjs'],live_transport:src[P+'public-review-transport.cjs'],staff_transport:src[P+'public-review-transport.cjs']}
        already_ui='id="teyza-finance-panel"' in old[index].decode()
        if already_ui:
            need(all(norm(old[f])==norm(b) for f,b in expected.items()) and '/admin/registrations/real/finance' in old[gateway].decode(),'Partial Admin finance deployment; inspect')
            updated={}
        else:
            need(norm(old[live_review])==OLD_REVIEW.encode().replace(b'\r\n',b'\n') and all(norm(old[f])==OLD_TRANSPORT.encode().replace(b'\r\n',b'\n') for f in (live_transport,staff_transport)),'Existing review source differs from accepted baseline')
            g,a,i=patch.patch_admin(old[gateway].decode(),old[app].decode(),old[index].decode(),src[P+'admin-finance-panel.html'].decode(),src[P+'admin-finance-ui.js'].decode())
            updated={**expected,gateway:g.encode(),app:a.encode(),index:i.encode()}
        for n,b in src.items():
            if n.endswith(('.cjs','.js')):
                q=t/Path(n).name;q.write_bytes(b);d.run([node,'--check',q])
        for f,b in updated.items():
            if f.suffix in ('.cjs','.js'):
                q=t/('patch-'+f.name);q.write_bytes(b);d.run([node,'--check',q])
        # Existing DB registry is never overwritten with a new source.
        has=d.sql("SELECT (to_regclass('teyza_registration.legacy_review_registry') IS NOT NULL)::text;")=='true'
        def psql(data):
            return d.run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],data,60)
        if not has:
            need(d.sql("SELECT count(*) FROM teyza_registration.public_listing_billing;")=='0','Existing new billing enrollments require review')
            statement=src[P+'024_history_finance.sql']+('\nINSERT INTO teyza_registration.legacy_review_registry(singleton,source_sha256,data) VALUES(true,\''+registry['sourceSha256']+'\',convert_from(decode(\''+raw.hex()+'\',\'hex\'),\'UTF8\')::jsonb);\n').encode()
            psql(b"BEGIN; SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='40s';\n"+statement+b"\nCOMMIT;")
        else:
            need(d.sql("SELECT source_sha256 FROM teyza_registration.legacy_review_registry WHERE singleton;")==registry['sourceSha256'],'Existing registry uses a different historical source')
            # Verify full exact imported projection without outputting records.
            probe=("SELECT (data=convert_from(decode('"+raw.hex()+"','hex'),'UTF8')::jsonb)::text FROM teyza_registration.legacy_review_registry WHERE singleton;\n").encode()
            need(psql(probe).strip()==b'true','Existing registry projection differs')
        need(d.sql("SELECT count(*) FROM pg_trigger WHERE tgname IN ('guard_live_card_history','guard_final_history','guard_renewal_history') AND tgenabled='O'")=='3','Database duplicate guards not installed')
        need(d.sql("SELECT (NOT coverage_accepted AND NOT source_freeze_accepted)::text FROM teyza_registration.legacy_review_registry WHERE singleton")=='true','Unexpected historical acceptance state')
        print('PRIVATE HISTORICAL REVIEW REGISTRY IMPORTED; SELLER RECORDS='+str(len(registry['accounts'])),flush=True)
        print('DATABASE DUPLICATE-PAYMENT GUARDS: INSTALLED; NEW CHARGES FAIL CLOSED',flush=True)
        # Dedicated least-privilege reporting identity, no access to payment
        # write functions or customer tables. Existing refund role untouched.
        need(d.sql("SELECT (NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolinherit AND NOT rolreplication AND NOT rolbypassrls AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=pg_roles.oid))::text FROM pg_roles WHERE rolname='teyza_finance_sync'")=='true','Unexpected finance DB role')
        need(d.sql("SELECT (NOT has_function_privilege('teyza_finance_sync','teyza_registration.card_begin(text,text,text,text,uuid,text,text,boolean,boolean,boolean)','EXECUTE') AND NOT has_table_privilege('teyza_finance_sync','teyza_registration.legacy_review_registry','SELECT,INSERT,UPDATE,DELETE'))::text;")=='true','Finance role isolation not accepted')
        try:usr=pwd.getpwnam(ROLE)
        except KeyError:
            d.run(['useradd','--system','--user-group','--no-create-home','--shell','/usr/sbin/nologin',ROLE]);usr=pwd.getpwnam(ROLE)
        need(usr.pw_uid!=0 and usr.pw_shell=='/usr/sbin/nologin','Unexpected finance operating system identity')
        d.sql('GRANT CONNECT ON DATABASE teyza_staff TO teyza_finance_sync; ALTER ROLE teyza_finance_sync LOGIN;')
        need(d.value(['runuser','-u',ROLE,'--','psql','-X','-w','-qAt','-h','/var/run/postgresql','-U',ROLE,'-d','teyza_staff','-c','SELECT current_user'])==ROLE,'Finance peer login failed')
        print('FINANCE DATABASE PEER LOGIN: VERIFIED',flush=True)
        extra='LoadCredential=paystack-secret:'+str(SECRET)+'\n'
        service=p.unit(ROLE,ROOT,node,modules,'finance-provider-sync.cjs',extra,True).encode()
        timer=('[Unit]\nDescription=Teyza read-only Paystack finance refresh\n[Timer]\nOnBootSec=3min\nOnUnitInactiveSec=15min\nAccuracySec=30s\nUnit='+SVC+'\n[Install]\nWantedBy=timers.target\n').encode()
        new={ROOT/'finance-provider-sync.cjs':src[P+'finance-provider-sync.cjs'],UNITS/SVC:service,UNITS/TIMER:timer}
        if not ROOT.exists():ROOT.mkdir(mode=0o755)
        need(ROOT.is_dir() and not ROOT.is_symlink() and ROOT.stat().st_uid==0 and not ROOT.stat().st_mode&0o022,'Finance directory not trusted')
        for f,b in new.items():
            if f.exists():
                need(f.is_file() and not f.is_symlink() and f.stat().st_uid==0 and f.read_bytes()==b,'Existing finance artifact differs: '+f.name)
            else:d.file_write(f,b)
        d.run(['systemd-analyze','verify',UNITS/SVC,UNITS/TIMER],timeout=60)
        d.run(['systemctl','daemon-reload'])
        # Reporting may be unavailable without preventing the Admin history
        # registry from being accessible. Never display made-up zero revenue.
        sync_ok=True
        try:
            d.run(['systemctl','start',SVC],timeout=440)
            need(d.sql("SELECT (observed_at>clock_timestamp()-interval '10 minutes')::text FROM teyza_registration.finance_provider_snapshot WHERE singleton")=='true','Finance snapshot not refreshed')
        except (RuntimeError,subprocess.SubprocessError):
            sync_ok=False
            print('PAYSTACK FINANCE READ: UNAVAILABLE; ADMIN WILL SHOW UNAVAILABLE OR LAST OBSERVED DATA',flush=True)
        d.run(['systemctl','enable','--now',TIMER])
        if updated:
            backup=Path(tempfile.mkdtemp(prefix='teyza-history-finance-backup-',dir='/root'));backup.chmod(0o700)
            meta={f:f.stat() for f in updated}
            for i,f in enumerate(updated): (backup/(str(i)+'-'+f.name)).write_bytes(old[f])
            print('ADMIN / REVIEW ROLLBACK BACKUP:',backup,flush=True)
            try:
                need(all(f.read_bytes()==old[f] for f in updated),'Admin files changed during installation')
                for f,b in updated.items():admin.atom(f,b,meta[f])
                d.run(['systemctl','restart','teyza-public-review.service'],timeout=45)
                d.wait_service(lambda:d.curl_json('http://localhost/health',d.SOCKET_REVIEW)[1].get('reviewReady') is True)
                d.run(['systemctl','restart','teyza-staff.service'],timeout=45);admin.wait_health()
                need(admin.curl_status('/admin/staff-v72-real-review.js')==200 and admin.curl_status('/admin/registrations/real/finance',True)==401,'Admin finance route acceptance failed')
                d.closed(h);need(h.baseline()==before,'Protected baseline changed')
            except Exception:
                for f in updated:admin.atom(f,old[f],meta[f])
                d.run(['systemctl','restart','teyza-public-review.service']);d.run(['systemctl','restart','teyza-staff.service']);admin.wait_health()
                print('ADMIN PATCH RESTORED; PRIVATE REGISTRY AND PAYMENT GUARDS RETAINED',flush=True)
                raise
        else:
            need(admin.curl_status('/admin/registrations/real/finance',True)==401,'Admin finance access guard not verified')
        d.closed(h)
        print('ADMIN SUBSCRIPTIONS & REVENUE: DEPLOYED; ADMIN SESSION REQUIRED',flush=True)
        if sync_ok:
            print('LIVE PAYSTACK FINANCE SNAPSHOT: VERIFIED',flush=True)
        print('FINANCE REFRESH TIMER: ACTIVE; NO PAYMENT MUTATIONS',flush=True)
        print('LEGACY PAYSTACK SUBSCRIPTIONS UNCHANGED; HISTORICAL ACCOUNT REVIEW REQUIRED',flush=True)
        print('PUBLIC REGISTRATION / R99 RENEWAL ACTIVATION: STILL CLOSED; NO GOOGLE BILLING CHANGES',flush=True)
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError,zipfile.BadZipFile) as e:raise SystemExit(str(e) if type(e) is RuntimeError else type(e).__name__)
