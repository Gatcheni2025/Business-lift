#!/usr/bin/env python3
"""Add private evidence to the already active single-owner pilot. No approval/payment."""
import argparse, hashlib, http.client, json, os, re, runpy, shutil, socket, struct, subprocess, sys, tempfile, time, zlib
from pathlib import Path
ROOT='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
PILOT_REF='7f267d4d7fd096777e891699ee92f4b6546a1f6d'
PILOT_BLOB='8241af9d2cd39145c4065c47c9c72deeec947760'
S='services/teyza-vps-registration/agent-assist/'
W='web/app-first/public/'
TARGET=Path('/opt/teyza-agent-evidence-125')
PRIVATE=Path('/etc/teyza-agent-assist/owner-evidence-key-125')
UNIT=Path('/etc/systemd/system/teyza-agent-evidence-125.service')
SERVICE=UNIT.name
ROLE='teyza_agent_evidence_125'
CONFIG=Path('/etc/teyza-agent-assist/owner-pilot.json')
BACKUP=Path('/root/teyza-owner-evidence-125-rollback')
ORIGIN='https://teyza.co.za'
ACTIONS=('owner_evidence_status','owner_evidence_upload')
FILES={'services/teyza-vps-registration/agent-assist/native-owner-pilot-evidence.sql': 'c8e2b981f17c1771d9ffef7343e4630db14b8e810ffa468cf3959362e1dc428b', 'services/teyza-vps-registration/agent-assist/native-owner-pilot-evidence.cjs': '6a1cf7bb86f6f04a9978c616909011374e83901cc025d379f11a52c6fa192925', 'services/teyza-vps-registration/agent-assist/native-owner-pilot-evidence-main.cjs': 'e10481fc1a3ae39800bb75e8288d0558e4a61e5f93c072ff5c16b3a572dcaf48', 'services/teyza-vps-registration/agent-assist/native-owner-pilot-evidence.test.cjs': '7392679374060ce06a95bcf3419ff17dffcea1915bef931cfc777ae9f8c6caea', 'services/teyza-vps-registration/real-evidence-crypto.cjs': '7de7ecd5b5f2326c58d06d30cb9fbf8f3ce6f552c7392b721a709046bd7677ad', 'services/teyza-vps-registration/real-evidence-worker-client.cjs': '8e08b005a397f174a569fc29bc152eff0a7a5a51b4c8dc6cc47822af6b6f5206', 'web/app-first/public/agent-pilot-owner-evidence-v2.html': '5775ea5ae09ace9bf88dbbdc8c53395a9690313746ea0ac05d10a9bc8dfbb551', 'web/app-first/public/agent-pilot-registration-evidence-v2.html': 'ab36035480cc3d93d0cf48410af6cb5ec839b011ebe75b40fd411b3cf5a12156', 'web/app-first/public/js/agent-native-pilot-owner-evidence-v2.mjs': '9d041aa67baed13c6289e39a4ed78b76cc037d17d8c12315d6d8ae1c67ac6ea9', 'web/app-first/public/js/agent-native-evidence-capture.mjs': '06689dbeca563210c79cc35dc99ba13fca6649aba4cbc4bb5d5b701090384ed4', 'web/app-first/public/js/agent-native-evidence-capture.test.mjs': '3385ed12b0fb40316eb483e83367e5af4972c7c1ef6e7da6fd40731ce19876c1', 'web/app-first/public/js/agent-native-pilot-registration-evidence-v3.mjs': '742ef15d0a3d4ac3a9973b3480d21406f48d48491ba2004d003e051409b5101c'}
EXTRA={'js/agent-native-pilot-registration-evidence-v3.mjs':W+'js/agent-native-pilot-registration-evidence-v3.mjs','js/agent-native-evidence-capture.mjs':W+'js/agent-native-evidence-capture.mjs','js/agent-native-pilot-owner-evidence-v2.mjs':W+'js/agent-native-pilot-owner-evidence-v2.mjs'}
HTML={'agent-native-owner.html':W+'agent-pilot-owner-evidence-v2.html','agent-registration.html':W+'agent-pilot-registration-evidence-v2.html'}
def require(v,m):
    if not v:raise RuntimeError(m)
