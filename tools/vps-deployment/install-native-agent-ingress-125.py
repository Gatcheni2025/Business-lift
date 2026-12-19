#!/usr/bin/env python3
"""Publish exact agent login/setup routes. No owner registration or staff edits."""
import argparse, hashlib, http.client, json, os, re, secrets, shutil, socket, stat, subprocess, sys, tempfile, time
from pathlib import Path
SERVICE='teyza-agent-native-125.service'
TARGET=Path('/opt/teyza-agent-native-125')
ENTRY=TARGET/'native-agent-main.cjs'
INGRESS=TARGET/'native-agent-ingress.cjs'
SITE=Path('/opt/teyza-agent-site-125')
SECRET=Path('/etc/teyza-agent-assist/agent-ingress-hmac')
DROP=Path('/etc/systemd/system')/(SERVICE+'.d')/'50-agent-ingress.conf'
CONFIG=Path('/etc/nginx/sites-enabled/teyza-main-domain.conf')
INCLUDE=Path('/etc/nginx/teyza-agent-native-125-location.conf')
RATE=Path('/etc/nginx/conf.d/teyza-agent-native-125-limits.conf')
ROOTLINE='    root /var/www/teyza-launch-82f91ae4871a4ae38c119ae42f5e0dfa;'
BASE='services/teyza-vps-registration/agent-assist/'
WEB='web/app-first/public/'
FILES={'services/teyza-vps-registration/agent-assist/native-agent-ingress.cjs': '7359dcc1554cc11b2b545f452a1025236e2bd83fc175fa6dc654508265427c83', 'services/teyza-vps-registration/agent-assist/native-agent-ingress.test.cjs': 'e5bf4a31dc108555c57e9bc2e30d63051868341d8b16396e36a0f2da8f2ad223', 'services/teyza-vps-registration/agent-assist/native-agent-ingress-main.cjs': '70fec9523529f19efce916d2a313ba11a44533b1f3955d7611bfc6b7db1c54fd', 'web/app-first/public/agent-registration.html': '536cca3dd19b9d383baf5e9a31859394f06634e097828d727338dba0d787d36d', 'web/app-first/public/agent-setup.html': 'b1286e776dcc1036d337ab1e88097b518de341d62bb85edb541fd55536a9b1ce', 'web/app-first/public/assets/agent-registration.css': '7fedce8446e7557b0163ba81305bb71e179d02ace038a701392422786f0be681', 'web/app-first/public/assets/agent-native-wordmark.svg': '432279e3e5efab2c11e2b0e54540329e7b3ec7717b537a46c267ce7bbea4a080', 'web/app-first/public/js/agent-native-api.mjs': '1eb68f32d70f627bdfba07c319a94e1d39c84a8891eed328f672bea873435e61', 'web/app-first/public/js/agent-native-registration.mjs': '31d879640d8fb7693b8d18c0cc751a4fe119b6da72a9791e7caf78b671f95b7b', 'web/app-first/public/js/agent-native-setup.mjs': '38a9cf37266ab5c3a923e68275c5dc2cbb6051689b7cc30dfcc31f75de6c0651'}
ACTIONS=('readiness','agent_setup','agent_login','agent_me','agent_logout')
PREFIX='/api/registration/v1/agent-native/'
STATIC={'agent-registration.html':'text/html','agent-setup.html':'text/html',
 'assets/agent-registration.css':'text/css','assets/agent-native-wordmark.svg':'image/svg+xml',
 'js/agent-native-api.mjs':'application/javascript','js/agent-native-registration.mjs':'application/javascript','js/agent-native-setup.mjs':'application/javascript'}
