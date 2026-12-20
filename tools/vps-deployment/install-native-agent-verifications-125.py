#!/usr/bin/env python3
"""Connect the existing Admin dashboard to the verified native agent directory.
No account is created and no invitation is sent during installation.
"""
import argparse, hashlib, json, os, re, shutil, stat, subprocess, sys, tempfile, time
from html.parser import HTMLParser
from pathlib import Path

STAFF=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
SERVICE='teyza-staff.service'
ROLE='teyza_staff_app'
SCRIPT='/admin/staff-business-review-110.js'
MARK='// TEYZA_AGENT_VERIFICATIONS_125'
BASE_SHA256='0f4b0f009f8547db5a981492512bbbff711a0154ffa8a6656faaf87d8bed2c65'
BASE_BYTES=277550

SQL="BEGIN;\nSET LOCAL lock_timeout='5s';\nSET LOCAL statement_timeout='30s';\nCREATE FUNCTION teyza_agent_assist.native_admin_verification_rows()\nRETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER\nSET search_path=pg_catalog,teyza_agent_assist,teyza_registration,pg_temp AS $$\n SELECT jsonb_build_object('total',(SELECT count(*) FROM teyza_agent_assist.cases),\n 'rows',coalesce(jsonb_agg(q.item ORDER BY q.created_at DESC,q.id),'[]'::jsonb))\n FROM (\n SELECT c.id,c.created_at,jsonb_build_object(\n 'agentId',ag.id,'agent',ag.name,'business',c.details->>'name',\n 'createdAt',c.created_at,'last4',c.last4,\n 'otpRequested',c.challenge_id IS NOT NULL,'smsRequested',c.sms_fallback_requested_at IS NOT NULL,\n 'ownerBound',b.uid IS NOT NULL,'identityState',coalesce(o.state,'not_started'),\n 'passwordCreated',EXISTS(SELECT 1 FROM teyza_agent_assist.owner_credentials k WHERE k.uid=b.uid),\n 'photos',(SELECT count(DISTINCT x.slot) FROM teyza_registration.real_evidence_assets x WHERE x.intake_id=b.intake_id),\n 'evidenceState',coalesce(r.state,'not_submitted'),'finalState',coalesce(f.state,'not_submitted'),\n 'listingEligible',coalesce(a.status='approved' AND a.record#>>'{approval,evidenceRevision}'=a.evidence_revision::text\n AND a.record#>>'{business,locationPublicationConsent}'='true'\n AND EXISTS(SELECT 1 FROM teyza_registration.public_listing_entitlements e WHERE e.registration_id=a.registration_id AND e.revoked_at IS NULL AND e.starts_at<=clock_timestamp() AND e.ends_at>clock_timestamp()),false),\n 'mapCoordinatesSaved',coalesce(jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number',false)\n ) item\n FROM teyza_agent_assist.cases c\n LEFT JOIN teyza_agent_assist.agent_profiles ag ON ag.auth_uid=c.agent_uid\n LEFT JOIN teyza_agent_assist.owner_bindings b ON b.case_id=c.id\n LEFT JOIN teyza_registration.owner_intake o ON o.intake_id=b.intake_id\n LEFT JOIN teyza_registration.real_review_requests r ON r.intake_id=b.intake_id\n LEFT JOIN teyza_registration.public_final_submissions f ON f.intake_id=b.intake_id\n LEFT JOIN teyza_registration.applications a ON a.registration_id=f.registration_id\n ORDER BY c.created_at DESC,c.id LIMIT 200\n ) q;\n$$;\nREVOKE ALL ON FUNCTION teyza_agent_assist.native_admin_verification_rows() FROM PUBLIC;\nCREATE FUNCTION teyza_agent_assist.native_admin_verifications(p_token bytea)\nRETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER\nSET search_path=pg_catalog,teyza_agent_assist,teyza_registration,pg_temp AS $$\nBEGIN\n IF p_token IS NULL OR teyza_registration.active_admin(p_token) IS NULL THEN RETURN jsonb_build_object('status',403); END IF;\n RETURN jsonb_build_object('status',200,'result',teyza_agent_assist.native_admin_verification_rows());\nEND $$;\nREVOKE ALL ON FUNCTION teyza_agent_assist.native_admin_verifications(bytea) FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION teyza_agent_assist.native_admin_verifications(bytea) TO teyza_staff_app;\nDO $$ BEGIN\n IF jsonb_typeof(teyza_agent_assist.native_admin_verification_rows()->'rows') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Report shape differs'; END IF;\nEND $$;\nSET LOCAL ROLE teyza_staff_app;\nDO $$ BEGIN\n IF teyza_agent_assist.native_admin_verifications(decode(repeat('00',32),'hex'))->>'status' IS DISTINCT FROM '403'\n OR has_function_privilege(current_user,'teyza_agent_assist.native_admin_verification_rows()','EXECUTE')\n THEN RAISE EXCEPTION 'Report access boundary differs'; END IF;\nEND $$;\nRESET ROLE;\nCOMMIT;\n"
ROUTE_HASH='cb4583ddc1ebde3570d6ccd5e4fd9c2a9dcb4b70'
OLD_ROUTE='   return {...result,nativeInviteEnabled:await available()};'
NEW_ROUTE="   let verifications=null;\n   try{\n    const digest=require('node:crypto').createHash('sha256').update(token).digest();\n    const r=await db.query('SELECT teyza_agent_assist.native_admin_verifications($1::bytea) AS response',[digest]);\n    const v=r.rows[0]?.response;\n    if(v?.status===200&&Array.isArray(v.result?.rows))verifications=v.result;\n   }catch{/* Keep the existing profile and invitation directory available. */}\n   return {...result,nativeInviteEnabled:await available(),verifications};"
OLD_UI='  ready=true;mailReady=r.nativeInviteEnabled===true;list.replaceChildren();'
NEW_UI="  ready=true;mailReady=r.nativeInviteEnabled===true;list.replaceChildren();\n  const report=el('section',null,list);report.className='card';\n  el('h2','Business verifications',report);\n  const v=r.verifications;\n  if(!v||!Array.isArray(v.rows)){\n   el('p','Verification records unavailable. Refresh the agent list.',report);\n  }else{\n   el('p',v.total+' registrations · showing '+v.rows.length+' most recent',report);\n   if(!v.rows.length)el('p','No agent-assisted business registrations yet.',report);\n   for(const c of v.rows){\n    const item=el('section',null,report);item.className='card';\n    const state=x=>String(x||'unknown').replaceAll('_',' ');\n    el('strong',String(c.business||'Unnamed business'),item);\n    el('p',[c.agent||'Agent unavailable',c.last4?'Owner phone ending '+c.last4:null,c.createdAt?new Date(c.createdAt).toLocaleString('en-ZA'):null].filter(Boolean).join(' · '),item);\n    el('p','Mobile: '+(c.ownerBound?'verified':c.otpRequested?'OTP requested':'not verified')+' · Password: '+(c.passwordCreated?'created':'pending')+' · Photos: '+c.photos+'/3',item);\n    el('p','Identity: '+state(c.identityState)+' · Evidence: '+state(c.evidenceState)+' · Final approval: '+state(c.finalState),item);\n    el('p',c.listingEligible?(c.mapCoordinatesSaved?'Approved listing eligible for app discovery':'Approved listing — map location still required'):'Not yet eligible for public listing',item);\n    if(c.finalState!=='approved')el('p','Continue the outstanding owner or Admin steps under Business Verification.',item);\n   }\n  }"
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