def run(args,data=None,timeout=75):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    require(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def prop(s,k):return run(['systemctl','show',s,'--no-pager','-p',k,'--value']).decode().strip()
def fetch(ref,p):return run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','250000',ROOT+ref+'/'+p])
def sha(b):return hashlib.sha256(b).hexdigest()
def sql(q):
    p=subprocess.run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=terse','-d','teyza_staff','-f','-'],input=q.encode(),capture_output=True,timeout=75)
    if p.returncode:
        # Only the terse primary error is reported: never SQL parameters,
        # statements, DETAIL, CONTEXT, credentials or owner binding digests.
        for line in p.stderr.decode(errors='replace').splitlines():
            if 'ERROR:' in line:
                msg=line.split('ERROR:',1)[1].strip()
                msg=re.sub(r'[A-Fa-f0-9]{32,}','[redacted]',msg)
                msg=re.sub(r'[0-9]{9,}','[redacted]',msg)
                print('PostgreSQL preflight error: '+msg[:240],flush=True)
                break
        raise RuntimeError('PostgreSQL transaction failed ('+str(p.returncode)+')')
    return p.stdout.decode().strip()
def download(ref,stage):
    for p,h in FILES.items():
        b=fetch(ref,p);require(sha(b)==h,'Pinned source differs: '+p)
        dst=stage/p;dst.parent.mkdir(parents=True,exist_ok=True);dst.write_bytes(b)
def baseline(stage):
    src=stage/'pilot.py';src.write_bytes(fetch(PILOT_REF,'tools/vps-deployment/install-controlled-owner-pilot-125.py'))
    require(run(['git','hash-object',str(src)]).decode().strip()==PILOT_BLOB,'Pilot installer differs')
    p=runpy.run_path(str(src));return p,p['base'](stage)
def env(pid):
    return dict(x.split(b'=',1) for x in Path('/proc',pid,'environ').read_bytes().split(b'\0') if b'=' in x)
def evidence_key():
    service='teyza-public-evidence.service';pid=prop(service,'MainPID')
    require(prop(service,'ActiveState')=='active' and pid.isdigit() and int(pid)>1,'Existing evidence service inactive')
    folder=Path(os.fsdecode(env(pid).get(b'CREDENTIALS_DIRECTORY',b'')))
    require(folder.is_absolute() and str(folder).startswith('/run/credentials/'),'Existing evidence credential directory unavailable')
    path=Path('/proc',pid,'root')/folder.relative_to('/')/'evidence-key'
    require(path.is_file(),'Existing evidence-key credential unavailable')
    b=path.read_bytes();require(len(b)==32,'Existing evidence key format differs');return b
def pilot_config():
    x=json.loads(CONFIG.read_bytes())
    require(re.fullmatch(r'teyza-native-agent-[0-9a-f-]{36}',x.get('agentUid','')) and re.fullmatch(r'[a-f0-9]{64}',x.get('phoneHash','')) and type(x.get('expiresAt')) is int,'Unexpected restricted pilot configuration')
    require(x['expiresAt']>int(time.time()*1000)+180000,'Pilot has expired or has less than three minutes remaining')
    return x
def config_sql(x):
    return "INSERT INTO teyza_agent_assist.native_pilot_evidence_config(singleton,agent_uid,phone_hash,expires_at) VALUES (true,'%s','%s',to_timestamp(%d/1000.0));\n"%(x['agentUid'],x['phoneHash'],x['expiresAt'])
def migration(stage,x,commit):
    q=(stage/(S+'native-owner-pilot-evidence.sql')).read_text()
    require(q.count('COMMIT;')==1 and q.rstrip().endswith('COMMIT;'),'Unexpected evidence migration')
    checks="""SET LOCAL ROLE teyza_agent_evidence_125;
SELECT (teyza_agent_assist.native_pilot_evidence_context(repeat('0',64)) IS NULL
 AND NOT teyza_agent_assist.native_pilot_evidence_save(repeat('0',64),repeat('a',64),gen_random_uuid(),'legal','passport',decode(repeat('ab',12),'hex'),decode(repeat('cd',16),'hex'),decode(repeat('ef',5),'hex'),true)
 AND NOT has_table_privilege(current_user,(SELECT c.oid FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='teyza_registration' AND c.relname='real_evidence_assets'),'SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege(current_user,'teyza_agent_assist.native_sessions','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege(current_user,'teyza_agent_assist.native_pilot_evidence_config','SELECT,INSERT,UPDATE,DELETE'))::text;
RESET ROLE;
"""
    require(sql(q.replace('COMMIT;',config_sql(x)+checks+('COMMIT;' if commit else 'ROLLBACK;')))=='true','Restricted evidence role test failed')
def modify_ingress(old,m,key):
    s=old.decode()
    # All existing paths/limits remain byte-for-byte unchanged.
    anchor='location = /agent-native-owner.html {\n'
    require(s.count(anchor)==1,'Owner page anchor differs')
    s=s.replace(anchor,anchor+'  add_header Permissions-Policy "camera=(self), microphone=(), geolocation=()" always;\n',1)
    for path in EXTRA:
        marker='location = /agent-native-owner.html {'
        start=s.index(marker);end=s.index('\n}',start)+2
        new=s[start:end].replace('/agent-native-owner.html','/'+path).replace('default_type "text/html"','default_type "application/javascript"')
        new=new.replace('  add_header Permissions-Policy "camera=(self), microphone=(), geolocation=()" always;\n','')
        s=s[:end]+'\n\n'+new+s[end:]
    fallback='location ^~ '+m['PREFIX']+' { return 404; }'
    require(s.count(fallback)==1,'Protected API fallback differs')
    template=s[s.index('location = '+m['PREFIX']+'agent_me {'):]
    template=template[:template.index('\n}')+2]
    require('proxy_pass http://127.0.0.1:18426;' in template,'Existing private ingress target differs')
    for a in ACTIONS:
        t=template.replace(m['PREFIX']+'agent_me',m['PREFIX']+a).replace('proxy_pass http://127.0.0.1:18426;','proxy_pass http://127.0.0.1:18427;').replace('proxy_read_timeout 30s;','proxy_read_timeout 65s;')
        if a.endswith('upload'):
            t=t.replace('client_max_body_size 8k;','client_max_body_size 10m;\n  client_body_buffer_size 10m;').replace('proxy_request_buffering on;','proxy_request_buffering off;')
        s=s.replace(fallback,t+'\n\n'+fallback,1)
    return s.encode()
def png_fixture():
    def chunk(a,b):return struct.pack('>I',len(b))+a+b+struct.pack('>I',zlib.crc32(a+b)&0xffffffff)
    w=h=480;raw=b''.join(b'\0'+bytes(v for x in range(w) for v in ((x+y)%256,(x*3)%256,(y*3)%256)) for y in range(h))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(raw))+chunk(b'IEND',b'')
