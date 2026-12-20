#!/usr/bin/env python3
"""Connect the existing Admin dashboard to the verified native agent directory.
No account is created and no invitation is sent during installation.
"""
import argparse, hashlib, os, re, shutil, stat, subprocess, sys, tempfile, time
from html.parser import HTMLParser
from pathlib import Path

STAFF=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
SERVICE='teyza-staff.service'
ROLE='teyza_staff_app'
SCRIPT='/admin/staff-business-review-110.js'
MARK='// TEYZA_NATIVE_AGENT_ADMIN_UI_125'
BASE_SHA256='0f4b0f009f8547db5a981492512bbbff711a0154ffa8a6656faaf87d8bed2c65'
BASE_BYTES=277550
def require(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,timeout=60):
    p=subprocess.run(args,capture_output=True,timeout=timeout)
    require(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def out(args):return run(args).decode().strip()
def prop(key):return out(['systemctl','show','--no-pager',SERVICE,'-p',key,'--value'])
def protected(p):
    st=p.lstat()
    require(stat.S_ISREG(st.st_mode) and not p.is_symlink() and st.st_uid==0 and not st.st_mode&0o022,'Unsafe source: '+p.name)
def atom(p,data,mode):
    fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.'+p.name+'.')
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.chown(tmp,0,0);os.chmod(tmp,mode);os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
class Index(HTMLParser):
    def __init__(self):super().__init__();self.scripts=[];self.ids=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='script' and a.get('src'):self.scripts.append(a['src'])
        if a.get('id'):self.ids.append(a['id'])
def active_asset():
    require(prop('WorkingDirectory')==str(STAFF) and prop('User')==ROLE and prop('Group')==ROLE,'Admin service binding differs')
    require(STAFF.resolve()==STAFF and STAFF.stat().st_uid==0 and not STAFF.stat().st_mode&0o022,'Unsafe Admin directory')
    index=STAFF/'index.html';gateway=STAFF/'gateway.cjs'
    protected(index);protected(gateway)
    parser=Index();parser.feed(index.read_text())
    require(parser.scripts==[SCRIPT] and all(parser.ids.count(x)==1 for x in ('overview','workspace','nav','heading')) and 'native-agent-125' not in parser.ids,'Active Admin HTML differs')
    raw=gateway.read_text()
    require(raw.count("'/admin/agent-management/agent-invite'")==1 and "require('./agent-native-125/admin-native-route.cjs')" in raw,'Verified native Admin route missing')
    matches=re.findall(r"['\"]"+re.escape(SCRIPT)+r"['\"]\s*:\s*\[\s*['\"]([a-zA-Z0-9_.-]+\.js)['\"]",raw)
    require(len(matches)==1,'Active Admin asset mapping differs')
    p=STAFF/matches[0];protected(p);return p
def single(src,old,new):
    require(src.count(old)==1,'Admin source anchor differs: '+old[:65])
    return src.replace(old,new,1)
def patch(src):
    require(MARK not in src and 'nativeAgent125' not in src and 'native-agent-125' not in src,'Existing UI patch or name collision')
    for anchor in ("async function api(route,data,authToken=token){","function reset(message=''){","function show(panel,title){","function buildNav(){const admin=identity.role==='admin'&&identity.scope==='full';const entries=admin?[['overview','Dashboard'],","$('workspace').hidden=false;buildNav();","generation++;token=null;identity=null;"):
        require(src.count(anchor)==1,'Admin session anchor differs: '+anchor[:65])
    # Match only the existing show() section list (not another loop).
    loop=re.findall(r"for\(const id of \[('overview',[^\]\r\n]+)\]\)\$\(id\)\.hidden=id!==panel;",src)
    require(len(loop)==1,'Admin panel list differs')
    old="for(const id of ["+loop[0]+"])$(id).hidden=id!==panel;"
    src=single(src,old,"for(const id of ["+loop[0]+",'native-agent-125'])$(id).hidden=id!==panel;")
    src=single(src,"function show(panel,title){","function show(panel,title){nativeAgent125Close();nativeAgent125Ensure();")
    src=single(src,"$('heading').textContent=title;","$('heading').textContent=title;if(panel==='native-agent-125')nativeAgent125Open();")
    src=single(src,"function reset(message=''){","function reset(message=''){nativeAgent125Close();")
    src=single(src,"const entries=admin?[['overview','Dashboard'],","const entries=admin?[['overview','Dashboard'],['native-agent-125','Agents'],")
    src=single(src,"b.prepend(navIcon(panel));","b.prepend(navIcon(panel==='native-agent-125'?'roster':panel));")
    require("show(panel,title);" in src,'Admin navigation handler differs')
    return src.rstrip()+"\n"+UI+"\n"
def web_status():
    return out(['curl','--disable','--noproxy','*','--resolve','admin.teyza.co.za:443:127.0.0.1','-sS','--max-time','8','-o','/dev/null','-w','%{http_code}','https://admin.teyza.co.za/admin/'])
def direct():
    pid=prop('MainPID');require(pid.isdigit() and int(pid)>1,'Admin service PID missing')
    marker=re.compile(r'pid='+re.escape(pid)+r'(?:,|\))');choices=[]
    for line in out(['ss','-H','-lntp']).splitlines():
        if marker.search(line):
            address=line.split()[3]
            if re.fullmatch(r'127\.0\.0\.1:[0-9]{1,5}',address):choices.append(([], 'http://'+address))
    for line in out(['ss','-H','-lxnp']).splitlines():
        if marker.search(line):
            address=line.split()[4]
            if re.fullmatch(r'/run/teyza[-A-Za-z0-9_./]+',address) and Path(address).is_socket():choices.append((['--unix-socket',address],'http://localhost'))
    require(len(choices)==1,'Admin direct listener not unique')
    return choices[0]
def direct_get(path):
    args,base=direct()
    return run(['curl','--disable','--noproxy','*','-sS','--max-time','10','--max-filesize','3000000','-H','Host: admin.teyza.co.za',*args,'-w','\n%{http_code}',base+path]).rsplit(b'\n',1)
def denial():
    args,base=direct()
    for action in ('agent-list','agent-create','agent-invite'):
        code=out(['curl','--disable','--noproxy','*','-sS','--max-time','8','-o','/dev/null','-w','%{http_code}','-H','Host: admin.teyza.co.za','-H','Content-Type: application/json','-H','X-Teyza-Admin: 1','--data','{}',*args,base+'/admin/agent-management/'+action])
        require(code in ('401','403'),'Unauthenticated Admin route did not deny')
def node():
    p=Path(os.readlink('/proc/'+prop('MainPID')+'/exe'));require(p.is_file() and p.name in ('node','nodejs'),'Node runtime not found');return str(p)
def check_source(data):
    with tempfile.TemporaryDirectory(prefix='teyza-admin-agent-ui-check-') as folder:
        p=Path(folder)/'check.js';p.write_bytes(data);run([node(),'--check',str(p)])
def base_ok(data):
    return len(data)==BASE_BYTES and hashlib.sha256(data).hexdigest()==BASE_SHA256
def gate():
    # The live device gate deliberately denies unauthorised static asset
    # requests. Do not forge proxy credentials to fetch the protected asset.
    body,code=direct_get(SCRIPT)
    require(code==b'403','Admin static device gate did not deny')
    return body

WEB_FILES={'agent-native-owner.html': ('agent-pilot-owner-review-v5.html', 'e171c928e42f79b580fe69337bdea03a938a7e54', 'f6d54e948138c96030ed6efb75a0cf125a77efac'), 'js/agent-native-pilot-owner-evidence-v2.mjs': ('js/agent-native-release-owner-v1.mjs', 'ab5ce78863fb3084b15e769c521292d8706c3a65', '025a559c903262e424b0ed84bc52e6da42385c00'), 'js/agent-native-evidence-capture.mjs': ('js/agent-native-evidence-capture.mjs', '7170606fcf1c19976c1e8b583eb289e1718afb6b', 'dc82c1347f625eefb06a40a0d88060eff8d8453d'), 'assets/agent-registration.css': ('assets/agent-registration.css', '806f1a0531a8164a1f6512be6e8e263cc25a80e7', '3e7d8224bc1c8ee2cfa4eaafc832725e31cfc1c4')}
ADMIN_PATCHES=[("    const canStart=row.state==='pending_review'&&['pending_review','evidence_accepted'].includes(row.evidenceState);\n    const summary=[matchingEvidence?.details?.verifiedEmail,row.province,row.mode==='voucher'?'12 months free':row.mode,row.state==='pending_review'?(ready?'Ready for final verification and approval':'Verification required before approval'):row.state.replaceAll('_',' ')].filter(Boolean).join(' · ');\n    const received=typeof row.submittedAt==='string'&&!Number.isNaN(Date.parse(row.submittedAt))?new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Johannesburg'}).format(new Date(row.submittedAt)):'Not available';\n", "    const canStart=row.state==='pending_review'&&['pending_review','evidence_accepted'].includes(row.evidenceState);\n    const summary=[matchingEvidence?.details?.verifiedEmail,row.province,row.mode==='agent_free'?'Free agent listing':row.mode==='voucher'?'12 months free':row.mode,row.state==='pending_review'?(ready?'Ready for final verification and approval':'Verification required before approval'):row.state.replaceAll('_',' ')].filter(Boolean).join(' · ');\n    const received=typeof row.submittedAt==='string'&&!Number.isNaN(Date.parse(row.submittedAt))?new Intl.DateTimeFormat('en-ZA',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Johannesburg'}).format(new Date(row.submittedAt)):'Not available';\n"), ("     el('h4','Requested Teyza services',parent);\n     for(const key of requested)if(Object.hasOwn(names,key))el('p',names[key]+(key==='teyza:listing'?' — '+(row.mode==='voucher'?'12 months free':'listing membership'):' — interest only; separate activation required'),parent);\n     el('p','No selling or advertising charges are authorised by this application.',parent);\n", "     el('h4','Requested Teyza services',parent);\n     for(const key of requested)if(Object.hasOwn(names,key))el('p',names[key]+(key==='teyza:listing'?' — '+(row.mode==='agent_free'?'Free listing — R0/month':row.mode==='voucher'?'12 months free':'listing membership'):' — interest only; separate activation required'),parent);\n     el('p','No selling or advertising charges are authorised by this application.',parent);\n"), ("    const guide=wizard(card,['Identity and contact','Owner selfie','Business premises','Legal document','Location and ownership','Membership','Final approval']);\n    const groups=[realFinalChecks.slice(0,2),realFinalChecks.slice(2,3),realFinalChecks.slice(3,4),realFinalChecks.slice(4,5),realFinalChecks.slice(5,8),realFinalChecks.slice(8)],c={},opened=new Set();\n    const prior=valid(evidence)?evidence.value.items.find(x=>x.id===row.id&&x.state==='evidence_accepted'):null,d=prior?.details;\n", "    const guide=wizard(card,['Identity and contact','Owner selfie','Business premises','Legal document','Location and ownership','Membership','Final approval']);\n    const finalChecks=row.mode==='agent_free'?realFinalChecks.map(([key,label])=>key==='billing'?['freeListing','Free listing: no card, membership fee or payment required']: [key,label]):realFinalChecks;\n    const groups=[finalChecks.slice(0,2),finalChecks.slice(2,3),finalChecks.slice(3,4),finalChecks.slice(4,5),finalChecks.slice(5,8),finalChecks.slice(8)],c={},opened=new Set();\n    const prior=valid(evidence)?evidence.value.items.find(x=>x.id===row.id&&x.state==='evidence_accepted'):null,d=prior?.details;\n"), ("    if(d?.location?.mapPublicationPending===true)el('p','Saved address verified by Admin. Map placement and paid listing charges remain pending until location and directory verification is completed.',guide.panels[4]);\n    el('p',row.mode==='voucher'?'12 months free listing — reserved welcome or NBC voucher.':row.mode==='card'?'Card membership: verify the required completed card verification and refund.':'Verify the recorded membership selection.',guide.panels[5]);\n    showRequestedServices(guide.panels[5]);\n", "    if(d?.location?.mapPublicationPending===true)el('p','Saved address verified by Admin. Map placement and paid listing charges remain pending until location and directory verification is completed.',guide.panels[4]);\n    el('p',row.mode==='agent_free'?'Free listing: no payment or card required. Selling at R99/month is optional after approval.':row.mode==='voucher'?'12 months free listing — reserved welcome or NBC voucher.':row.mode==='card'?'Card membership: verify the required completed card verification and refund.':'Verify the recorded membership selection.',guide.panels[5]);\n    showRequestedServices(guide.panels[5]);\n"), ("    const decision=guide.panels[6],feedback=localNotice(decision);\n    const history=row.historyReview,migration=history?.state==='migration_ready';\n    const normal=['new','pending_continuation'].includes(history?.state);\n    let confirmMigration=null,migrationNote=null;\n    if(!normal){\n     const panel=el('section',undefined,decision);panel.className='panel';\n", "    const decision=guide.panels[6],feedback=localNotice(decision);\n    const history=row.historyReview,migration=row.mode!=='agent_free'&&history?.state==='migration_ready';\n    const nativeFree=row.mode==='agent_free';\n    const normal=nativeFree||['new','pending_continuation'].includes(history?.state);\n    let confirmMigration=null,migrationNote=null,nativeNote=null,nativeConfirm=null;\n    if(nativeFree){\n     el('p','Independently review the historical owner and business records before confirming a new free listing. If any prior account or billing match is found, stop and request assisted review. The server also checks the accepted historical inventory.',decision);\n     nativeConfirm=checks([['history','I independently checked the historical identity and business records and found no existing owner or business requiring reconciliation.']],decision).history;\n     const label=el('label','Private history review note (required, 20–500 characters)',decision);nativeNote=el('textarea',undefined,label);nativeNote.maxLength=500;nativeNote.rows=4;\n     guide.require(6,()=>[...(!nativeConfirm.checked?['Confirm independent historical review']:[]),...(nativeNote.value.trim().length<20?['Record the history review findings']:[])]);\n     nativeConfirm.addEventListener('change',guide.sync);nativeNote.addEventListener('input',guide.sync);\n    }else if(!normal){\n     const panel=el('section',undefined,decision);panel.className='panel';\n"), ("     if(!window.confirm('Approve this business application?'))return;\n     const payload={id:row.id,revision:row.revision,decision:'approve',checks:values(c),reason:migration?migrationNote.value.trim().replace(/\\s+/g,' '):'All required business verification checks confirmed by Admin.'};\n     if(migration)payload.migrationConfirmed=true;\n", "     if(!window.confirm('Approve this business application?'))return;\n     const payload={id:row.id,revision:row.revision,decision:'approve',checks:values(c),reason:nativeFree?nativeNote.value.trim().replace(/\\s+/g,' '):migration?migrationNote.value.trim().replace(/\\s+/g,' '):'All required business verification checks confirmed by Admin.'};\n     if(migration)payload.migrationConfirmed=true;\n")]

SITE=Path('/opt/teyza-agent-site-125')
BACKEND=Path('/opt/teyza-registration-live-services/services/teyza-vps-registration/public-final-review.cjs')
def hashblob(b):return hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()
def get_web(path):
    return run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-fsS','--max-time','15','https://teyza.co.za/'+path])
def prepare(ref):
    old={};new={}
    for name,(source,prior,digest) in WEB_FILES.items():
        p=SITE/name;protected(p);b=p.read_bytes()
        require(hashblob(b)==prior,'Existing owner asset differs: '+name+' '+hashblob(b))
        require(get_web(name)==b,'Published owner asset differs: '+name)
        raw=run(['curl','--disable','--proto','=https','-fsS','--max-time','45','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/web/app-first/public/'+source])
        require(hashblob(raw)==digest,'Pinned source differs: '+source)
        if name.endswith('.html'):
            raw=raw.replace(b'/js/agent-native-pilot-owner-review-v5.mjs',b'/js/agent-native-pilot-owner-evidence-v2.mjs?wizard=126').replace(b'/assets/agent-registration.css',b'/assets/agent-registration.css?wizard=126')
        if name=='js/agent-native-pilot-owner-evidence-v2.mjs':
            raw=raw.replace(b'./agent-native-evidence-capture.mjs',b'./agent-native-evidence-capture.mjs?wizard=126')
        old[p]=(b,stat.S_IMODE(p.stat().st_mode),p.stat().st_gid);new[p]=raw
    with tempfile.TemporaryDirectory() as d:
        for p,b in new.items():
            if p.suffix=='.mjs':
                f=Path(d)/p.name;f.write_bytes(b);run(['node','--check',f])
    return old,new
def write(p,b,m,g):
    fd,t=tempfile.mkstemp(dir=p.parent,prefix='.owner-wizard-')
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(b);f.flush();os.fchown(f.fileno(),0,g);os.fchmod(f.fileno(),m);os.fsync(f.fileno())
        os.replace(t,p)
    finally:
        if os.path.exists(t):os.unlink(t)
def check_web(new):
    for p,b in new.items():
        require(p.read_bytes()==b and get_web(str(p.relative_to(SITE))+'?wizard=126')==b,'Published owner asset not verified: '+p.name)
def admin_plan():
    p=active_asset();data=p.read_bytes();src=data.decode();crlf='\r\n' in src;src=src.replace('\r\n','\n')
    protected(BACKEND)
    require('native_free_admin_history' in BACKEND.read_text(),'Existing native Admin review backend not installed')
    q=out(['runuser','-u','postgres','--','psql','-X','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1','-c','BEGIN READ ONLY; SELECT teyza_registration.combined_history_ready(); COMMIT;'])
    print('Historical inventory ready:',q,flush=True)
    print('Active Admin review asset:',p.name,hashblob(data),flush=True)
    # The deployed bundle has changed list-row cosmetics. Match only exact
    # changed lines, keeping all security-critical review changes mandatory.
    import difflib
    misses=[]
    for i,(old,new) in enumerate(ADMIN_PATCHES):
        if src.count(new)==1:continue
        if src.count(old)==1:
            src=src.replace(old,new,1);continue
        # List summary, service labels and membership copy are cosmetic only.
        if i in (0,1,3):
            a=old.splitlines(keepends=True);b=new.splitlines(keepends=True)
            for tag,l,r,j,k in difflib.SequenceMatcher(None,a,b,autojunk=False).get_opcodes():
                if tag!='replace':continue
                before=''.join(a[l:r]);after=''.join(b[j:k])
                if src.count(after)==1:continue
                if src.count(before)==1:src=src.replace(before,after,1)
                else:print('Optional display anchor differs:',i,flush=True)
            continue
        if i==5:
            # Live bundle has a different confirmation prompt. The approval
            # payload and migration flag are identical; preserve its prompt.
            before=''.join(old.splitlines(keepends=True)[1:])
            after=''.join(new.splitlines(keepends=True)[1:])
            if src.count(after)==1:continue
            if src.count(before)==1:
                src=src.replace(before,after,1);continue
        misses.append(i)
    if misses:
        print('Mandatory review anchors differing:',misses,flush=True)
        markers=('const guide=wizard(card','const groups=[','const finalChecks=','const decision=guide.panels[6]','const history=row.historyReview','let confirmMigration','const payload={id:row.id','approve.disabled','approveButton.disabled','if(migration)payload','nativeFree')
        for line in data.decode().splitlines():
            if any(marker in line for marker in markers):
                print(line[:450],flush=True)
        raise RuntimeError('Mandatory review anchors differ; no Admin change')
    require('const nativeFree=row.mode===' in src and "['freeListing','Free listing:" in src,'Native free review panel absent')
    result=(src.replace('\n','\r\n') if crlf else src).encode()
    check_source(result)
    print('Native free review UI already present:',data==result,flush=True)
    return p,data,result
def admin_install():
    p,prior,new=admin_plan()
    if prior==new:
        print('NATIVE_ADMIN_REVIEW_UI_ALREADY_PRESENT; HARD_REFRESH_REQUIRED');return
    denial();gatebody=gate();before=web_status()
    backup=Path(tempfile.mkdtemp(prefix='/root/teyza-native-admin-ui-126-'));(backup/p.name).write_bytes(prior)
    mode=stat.S_IMODE(p.stat().st_mode);gid=p.stat().st_gid
    require(p.read_bytes()==prior,'Concurrent Admin modification')
    try:
        write(p,new,mode,gid);run(['systemctl','restart',SERVICE])
        for _ in range(25):
            try:
                require(prop('ActiveState')=='active','Admin startup pending')
                require(web_status()==before and gate()==gatebody,'Existing Admin gate differs')
                denial()
                require((Path('/proc')/prop('MainPID')/'root'/str(p).lstrip('/')).read_bytes()==new,'Live Admin file differs')
                break
            except Exception:time.sleep(1)
        else:raise RuntimeError('Admin restart verification failed')
    except BaseException:
        write(p,prior,mode,gid);run(['systemctl','restart',SERVICE]);print('PREVIOUS_ADMIN_SOURCE_RESTORED');raise
    print('NATIVE_ADMIN_FREE_REVIEW_UI_READY; NO_APPROVAL_OR_PAYMENT_CHANGE')
def main():
    os.umask(0o077)
    ap=argparse.ArgumentParser();ap.add_argument('mode',choices=('preflight','install','admin-audit','admin-install'));ap.add_argument('--ref');a=ap.parse_args()
    require(os.geteuid()==0,'Root required')
    if a.mode=='admin-audit':admin_plan();print('READ_ONLY_ADMIN_AUDIT_COMPLETE');return
    if a.mode=='admin-install':admin_install();return
    require(a.ref and re.fullmatch('[a-f0-9]{40}',a.ref),'Pinned commit required')
    old,new=prepare(a.ref)
    print('OWNER_WIZARD_PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE',flush=True)
    if a.mode=='preflight':return
    backup=Path(tempfile.mkdtemp(prefix='/root/teyza-owner-wizard-126-'))
    for i,(p,(b,m,g)) in enumerate(old.items()):(backup/str(i)).write_bytes(b)
    import json
    (backup/'manifest.json').write_text(json.dumps([{'path':str(p),'copy':str(i),'mode':m,'gid':g} for i,(p,(b,m,g)) in enumerate(old.items())]))
    print('Private rollback backup:',backup,flush=True)
    require(all(p.read_bytes()==b for p,(b,m,g) in old.items()),'Concurrent owner asset change')
    try:
        for p,b in new.items():
            if p.suffix!='.html':write(p,b,old[p][1],old[p][2])
        for p,b in new.items():
            if p.suffix=='.html':write(p,b,old[p][1],old[p][2])
        check_web(new)
    except BaseException:
        for p,(b,m,g) in old.items():write(p,b,m,g)
        print('PREVIOUS_OWNER_WEBSITE_RESTORED');raise
    print('OWNER_WIZARD_WEB_READY; NO_ACCOUNT_PAYMENT_OR_RELEASE_GATE_CHANGE')
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