ROUTE=STAFF/'agent-native-125/admin-native-route.cjs'
def sql(commit=False):
    data=SQL if commit else SQL.replace('COMMIT;','ROLLBACK;')
    p=subprocess.run(['runuser','-u','postgres','--','psql','-X','-d','teyza_staff','-v','ON_ERROR_STOP=1'],input=data.encode(),capture_output=True,timeout=60)
    require(p.returncode==0,'SQL preflight/install failed (check PostgreSQL schema; no report data printed)')
def verify():
    p=active_asset();protected(ROUTE)
    require(MARK in p.read_text() and NEW_ROUTE in ROUTE.read_text(),'Report sources not installed')
    check_source(p.read_bytes());run([node(),'--check',str(ROUTE)])
    denial();gate();require(web_status() in ('200','302','401','403'),'Admin HTTPS unavailable')
    pid=prop('MainPID')
    for f in (p,ROUTE):
        require((Path('/proc')/pid/'root'/str(f).lstrip('/')).read_bytes()==f.read_bytes(),'Live Admin mount differs')
    report=json.loads(out(['runuser','-u','postgres','--','psql','-X','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1','-c','SELECT teyza_agent_assist.native_admin_verification_rows();']))
    print('TOTAL_AGENT_CASES:',report['total'])
    for row in report['rows'][:5]:
        print(json.dumps({k:row[k] for k in ('createdAt','otpRequested','smsRequested','ownerBound','identityState','passwordCreated','photos','evidenceState','finalState','listingEligible','mapCoordinatesSaved')}))
    print('AGENT_VERIFICATION_REPORT_INSTALLED; LIVE_AUTHENTICATED_VIEW_PENDING; NO_APPROVAL_OR_PAYMENT_CHANGE')
