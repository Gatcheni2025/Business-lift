#!/usr/bin/env python3
"""Install independent native free-listing Admin review; no public launch or payment."""
import argparse, hashlib, json, os, re, stat, subprocess, tempfile, time
from pathlib import Path
ROOT='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
P='services/teyza-vps-registration/'
A=P+'agent-assist/'
STAFF='teyza-staff.service'
REVIEW='teyza-public-review.service'
R=Path('/opt/teyza-registration-live-services')/P.rstrip('/')
UI=Path('/opt/teyza-staff-v72-email-411566186bb8da63/app-real-review.js')
BACKEND=R/'public-final-review.cjs'
HELPER=R/'agent-assist/native-final-review-policy.cjs'
SIG='teyza_registration.native_free_admin_history(bytea,uuid,integer,text,text,boolean)'
PINS={'services/teyza-vps-registration/agent-assist/native-final-review-policy.cjs': '0ad92cadcb567ca879583e5033300537d9811a5be5ca2e07549d87fcc64e5ff0', 'services/teyza-vps-registration/agent-assist/native-final-review-policy.test.cjs': 'b60597e5fc8b11d0a00006453cc2476a7b08c318a00e1f7e764ac99e3e837579', 'services/teyza-vps-registration/agent-assist/native-free-admin-history.sql': 'c88bf4fec71d57a569bfc6eadc9163f411f03d1456eb178b5de8d10f0b60b193'}
PATCHES={'app-real-review.js': [("    const canStart=row.state==='pending_review'&&['pending_review','evidence_accepted'].includes(row.evidenceState);\n    const summary=[matchingEvidence?.details?.verifiedEmail,row.province,row.mode==='voucher'?'12 months free':row.mode,row.state==='pending_review'?(ready?'Ready for final verification and approval':'Verification required before approval'):row.state.replaceAll('_',' ')].filter(Boolean).join(' · ');\n    const received=typeof row.submittedAt==='string'&&!Number.isNaN(Date.parse(row.submittedAt))?new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Johannesburg'}).format(new Date(row.submittedAt)):'Not available';\n", "    const canStart=row.state==='pending_review'&&['pending_review','evidence_accepted'].includes(row.evidenceState);\n    const summary=[matchingEvidence?.details?.verifiedEmail,row.province,row.mode==='agent_free'?'Free agent listing':row.mode==='voucher'?'12 months free':row.mode,row.state==='pending_review'?(ready?'Ready for final verification and approval':'Verification required before approval'):row.state.replaceAll('_',' ')].filter(Boolean).join(' · ');\n    const received=typeof row.submittedAt==='string'&&!Number.isNaN(Date.parse(row.submittedAt))?new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Johannesburg'}).format(new Date(row.submittedAt)):'Not available';\n"), ("     el('h4','Requested Teyza services',parent);\n     for(const key of requested)if(Object.hasOwn(names,key))el('p',names[key]+(key==='teyza:listing'?' — '+(row.mode==='voucher'?'12 months free':'listing membership'):' — interest only; separate activation required'),parent);\n     el('p','No selling or advertising charges are authorised by this application.',parent);\n", "     el('h4','Requested Teyza services',parent);\n     for(const key of requested)if(Object.hasOwn(names,key))el('p',names[key]+(key==='teyza:listing'?' — '+(row.mode==='agent_free'?'Free listing — R0/month':row.mode==='voucher'?'12 months free':'listing membership'):' — interest only; separate activation required'),parent);\n     el('p','No selling or advertising charges are authorised by this application.',parent);\n"), ("    const guide=wizard(card,['Identity and contact','Owner selfie','Business premises','Legal document','Location and ownership','Membership','Final approval']);\n    const groups=[realFinalChecks.slice(0,2),realFinalChecks.slice(2,3),realFinalChecks.slice(3,4),realFinalChecks.slice(4,5),realFinalChecks.slice(5,8),realFinalChecks.slice(8)],c={},opened=new Set();\n    const prior=valid(evidence)?evidence.value.items.find(x=>x.id===row.id&&x.state==='evidence_accepted'):null,d=prior?.details;\n", "    const guide=wizard(card,['Identity and contact','Owner selfie','Business premises','Legal document','Location and ownership','Membership','Final approval']);\n    const finalChecks=row.mode==='agent_free'?realFinalChecks.map(([key,label])=>key==='billing'?['freeListing','Free listing: no card, membership fee or payment required']: [key,label]):realFinalChecks;\n    const groups=[finalChecks.slice(0,2),finalChecks.slice(2,3),finalChecks.slice(3,4),finalChecks.slice(4,5),finalChecks.slice(5,8),finalChecks.slice(8)],c={},opened=new Set();\n    const prior=valid(evidence)?evidence.value.items.find(x=>x.id===row.id&&x.state==='evidence_accepted'):null,d=prior?.details;\n"), ("    if(d?.location?.mapPublicationPending===true)el('p','Saved address verified by Admin. Map placement and paid listing charges remain pending until location and directory verification is completed.',guide.panels[4]);\n    el('p',row.mode==='voucher'?'12 months free listing — reserved welcome or NBC voucher.':row.mode==='card'?'Card membership: verify the required completed card verification and refund.':'Verify the recorded membership selection.',guide.panels[5]);\n    showRequestedServices(guide.panels[5]);\n", "    if(d?.location?.mapPublicationPending===true)el('p','Saved address verified by Admin. Map placement and paid listing charges remain pending until location and directory verification is completed.',guide.panels[4]);\n    el('p',row.mode==='agent_free'?'Free listing: no payment or card required. Selling at R99/month is optional after approval.':row.mode==='voucher'?'12 months free listing — reserved welcome or NBC voucher.':row.mode==='card'?'Card membership: verify the required completed card verification and refund.':'Verify the recorded membership selection.',guide.panels[5]);\n    showRequestedServices(guide.panels[5]);\n"), ("    const decision=guide.panels[6],feedback=localNotice(decision);\n    const history=row.historyReview,migration=history?.state==='migration_ready';\n    const normal=['new','pending_continuation'].includes(history?.state);\n    let confirmMigration=null,migrationNote=null;\n    if(!normal){\n     const panel=el('section',undefined,decision);panel.className='panel';\n", "    const decision=guide.panels[6],feedback=localNotice(decision);\n    const history=row.historyReview,migration=row.mode!=='agent_free'&&history?.state==='migration_ready';\n    const nativeFree=row.mode==='agent_free';\n    const normal=nativeFree||['new','pending_continuation'].includes(history?.state);\n    let confirmMigration=null,migrationNote=null,nativeNote=null,nativeConfirm=null;\n    if(nativeFree){\n     el('p','Independently review the historical owner and business records before confirming a new free listing. If any prior account or billing match is found, stop and request assisted review. The server also checks the accepted historical inventory.',decision);\n     nativeConfirm=checks([['history','I independently checked the historical identity and business records and found no existing owner or business requiring reconciliation.']],decision).history;\n     const label=el('label','Private history review note (required, 20–500 characters)',decision);nativeNote=el('textarea',undefined,label);nativeNote.maxLength=500;nativeNote.rows=4;\n     guide.require(6,()=>[...(!nativeConfirm.checked?['Confirm independent historical review']:[]),...(nativeNote.value.trim().length<20?['Record the history review findings']:[])]);\n     nativeConfirm.addEventListener('change',guide.sync);nativeNote.addEventListener('input',guide.sync);\n    }else if(!normal){\n     const panel=el('section',undefined,decision);panel.className='panel';\n"), ("     if(!window.confirm('Approve this business application?'))return;\n     const payload={id:row.id,revision:row.revision,decision:'approve',checks:values(c),reason:migration?migrationNote.value.trim().replace(/\\s+/g,' '):'All required business verification checks confirmed by Admin.'};\n     if(migration)payload.migrationConfirmed=true;\n", "     if(!window.confirm('Approve this business application?'))return;\n     const payload={id:row.id,revision:row.revision,decision:'approve',checks:values(c),reason:nativeFree?nativeNote.value.trim().replace(/\\s+/g,' '):migration?migrationNote.value.trim().replace(/\\s+/g,' '):'All required business verification checks confirmed by Admin.'};\n     if(migration)payload.migrationConfirmed=true;\n")], 'public-final-review.cjs': [("const P=require('./registration-policy.cjs');\nconst fail=status=>Object.assign(Error('Final registration review unavailable'),{status});\n", "const P=require('./registration-policy.cjs');\nconst {reviewChecksForMode,assertNativeHistory}=require('./agent-assist/native-final-review-policy.cjs');\nconst fail=status=>Object.assign(Error('Final registration review unavailable'),{status});\n"), ("const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));\nfunction createFinalReview({db,checkHistoricalRegistration,fetchImpl=globalThis.fetch,enabled=false}={}){\n if(!db||typeof checkHistoricalRegistration!=='function')throw Error('Final review dependencies required');\n", "const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));\nfunction createFinalReview({db,checkHistoricalRegistration,checkNativeHistory=null,fetchImpl=globalThis.fetch,enabled=false}={}){\n if(!db||typeof checkHistoricalRegistration!=='function')throw Error('Final review dependencies required');\n"), ("  if(Object.hasOwn(input,'migrationConfirmed')&&(!migration||!approve||input.reason.trim().length<12))throw fail(400);\n  if(approve&&(!exact(input.checks,P.REVIEW_CHECKS)||P.REVIEW_CHECKS.some(k=>input.checks[k]!==true)))throw fail(400);\n  if(!approve&&!exact(input.checks,[]))throw fail(400);\n", "  if(Object.hasOwn(input,'migrationConfirmed')&&(!migration||!approve||input.reason.trim().length<12))throw fail(400);\n  if(approve&&!['card','agent_free'].some(mode=>{const keys=reviewChecksForMode(mode,P.REVIEW_CHECKS);return exact(input.checks,keys)&&keys.every(k=>input.checks[k]===true);}))throw fail(400);\n  if(!approve&&!exact(input.checks,[]))throw fail(400);\n"), ("   if(ctx?.id!==input.id||ctx.revision!==input.revision||ctx.evidenceReviewerMatches!==true||typeof ctx.snapshotHash!=='string'||!/^[a-f0-9]{64}$/.test(ctx.snapshotHash))throw fail(409);\n   const h=await checkHistoricalRegistration({firebaseUid:ctx.firebaseUid,providerId:ctx.provider,providerSubject:ctx.providerSubject,email:ctx.verifiedEmail,placeId:ctx.placeId});\n   // The legacy record remains a historical match. Only the database can\n", "   if(ctx?.id!==input.id||ctx.revision!==input.revision||ctx.evidenceReviewerMatches!==true||typeof ctx.snapshotHash!=='string'||!/^[a-f0-9]{64}$/.test(ctx.snapshotHash))throw fail(409);\n   const required=reviewChecksForMode(ctx.mode,P.REVIEW_CHECKS);\n   if(!exact(input.checks,required)||required.some(k=>input.checks[k]!==true))throw fail(400);\n   const native=ctx.mode==='agent_free';\n   if(native&&migration)throw fail(409);\n   const nativeHistory=checkNativeHistory??(x=>query('SELECT teyza_registration.native_free_admin_history($1,$2::uuid,$3,$4,$5,$6) AS response',[x.tokenHash,x.intakeId,x.revision,x.snapshotHash,x.note,x.confirm]));\n   const h=native?await assertNativeHistory({ctx,checkNativeHistory:nativeHistory,tokenHash:digest,note:input.reason}):\n    await checkHistoricalRegistration({firebaseUid:ctx.firebaseUid,providerId:ctx.provider,providerSubject:ctx.providerSubject,email:ctx.verifiedEmail,placeId:ctx.placeId});\n   // The legacy record remains a historical match. Only the database can\n"), ("   if(addressOnly){\n    if(ctx.claimKind!=='new'||ctx.placeId!==null||!['card','voucher'].includes(ctx.mode))throw fail(409);\n   }else{\n", "   if(addressOnly){\n    if(ctx.claimKind!=='new'||ctx.placeId!==null||!['card','voucher','agent_free'].includes(ctx.mode))throw fail(409);\n   }else{\n")]}
BASE={str(UI):'fa8bcc85d655415beb22fad86008a2e7afa3861b',str(BACKEND):'d2f590bba2f5ac00760f7f777e558e6124828ffb'}
def need(v,m):
    if not v:raise RuntimeError(m)