def probe(m,a,origin=ORIGIN):
    cmd=['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-sS','--max-time','10','-X','POST','-H','Origin: '+origin,'-w','\n%{http_code}','https://teyza.co.za'+m['PREFIX']+a]
    raw=run(cmd);body,code=raw.rsplit(b'\n',1)
    require(json.loads(body).get('schema')==1,'Evidence response not JSON');return int(code)
def verify(m,stage):
    require(prop(SERVICE,'ActiveState')=='active','Private evidence service inactive')
    require(probe(m,'owner_evidence_status')==401 and probe(m,'owner_evidence_upload')==401 and probe(m,'owner_evidence_status','https://example.invalid')==403,'Restricted HTTPS evidence denial failed')
    conn=http.client.HTTPConnection('127.0.0.1',18427,timeout=5)
    try:
        conn.request('POST',m['PREFIX']+'owner_evidence_status',headers={'Origin':ORIGIN});r=conn.getresponse();require(r.status==403,'Untrusted direct evidence access not denied');r.read()
    finally:conn.close()
    for target,src in {**HTML,**EXTRA}.items():
        require(m['curl'](ORIGIN+'/'+target,True)==(stage/src).read_bytes(),'Published evidence UI differs: '+target)
    h=run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-fsS','-D','-','-o','/dev/null',ORIGIN+'/agent-native-owner.html']).decode().lower()
    require('permissions-policy: camera=(self)' in h,'Owner camera permission header not present')
    flags=json.loads(m['curl'](ORIGIN+m['PREFIX']+'readiness',True))
    require(flags.get('enabled') is False and flags.get('ownerLoginEnabled') is False and flags.get('pilotEnabled') is True,'Pilot flag differs')
