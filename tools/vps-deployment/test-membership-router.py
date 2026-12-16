"""Exercise the exact Nginx locations with a local service and synthetic input."""
from pathlib import Path
import json,runpy,shutil,socket,subprocess,tempfile,time,urllib.request,urllib.error
release=runpy.run_path(str(Path(__file__).with_name('install-membership-117.py')))
with tempfile.TemporaryDirectory() as tmp:
    d=Path(tmp)
    path=d/'verify.sock'
    script=d/'service.cjs'
    for name in ('membership-card.cjs','membership-worker.cjs','membership-card.html'):
        (d/name).write_text(release['DATA'][name])
    script.write_text("""
const {server}=require('./membership-card.cjs');
const secret='fixture',page=require('fs').readFileSync('./membership-card.html','utf8');
const db={query:async(sql,args)=>{
 if(sql.includes('member_card_binding'))return {rows:[{value:{complete:true}}]};
 return {rows:[]};
}};
const app=server({db,key:Buffer.alloc(32),secret,page});
app.listen('./verify.sock');
""")
    original=b'limit_req zone=teyza_combined_evidence burst=15 nodelay; limit_conn teyza_combined_evidence_connections 8; location = /api/commerce/v1/payment {return 404;}'
    routes=release['nginx_patch'](original).decode().replace(release['SOCKET'],str(path))
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    (d/'nginx.conf').write_text(f"""daemon off;
pid {tmp}/test.pid;
error_log {tmp}/error.log;
events {{}}
http {{
access_log off;
client_body_temp_path {tmp}/request;
proxy_temp_path {tmp}/proxy;
fastcgi_temp_path {tmp}/fast;
scgi_temp_path {tmp}/scgi;
uwsgi_temp_path {tmp}/uwsgi;
limit_req_zone $binary_remote_addr zone=teyza_combined_evidence:1m rate=30r/s;
limit_conn_zone $binary_remote_addr zone=teyza_combined_evidence_connections:1m;
server {{listen 127.0.0.1:{port};
{routes}
}}
}}
""")
    nginx=shutil.which('nginx') or '/usr/sbin/nginx'
    cmd=[nginx,'-p',tmp,'-c',str(d/'nginx.conf')]
    subprocess.run(cmd+['-t'],check=True)
    node=subprocess.Popen(['node',str(script)],cwd=d)
    proxy=subprocess.Popen(cmd,cwd=d)
    try:
        base=f'http://127.0.0.1:{port}/membership/card'
        for attempt in range(50):
            if path.exists() and proxy.poll() is None:
                try:
                    page=urllib.request.urlopen(base,timeout=2)
                    break
                except OSError:pass
            time.sleep(.1)
        else:raise RuntimeError('Router unavailable')
        assert b'Verify at R0' in page.read() and 'nonce-' in page.headers['Content-Security-Policy']
        def send(suffix,payload,headers):
            req=urllib.request.Request(base+suffix,payload,headers={'Content-Type':'application/json',**headers})
            try:return urllib.request.urlopen(req,timeout=3).status
            except urllib.error.HTTPError as e:return e.code
        assert send('/start',b'{}',{'Origin':'https://teyza.co.za'})==409
        assert send('/start',b'{}',{'Origin':'https://example.invalid'})==400
        import hmac
        body=json.dumps({'event':'zero_charge_authorization.success','data':{'accessCode':'ARC_demo123'}}).encode()
        assert send('/event',body,{})==400
        signature=hmac.digest(b'fixture',body,'sha512').hex()
        assert send('/event',body,{'X-Paystack-Signature':signature})==200
        print('Nginx, nonce-protected card form, origin checks and webhook signature passed on loopback.')
    finally:
        for process in (proxy,node):process.terminate();process.wait(timeout=5)