def run(args,data=None,timeout=90):
    p=subprocess.run([str(x) for x in args],input=data,capture_output=True,timeout=timeout)
    need(p.returncode==0,str(args[0])+' failed ('+str(p.returncode)+')')
    return p.stdout
def sql(q):
    p=subprocess.run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=terse','-d','teyza_staff','-f','-'],input=q.encode(),capture_output=True,timeout=90)
    if p.returncode:
        # Only the terse primary error for these fixed DDL and anonymous denial fixtures.
        for line in p.stderr.decode(errors='replace').splitlines():
            if 'ERROR:' in line:
                print('PostgreSQL preflight: '+line[:240],flush=True)
                break
        raise RuntimeError('PostgreSQL transaction failed ('+str(p.returncode)+')')
    return p.stdout.decode().strip()
def prop(s,k):return run(['systemctl','show',s,'-p',k,'--value']).decode().strip()
def blob(b):return hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()
def mode(p):
    s=p.lstat();need(stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1 and p.resolve()==p and not s.st_mode&0o022,'Unexpected protection: '+p.name);return stat.S_IMODE(s.st_mode)
def atom(p,b,m):
    # Preserve the existing service-specific group on replaced files.
    gid=p.stat().st_gid if p.exists() else 0
    fd,t=tempfile.mkstemp(dir=p.parent,prefix='.teyza-admin-')
    try:
        with os.fdopen(fd,'wb') as out:
            out.write(b);out.flush();os.fchown(out.fileno(),0,gid);os.fchmod(out.fileno(),m);os.fsync(out.fileno())
        os.replace(t,p)
    finally:
        if os.path.exists(t):os.unlink(t)