def main():
    os.umask(0o077);p=argparse.ArgumentParser();p.add_argument('mode',choices=('preflight','install','verify'));p.add_argument('--ref',required=True);a=p.parse_args()
    require(os.geteuid()==0 and re.fullmatch(r'[a-f0-9]{40}',a.ref),'Root and immutable ref required')
    with tempfile.TemporaryDirectory(prefix='teyza-evidence-125-') as d:
        stage=Path(d);pilot,m=baseline(stage);download(a.ref,stage)
        if a.mode=='verify':
            verify(m,stage);print('PRIVATE_OWNER_PHOTO_UPLOAD_READY; LIVE_OWNER_TEST_PENDING; NO_APPROVAL_OR_PAYMENT');return
        cfg=pilot_config();key=m['SECRET'].read_text().strip()
        require(not any(p.exists() for p in (TARGET,PRIVATE,UNIT,BACKUP)),'Existing evidence deployment or backup; inspect first')
        require(sql("SELECT (NOT EXISTS(SELECT FROM pg_roles WHERE rolname='teyza_agent_evidence_125') AND to_regclass('teyza_agent_assist.native_pilot_evidence_config') IS NULL)::text;")=='true','Existing evidence role/schema')
        require(subprocess.run(['getent','passwd',ROLE],capture_output=True).returncode==2,'Evidence service user already exists')
        original=m['INCLUDE'].read_bytes();require(original==pilot['render'](m,key),'Existing controlled nginx ingress differs')
        for dest,src in HTML.items():
            expected=pilot['PINS'][W+('agent-pilot-owner.html' if dest=='agent-native-owner.html' else 'agent-pilot-registration.html')]
            require(sha((m['SITE']/dest).read_bytes())==expected and m['curl'](ORIGIN+'/'+dest,True)==(m['SITE']/dest).read_bytes(),'Active pilot HTML differs: '+dest)
        require(all(not (m['SITE']/n).exists() for n in EXTRA),'Existing evidence UI assets')
        require(Path('/run/teyza-real-evidence/image.sock').is_socket(),'Private image worker unavailable')
        existing_key=evidence_key()
        native='teyza-agent-native-125.service';pid=prop(native,'MainPID');node=Path(os.readlink('/proc/'+pid+'/exe'))
        root=os.fsdecode(env(pid).get(b'TEYZA_PG_MODULE_ROOT',b''))
        require(node.is_file() and re.fullmatch(r'/opt/teyza-staff-[A-Za-z0-9._-]+',root) and (Path(root)/'gateway.cjs').is_file(),'Existing pinned Node/pg dependency differs')
        with socket.socket() as sock:sock.bind(('127.0.0.1',18427))
        for path in FILES:
            if path.endswith(('.cjs','.mjs')):run([str(node),'--check',str(stage/path)])
        run([str(node),'--test',str(stage/(S+'native-owner-pilot-evidence.test.cjs')),str(stage/(W+'js/agent-native-evidence-capture.test.mjs'))])
        print("Checking live PostgreSQL migration in rollback-only transaction...",flush=True)
        migration(stage,cfg,False)
        nginx=modify_ingress(original,m,key)
        print('PASS: pinned source, existing evidence key and scanner socket, isolated SQL rollback, restricted test fixtures',flush=True)
        if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        require(pilot_config()==cfg and m['INCLUDE'].read_bytes()==original,'Concurrent pilot change')
        BACKUP.mkdir(mode=0o700)
        for dest in HTML:shutil.copy2(m['SITE']/dest,BACKUP/dest);(BACKUP/dest).chmod(0o600)
        (BACKUP/'ingress.conf').write_bytes(original)
        print('Private rollback backup:',BACKUP,flush=True)
        published=False
        try:
            migration(stage,cfg,True)
            run(['useradd','--system','--no-create-home','--user-group','--shell','/usr/sbin/nologin',ROLE])
            TARGET.mkdir(mode=0o755);TARGET.chmod(0o755)
            for path in FILES:
                if path.endswith('.cjs') and not path.endswith('.test.cjs'):m['atom'](TARGET/Path(path).name,(stage/path).read_bytes(),0o644)
            m['atom'](TARGET/'scanner-fixture.png',png_fixture(),0o644)
            m['atom'](PRIVATE,existing_key,0o600)
            unit=f"""[Unit]
Description=Teyza restricted native owner evidence pilot
After=postgresql.service teyza-real-registration.service
[Service]
Type=simple
User={ROLE}
Group={ROLE}
SupplementaryGroups=teyza_real_evidence
WorkingDirectory={TARGET}
ExecStart={node} {TARGET}/native-owner-pilot-evidence-main.cjs
Environment=TEYZA_PG_MODULE_ROOT={root}
LoadCredential=evidence-key:{PRIVATE}
LoadCredential=agent-ingress-hmac:{m['SECRET']}
Restart=on-failure
RestartSec=5
UMask=0077
NoNewPrivileges=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
RestrictAddressFamilies=AF_UNIX AF_INET
MemoryMax=384M
TasksMax=48
[Install]
WantedBy=multi-user.target
"""
            m['atom'](UNIT,unit.encode(),0o644)
            run(['systemctl','daemon-reload']);run(['systemctl','start',SERVICE])
            for _ in range(65):
                try:
                    conn=http.client.HTTPConnection('127.0.0.1',18427,timeout=2)
                    conn.request('POST',m['PREFIX']+'owner_evidence_status',headers={'Origin':ORIGIN,'X-Teyza-Agent-Ingress':key});r=conn.getresponse();ok=r.status==401;r.read();conn.close()
                    if ok:break
                except OSError:pass
                time.sleep(1)
            else:raise RuntimeError('Private scanner/encryption or database readiness failed')
            print('PASS: isolated live scanner, encryption and owner denial',flush=True)
            published=True
            for target,src in {**HTML,**EXTRA}.items():m['atom'](m['SITE']/target,(stage/src).read_bytes(),0o644)
            m['atom'](m['INCLUDE'],nginx,0o600);run(['nginx','-t']);run(['systemctl','reload','nginx'])
            for _ in range(20):
                try:verify(m,stage);break
                except Exception:time.sleep(1)
            else:raise RuntimeError('Public restricted evidence readiness failed')
            run(['systemctl','enable',SERVICE])
            print('PRIVATE_OWNER_PHOTO_UPLOAD_READY; LIVE_OWNER_TEST_PENDING; NO_APPROVAL_OR_PAYMENT',flush=True)
        except Exception:
            if published:
                for dest in HTML:m['atom'](m['SITE']/dest,(BACKUP/dest).read_bytes(),0o644)
                for dest in EXTRA:(m['SITE']/dest).unlink(missing_ok=True)
                m['atom'](m['INCLUDE'],original,0o600);run(['nginx','-t']);run(['systemctl','reload','nginx'])
            subprocess.run(['systemctl','disable','--now',SERVICE],capture_output=True,timeout=30)
            print('EVIDENCE_ROUTE_CLOSED; PRESERVED_DB_AND_PRIVATE_BACKUP_FOR_REVIEW',flush=True)
            raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