def main():
    os.umask(0o077)
    ap=argparse.ArgumentParser();ap.add_argument('mode',choices=['preflight','install','verify']);a=ap.parse_args()
    require(os.geteuid()==0,'Root required')
    if a.mode=='verify':verify();return
    p=active_asset();protected(ROUTE)
    original=p.read_bytes();r=ROUTE.read_bytes()
    require(out(['git','hash-object',str(ROUTE)])==ROUTE_HASH,'Unexpected Admin route version')
    require(original.count(b'// TEYZA_NATIVE_AGENT_ADMIN_UI_125')==1 and MARK.encode() not in original,'Unexpected Admin UI version')
    changed=single(original.decode(),OLD_UI,MARK+'\n'+NEW_UI).encode()
    updated=single(r.decode(),OLD_ROUTE,NEW_ROUTE).encode()
    check_source(changed)
    with tempfile.TemporaryDirectory() as d:
        t=Path(d)/'route.cjs';t.write_bytes(updated);run([node(),'--check',str(t)])
    denial();beforegate=gate();before=web_status();sql()
    print('PREFLIGHT_PASSED; SQL_ROLLED_BACK; NO_PRODUCTION_CHANGE',flush=True)
    if a.mode=='preflight':return
    backup=Path(tempfile.mkdtemp(prefix='/root/teyza-agent-verifications-125-'))
    shutil.copy2(p,backup/p.name);shutil.copy2(ROUTE,backup/ROUTE.name)
    print('Private rollback backup:',backup,flush=True)
    require(p.read_bytes()==original and ROUTE.read_bytes()==r,'Concurrent Admin source change')
    # Only creates new read-only report functions, with restricted execution.
    sql(True)
    try:
        atom(p,changed,stat.S_IMODE(p.stat().st_mode))
        atom(ROUTE,updated,stat.S_IMODE(ROUTE.stat().st_mode))
        run(['systemctl','restart',SERVICE])
        for _ in range(25):
            try:
                require(gate()==beforegate and web_status()==before,'Admin readiness pending')
                verify();break
            except Exception:time.sleep(1)
        else:raise RuntimeError('Admin readiness not established')
    except Exception:
        atom(p,original,stat.S_IMODE(p.stat().st_mode));atom(ROUTE,r,stat.S_IMODE(ROUTE.stat().st_mode))
        run(['systemctl','restart',SERVICE])
        run(['runuser','-u','postgres','--','psql','-X','-d','teyza_staff','-v','ON_ERROR_STOP=1','-c','BEGIN; DROP FUNCTION teyza_agent_assist.native_admin_verifications(bytea); DROP FUNCTION teyza_agent_assist.native_admin_verification_rows(); COMMIT;'])
        print('PREVIOUS_ADMIN_SOURCES_AND_DATABASE_RESTORED',flush=True);raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