def get(ref):
    out={}
    for k,h in PINS.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','45',ROOT+ref+'/'+k])
        need(hashlib.sha256(b).hexdigest()==h,'Pinned source differs: '+k);out[k]=b
    return out
def closed():
    for service in (STAFF,REVIEW):
        need(prop(service,'ActiveState')=='active','Service inactive: '+service)
    need(prop(STAFF,'WorkingDirectory')==str(UI.parent),'Staff runtime differs')
    url='https://teyza.co.za/api/registration/v1/agent-native/readiness'
    x=json.loads(run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-fsS','--max-time','15',url]))
    need(x.get('enabled') is False and x.get('ownerLoginEnabled') is False and x.get('pilotEnabled') is False,'Expected closed registration')
def service_user(service):
    user=prop(service,'User')
    need(re.fullmatch(r'[a-z_][a-z0-9_-]*',user) and user!='root','Unexpected service account: '+service)
    return user
def check_module_as_service():
    # A syntax check as root does not prove the restricted user can import code.
    user=service_user(REVIEW)
    js="try{const m=require(process.argv[1]);if(typeof m.createFinalReview!=='function')throw Error();process.stdout.write('MODULE_LOAD_OK')}catch(e){process.stdout.write('MODULE_LOAD_FAILED:'+(['EACCES','MODULE_NOT_FOUND','ERR_ACCESS_DENIED'].includes(e.code)?e.code:'OTHER'));process.exitCode=1}"
    p=subprocess.run(['runuser','-u',user,'--','/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node','-e',js,str(BACKEND)],cwd='/',capture_output=True,timeout=15)
    code=p.stdout.decode(errors='replace').strip()
    need(p.returncode==0 and code=='MODULE_LOAD_OK','Restricted review module load failed: '+(code if code in ('MODULE_LOAD_FAILED:EACCES','MODULE_LOAD_FAILED:MODULE_NOT_FOUND','MODULE_LOAD_FAILED:ERR_ACCESS_DENIED') else 'OTHER'))
def stable_services():
    # Wait for startup, not just systemctl start's acknowledgement, and fail
    # if a service enters a restart loop.
    deadline=time.monotonic()+25
    good=0
    while time.monotonic()<deadline:
        states=[prop(service,'ActiveState') for service in (STAFF,REVIEW)]
        if all(v=='active' for v in states):
            good+=1
            if good>=5:return
        else:good=0
        if 'failed' in states:break
        time.sleep(1)
    raise RuntimeError('Service startup not stable: '+', '.join(service+'='+prop(service,'ActiveState')+'/'+prop(service,'SubState') for service in (STAFF,REVIEW)))
def plan(src):
    old={};new={}
    for p in (UI,BACKEND):
        m=mode(p);b=p.read_bytes();actual=blob(b)
        need(actual==BASE[str(p)],'Existing '+p.name+' source differs: '+actual)
        old[p]=(b,m)
        s=b.decode();crlf='\r\n' in s;s=s.replace('\r\n','\n')
        for prior,updated in PATCHES[p.name]:
            need(s.count(prior)==1,'Exact patch anchor differs: '+p.name)
            s=s.replace(prior,updated,1)
        new[p]=((s.replace('\n','\r\n') if crlf else s).encode(),m)
    need(not HELPER.exists() and not HELPER.is_symlink(),'Existing history helper')
    need(HELPER.parent.resolve()==HELPER.parent and R.is_dir() and R.resolve()==R,'Unexpected isolated review path')
    if HELPER.parent.exists():
        need(HELPER.parent.is_dir() and HELPER.parent.stat().st_uid==0 and not HELPER.parent.stat().st_mode&0o022,'Unsafe review helper directory')
        run(['runuser','-u',service_user(REVIEW),'--','test','-x',str(HELPER.parent)])
    new[HELPER]=(src[A+'native-final-review-policy.cjs'],0o644)
    return old,new
def check_sql(src,apply=False):
    raw=src[A+'native-free-admin-history.sql'].decode()
    need(raw.count('COMMIT;')==1 and raw.rstrip().endswith('COMMIT;'),'Unexpected migration')
    sql(raw if apply else raw.replace('COMMIT;','ROLLBACK;'))
def verified():
    closed()
    need(sql("SELECT has_function_privilege('teyza_real_review','"+SIG+"','EXECUTE') AND NOT has_function_privilege('teyza_agent_native','"+SIG+"','EXECUTE') AND NOT has_function_privilege('teyza_staff_app','"+SIG+"','EXECUTE');")=='t','Admin-only role check failed')
    need(sql("BEGIN; SET LOCAL ROLE teyza_real_review; SELECT teyza_registration.native_free_admin_history(decode(repeat('00',32),'hex'),NULL,1,repeat('a',64),'Unauthenticated review denial fixture',true)->>'status'; ROLLBACK;")=='403','Unauthenticated Admin review not denied')
def main():
    os.umask(0o077);p=argparse.ArgumentParser();p.add_argument('mode',choices=('preflight','install','verify'));p.add_argument('--ref',required=True);a=p.parse_args()
    need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and pinned ref required')
    src=get(a.ref)
    if a.mode=='verify':
        verified()
        need(HELPER.read_bytes()==src[A+'native-final-review-policy.cjs'],'History helper differs')
        for path in (UI,BACKEND):
            need('native_free_admin_history' in path.read_text() if path==BACKEND else 'nativeFree' in path.read_text(),'Admin review source not patched')
        print('NATIVE_FREE_ADMIN_HISTORY_INSTALLED; NO_APPROVAL_PAYMENT_OR_PUBLIC_RELEASE');return
    closed();old,new=plan(src)
    node='/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node'
    with tempfile.TemporaryDirectory() as d:
        d=Path(d)
        for path,(b,_) in new.items():
            f=d/path.name;f.write_bytes(b);run([node,'--check',f])
        t=d/'native-final-review-policy.test.cjs';t.write_bytes(src[A+'native-final-review-policy.test.cjs']);run([node,'--test',t])
    check_sql(src);print('PASS: exact installed Admin sources, independent native history fixtures and SQL rollback',flush=True)
    if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
    backup=Path(tempfile.mkdtemp(prefix='teyza-free-admin-history-125-',dir='/root'))
    for i,(path,(b,m)) in enumerate(old.items()):(backup/str(i)).write_bytes(b)
    (backup/'manifest.json').write_text(json.dumps([{'path':str(p),'mode':m,'copy':str(i)} for i,(p,(_,m)) in enumerate(old.items())]))
    print('Private rollback backup:',backup,flush=True)
    need(all(p.read_bytes()==b for p,(b,_) in old.items()),'Concurrent source change')
    committed=False;created_dir=False
    try:
        check_sql(src,True);committed=True
        for service in (STAFF,REVIEW):run(['systemctl','stop',service])
        if not HELPER.parent.exists():
            HELPER.parent.mkdir(mode=0o755);created_dir=True
            # umask 077 otherwise makes this code-only directory root-only.
            HELPER.parent.chmod(0o755)
        for path,(b,m) in new.items():atom(path,b,m)
        check_module_as_service()
        for service in (REVIEW,STAFF):run(['systemctl','start',service])
        stable_services();verified()
        need(all(p.read_bytes()==b for p,(b,_) in new.items()),'Installed source differs')
    except Exception:
        try:
            for service in (STAFF,REVIEW):run(['systemctl','stop',service])
            for path,(b,m) in old.items():atom(path,b,m)
            HELPER.unlink(missing_ok=True)
            if created_dir:HELPER.parent.rmdir()
            if committed:sql('DROP FUNCTION '+SIG+';')
            for service in (REVIEW,STAFF):run(['systemctl','start',service])
            stable_services()
            print('PREVIOUS_ADMIN_SOURCE_RESTORED; BOTH_SERVICES_ACTIVE',flush=True)
        except Exception:print('ROLLBACK_REVIEW_REQUIRED',flush=True)
        raise
    print('NATIVE_FREE_ADMIN_HISTORY_INSTALLED; NO_APPROVAL_PAYMENT_OR_PUBLIC_RELEASE')
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__));raise SystemExit(1)