FLAGS={'schema':1,'native':True,'agentLoginEnabled':True,'enabled':False,'ownerLoginEnabled':False}
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=60):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    if p.returncode:raise RuntimeError(args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def out(args):return run(args).decode().strip()
def prop(k):return out(['systemctl','show','--no-pager',SERVICE,'-p',k,'--value'])
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def protected(p):
    s=p.lstat()
    need(stat.S_ISREG(s.st_mode) and not p.is_symlink() and s.st_uid==0 and not s.st_mode&0o022,'Unexpected protected file: '+p.name)
def safe_dir(p):
    s=p.lstat()
    need(stat.S_ISDIR(s.st_mode) and p.resolve()==p and s.st_uid==0 and not s.st_mode&0o022,'Unexpected protected directory: '+p.name)
def atom(p,b,mode):
    fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.'+p.name+'.')
    try:
        with os.fdopen(fd,'wb') as f:f.write(b);f.flush();os.fsync(f.fileno())
        os.chmod(tmp,mode);os.chown(tmp,0,0);os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def download(ref,stage):
    for path,expected in FILES.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','120000','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/'+path])
        need(hashlib.sha256(b).hexdigest()==expected,'Pinned file digest differs: '+path)
        dest=stage/path;dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(b)
def curl(url,public=False,method='GET',data=None,origin=None,status=False):
    cmd=['curl','--disable','--noproxy','*','-sS','--max-time','10','--request',method]
    if public:cmd+=['--resolve','teyza.co.za:443:127.0.0.1']
    if data is not None:cmd+=['-H','Content-Type: application/json','--data',data]
    if origin:cmd+=['-H','Origin: '+origin]
    if status:cmd+=['-o','/dev/null','-w','%{http_code}']
    return run(cmd+[url])
def http_probe(url,public=False):
    cmd=['curl','--disable','--noproxy','*','-sS','--max-time','5','--request','GET',
         '--write-out','\n%{http_code}\n%{content_type}']
    if public:cmd+=['--resolve','teyza.co.za:443:127.0.0.1']
    body,code,mime=run(cmd+[url]).rsplit(b'\n',2)
    need(re.fullmatch(rb'[0-9]{3}',code),'Invalid HTTP diagnostic status')
    return int(code),mime.decode(errors='replace'),body
def readiness_response(label,code,mime,body):
    # Never print response bodies, headers, secrets or provider exceptions.
    media=mime.split(';',1)[0].strip().lower()
    kind=media if media in ('application/json','text/html','text/plain','application/octet-stream') else 'other'
    need(code==200,label+' HTTP '+str(code)+' ('+kind+')')
    need(media=='application/json',label+' HTTP 200 ('+kind+'); expected JSON')
    try:actual=json.loads(body)
    except (ValueError,UnicodeError):raise RuntimeError(label+' HTTP 200; invalid JSON response')
    need(actual==FLAGS,label+' readiness flags differ')
def private_source_verified():
    key=SECRET.read_text().strip()
    need(re.fullmatch(r'[a-f0-9]{64}',key),'Private proxy credential format differs')
    conn=http.client.HTTPConnection('127.0.0.1',18426,timeout=5)
    try:
        conn.request('GET',PREFIX+'readiness',headers={
            'Host':'teyza.co.za','X-Teyza-Agent-Ingress':key,'X-Teyza-Agent-Source':'127.0.0.1'})
        response=conn.getresponse()
        readiness_response('Authorized loopback ingress',response.status,response.getheader('Content-Type',''),response.read(16384))
    except (OSError,http.client.HTTPException):raise RuntimeError('Authorized loopback ingress unavailable')
    finally:conn.close()
def wait_public_ready(attempts=20):
    # nginx reload is asynchronous: an old worker may still answer the first
    # local request. Wait for the new worker before evaluating other routes.
    last='Public agent readiness unavailable'
    for i in range(attempts):
        try:
            readiness_response('Public agent readiness',*http_probe('https://teyza.co.za'+PREFIX+'readiness',True))
            print('PASS: restricted HTTPS readiness on the new nginx worker',flush=True)
            return
        except RuntimeError as exc:
            last=str(exc)
            if i==0:print('Waiting for nginx reload: '+last,flush=True)
        if i+1<attempts:time.sleep(1)
    raise RuntimeError(last)
def verify_private():
    need(prop('ActiveState')=='active','Private native runtime inactive')
    readiness_response('Private native readiness',*http_probe('http://127.0.0.1:18425'+PREFIX+'readiness'))
    need(curl('http://127.0.0.1:18425'+PREFIX+'create',method='POST',data='{}',status=True)==b'503','Private owner gate differs')
def verify_public():
    verify_private()
    need(curl('http://127.0.0.1:18426'+PREFIX+'readiness',status=True)==b'403','Private proxy secret guard differs')
    private_source_verified()
    wait_public_ready()
    url='https://teyza.co.za'
    need(curl(url+PREFIX+'agent_me',True,'POST','{}',status=True)==b'401','Unauthenticated agent access not denied')
    need(curl(url+PREFIX+'agent_login',True,'POST','{}','https://example.invalid',True)==b'403','Foreign origin not denied')
    for action in ('create','agent_list','owner_otp','owner_password_login','owner_status','owner_logout'):
        need(curl(url+PREFIX+action,True,'POST','{}',status=True)==b'404','Unfinished route exposed: '+action)
    for name in STATIC:
        need(curl(url+'/'+name,True)==(SITE/name).read_bytes(),'Published asset differs: '+name)
    print('PUBLIC_AGENT_SIGN_IN_VERIFIED; OWNER_REGISTRATION_DISABLED; NO_ACCOUNT_CREATED_OR_EMAIL_SENT')
def render_include(key):
    need(re.fullmatch(r'[a-f0-9]{64}',key),'Invalid proxy secret')
    lines=[]
    headers="""add_header Cache-Control "no-store, max-age=0" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "no-referrer" always;
add_header X-Frame-Options "DENY" always;
add_header Strict-Transport-Security "max-age=31536000" always;
add_header Content-Security-Policy "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" always;"""
    for name,mime in STATIC.items():
        lines.append(f'location = /{name} {{\n  if ($host != teyza.co.za) {{ return 308 https://teyza.co.za$request_uri; }}\n  limit_except GET {{ deny all; }}\n  types {{ }} default_type "{mime}"; alias {SITE}/{name};\n'+headers+'\n}')
    for action in ACTIONS:
        method='GET' if action=='readiness' else 'POST'
        lines.append(f'''location = {PREFIX}{action} {{
  if ($host != teyza.co.za) {{ return 404; }}
  limit_except {method} {{ deny all; }}
  access_log off;
  client_max_body_size 8k;
  limit_req zone=teyza_agent_native_125 burst=12 nodelay;
  limit_req_status 429;
  limit_conn teyza_agent_native_125_conn 4;
  limit_conn_status 429;
  proxy_request_buffering on;
  proxy_http_version 1.1;
  proxy_set_header Connection close;
  proxy_set_header Host teyza.co.za;
  proxy_set_header Cookie "";
  proxy_set_header X-Forwarded-For "";
  proxy_set_header X-Teyza-Agent-Ingress "{key}";
  proxy_set_header X-Teyza-Agent-Source $remote_addr;
  proxy_set_header Origin $http_origin;
  proxy_set_header Authorization $http_authorization;
  proxy_connect_timeout 3s;
  proxy_read_timeout 30s;
  proxy_next_upstream off;
  proxy_intercept_errors off;
  proxy_pass http://127.0.0.1:18426;
}}''')
    lines.append(f'location ^~ {PREFIX} {{ return 404; }}')
    return ('\n\n'.join(lines)+'\n').encode()
def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser();parser.add_argument('mode',choices=('preflight','install','verify'));parser.add_argument('--ref',required=True);a=parser.parse_args()
    need(os.geteuid()==0 and re.fullmatch(r'[a-f0-9]{40}',a.ref),'Root and immutable ref required')
    if a.mode=='verify':verify_public();return
    verify_private()
    need(prop('User')=='teyza_agent_native' and prop('WorkingDirectory')==str(TARGET),'Unexpected native service binding')
    need('native-agent-main.cjs' in prop('ExecStart'),'Native entrypoint differs')
    need(not prop('DropInPaths'),'Unexpected existing native unit drop-ins; review first')
    safe_dir(TARGET);safe_dir(SECRET.parent)
    protected(ENTRY);protected(TARGET/'native-http.cjs')
    need(digest(ENTRY)=='029ec0b3184500d96ef5698dd1f9c15e01f085c29126e8f5499b60b669148651','Existing private entrypoint differs')
    need(digest(TARGET/'native-http.cjs')=='ae4e9e93b6219f13fa0b3f17e5c666dc8ccf9d10c457bb9a2cdee14e45601a42','Existing HTTP server differs')
    for p in (SITE,SECRET,DROP.parent,INCLUDE,RATE,INGRESS):need(not os.path.lexists(p),'Existing or partial ingress: '+p.name)
    actual=CONFIG.resolve(strict=True);need(actual in (CONFIG,Path('/etc/nginx/sites-available/teyza-main-domain.conf')),'Unexpected nginx host config binding')
    protected(actual);prior=actual.read_bytes();mode=stat.S_IMODE(actual.stat().st_mode)
    content=prior.decode()
    need(content.count(ROOTLINE)==1 and 'server_name teyza.co.za www.teyza.co.za;' in content,'Exact live website root anchor missing')
    active=run(['nginx','-T']).decode()
    need(str(CONFIG) in active and ROOTLINE in active,'Live nginx host binding missing')
    for path in [*('/'+n for n in STATIC),PREFIX]:
        need(not re.search(r'^\s*location\s+(?:=\s+|\^~\s+)?'+re.escape(path)+r'(?:\s|\{)',active,re.M),'Existing route needs review: '+path)
    need(PREFIX not in active and 'teyza_agent_native_125' not in active,'Existing ingress routing or rate zone')
    for n in ('agent-registration.html','agent-setup.html'):
        need(curl('https://teyza.co.za/'+n,True,status=True)==b'404','Existing website page route differs: '+n)
    with socket.socket() as sock:sock.bind(('127.0.0.1',18426))
    node=Path(os.readlink('/proc/'+prop('MainPID')+'/exe'));need(node.is_file() and node.name in ('node','nodejs'),'Node runtime missing')
    with tempfile.TemporaryDirectory(prefix='teyza-agent-ingress-125-') as td:
        stage=Path(td);download(a.ref,stage)
        service=stage/BASE;shutil.copy2(TARGET/'native-http.cjs',service/'native-http.cjs')
        run([str(node),'--test',str(service/'native-agent-ingress.test.cjs')])
        run([str(node),'--check',str(service/'native-agent-ingress-main.cjs')])
        for name in STATIC:
            if name.endswith('.mjs'):run([str(node),'--check',str(stage/WEB/name)])
        run(['nginx','-t'])
        print('PASS: pinned ingress fixtures, assets, private owner gate and live website anchor',flush=True)
        if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        backup=Path(tempfile.mkdtemp(prefix='/root/teyza-agent-ingress-125-'))
        shutil.copy2(actual,backup/'nginx-main.conf');shutil.copy2(ENTRY,backup/'native-agent-main.cjs')
        print('Private rollback backup:',backup,flush=True)
        need(actual.read_bytes()==prior and digest(ENTRY)=='029ec0b3184500d96ef5698dd1f9c15e01f085c29126e8f5499b60b669148651','Concurrent configuration change')
        key=secrets.token_hex(32);nginx_changed=False;runtime_changed=False;created=[]
        try:
            SITE.mkdir(mode=0o755);created.append(SITE);SITE.chmod(0o755)
            for name in STATIC:
                p=SITE/name;p.parent.mkdir(parents=True,exist_ok=True);p.parent.chmod(0o755);atom(p,(stage/WEB/name).read_bytes(),0o644)
            atom(SECRET,key.encode()+b'\n',0o600);created.append(SECRET)
            atom(INGRESS,(service/'native-agent-ingress.cjs').read_bytes(),0o644);created.append(INGRESS)
            DROP.parent.mkdir(mode=0o755);created.append(DROP.parent);DROP.parent.chmod(0o755)
            atom(DROP,('[Service]\nEnvironment=TEYZA_NATIVE_AGENT_INGRESS=agent-only\nLoadCredential=agent-ingress-hmac:'+str(SECRET)+'\n').encode(),0o644)
            runtime_changed=True;atom(ENTRY,(service/'native-agent-ingress-main.cjs').read_bytes(),0o644)
            atom(INCLUDE,render_include(key),0o600);created.append(INCLUDE)
            atom(RATE,b'limit_req_zone $binary_remote_addr zone=teyza_agent_native_125:1m rate=30r/m;\nlimit_conn_zone $binary_remote_addr zone=teyza_agent_native_125_conn:1m;\n',0o644);created.append(RATE)
            nginx_changed=True;atom(actual,content.replace(ROOTLINE,ROOTLINE+'\n    include '+str(INCLUDE)+';',1).encode(),mode)
            run(['nginx','-t'])
            run(['systemctl','daemon-reload']);run(['systemctl','restart',SERVICE])
            for _ in range(30):
                try:
                    verify_private()
                    need(curl('http://127.0.0.1:18426'+PREFIX+'readiness',status=True)==b'403','Ingress not guarded')
                    break
                except Exception:time.sleep(1)
            else:raise RuntimeError('Restricted runtime did not start')
            print('PASS: private runtime and unauthenticated proxy denial',flush=True)
            private_source_verified()
            print('PASS: authorized loopback ingress readiness',flush=True)
            run(['systemctl','reload','nginx']);verify_public()
        except Exception:
            rollback_ok=True
            try:
                if nginx_changed:atom(actual,prior,mode)
                for p in reversed(created):
                    if p.is_dir():shutil.rmtree(p)
                    else:p.unlink(missing_ok=True)
                if nginx_changed:run(['nginx','-t']);run(['systemctl','reload','nginx'])
                if runtime_changed:
                    atom(ENTRY,(backup/'native-agent-main.cjs').read_bytes(),0o644)
                    run(['systemctl','daemon-reload']);run(['systemctl','restart',SERVICE])
                    for _ in range(30):
                        try:verify_private();break
                        except Exception:time.sleep(1)
                    else:raise RuntimeError('Restored private runtime readiness unavailable')
            except Exception:rollback_ok=False
            print('ROLLBACK_'+('COMPLETED' if rollback_ok else 'REVIEW_REQUIRED'),file=sys.stderr)
            raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
