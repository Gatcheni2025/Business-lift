#!/usr/bin/env python3
"""Approved native owner location followup. No public release or payment change."""
import argparse, hashlib, json, os, pathlib, re, stat, subprocess, tempfile, time
FILES=json.loads(r'''[["services/teyza-vps-registration/agent-assist/native-http.cjs", "7ff3c51056cdabbaecc28f03e8e09bc1c2971f28", "/opt/teyza-agent-native-125/native-http.cjs", "bdd509385728b5f576a24e275eed2fb7e89f2e3e"], ["services/teyza-vps-registration/agent-assist/native-owner-pilot-ingress.cjs", "4897110fe9541d94043861672c86bdabb28057bf", "/opt/teyza-agent-native-125/native-owner-pilot-ingress.cjs", "d2b147923f8c4572f04ddcadcb21225280760c42"], ["services/teyza-vps-registration/agent-assist/native-pending-runtime.cjs", "ca94251170f277e5749073e932666b7392278379", "/opt/teyza-agent-native-125/native-pending-runtime.cjs", "ccc9d36bed24cc4ad00b1c9e83c64fd3ac0e71cb"], ["services/teyza-vps-registration/agent-assist/native-owner-release-gate.cjs", "939386dcfa2526fb29e6fbcd2f792cadf919825d", "/opt/teyza-agent-native-125/native-owner-release-gate.cjs", "fbe5ed5fa465ec9815b78d3f3d3fa5bf4f655795"], ["services/teyza-vps-registration/agent-assist/native-owner-location-128.sql", "87fbc513c987fc770083f8daaaf8c23d6cd6ec66", null, null]]''')
SERVICE='teyza-agent-native-125.service'
SITE='/opt/teyza-agent-site-125/'
NG=pathlib.Path('/etc/nginx/teyza-agent-native-125-location.conf')
BASE='https://teyza.co.za/'
API='api/registration/v1/agent-native/'
NODE='/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node'
def require(condition,message):
    if not condition: raise RuntimeError(message)
def run(args, data=None):
    r=subprocess.run(args,input=data,capture_output=True,timeout=90)
    if r.returncode:
        raise RuntimeError(str(args[0])+' failed ('+str(r.returncode)+')')
    return r.stdout
def blob(b): return hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()
def sql(data): return run(['runuser','-u','postgres','--','psql','-X','-d','teyza_staff','-v','ON_ERROR_STOP=1','-P','pager=off'],data)
def web(path,post=False):
    args=['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-sS','--max-time','15','-w','\n%{http_code}']
    if post: args+=['-X','POST','-H','Origin: https://teyza.co.za','-H','Content-Type: application/json','--data','{}']
    b,status=run(args+[BASE+path]).rsplit(b'\n',1)
    return int(status),b
def readiness():
    s,b=web(API+'readiness')
    require(s==200,'Readiness unavailable (HTTP '+str(s)+')')
    return json.loads(b)
def protect(p):
    require(p.parent.resolve()==p.parent,'Symlink directory: '+p.name)
    st=p.lstat()
    require(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,'Unsafe file: '+p.name)
def write(p,b,mode=0o644,gid=0):
    fd,f=tempfile.mkstemp(dir=p.parent,prefix='.teyza-127-')
    try:
        with os.fdopen(fd,'wb') as out:
            out.write(b);out.flush();os.fchown(out.fileno(),0,gid);os.fchmod(out.fileno(),mode);os.fsync(out.fileno())
        os.replace(f,p)
    finally:
        if os.path.exists(f): os.unlink(f)
def nginx_patch(b):
    text=b.decode()
    src=API+'owner_status'
    dst=API+'owner_location'
    marker='location = /'+src+' {'
    require(text.count(marker)==1 and dst not in text,'Owner location ingress anchor differs')
    start=text.index(marker)
    end=text.index('\n}',start)+2
    block=text[start:end]
    for anchor in ('proxy_pass http://127.0.0.1:18426;', 'proxy_set_header X-Teyza-Agent-Source $remote_addr;', 'proxy_set_header X-Teyza-Agent-Ingress ', 'limit_req zone=teyza_agent_native_125', 'access_log off;', 'client_max_body_size 8k;'):
        require(anchor in block,'Owner ingress protection differs')
    require(block.count(src)==1,'Owner route path count differs')
    return (text[:end]+'\n\n'+block.replace(src,dst)+text[end:]).encode()
def service_status():
    return run(['systemctl','show',SERVICE,'-p','ActiveState','-p','SubState','-p','Result','-p','ExecMainStatus']).decode().strip().replace('\n','; ')
def wait_readiness():
    deadline=time.monotonic()+100
    last='not ready'
    while time.monotonic()<deadline:
        try:
            r=readiness()
            if r.get('agentLoginEnabled') is True: return r
            last='Agent sign-in is not ready'
        except (RuntimeError,ValueError,subprocess.TimeoutExpired) as exc:
            last=str(exc)
        time.sleep(3)
    raise RuntimeError(last+'; '+service_status())
def prepare(ref):
    require(re.fullmatch('[a-f0-9]{40}',ref),'Pinned commit required')
    require(run(['systemctl','is-active',SERVICE]).strip()==b'active','Owner service inactive')
    require(run(['systemctl','show',SERVICE,'-p','WorkingDirectory','--value']).strip()==b'/opt/teyza-agent-native-125','Service directory differs')
    prior=readiness();require(prior.get('agentLoginEnabled') is True,'Agent readiness differs')
    old={};new={};migration=None
    with tempfile.TemporaryDirectory() as d:
        for source,digest,target,previous in FILES:
            raw=run(['curl','--disable','--proto','=https','-fsS','--max-time','60','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/'+source])
            require(blob(raw)==digest,'Pinned source differs: '+source)
            if target is None: migration=raw;continue
            p=pathlib.Path(target)
            if previous:
                protect(p);b=p.read_bytes()
                require(blob(b)==previous,'Installed source differs: '+p.name+' '+blob(b))
                old[p]=(b,stat.S_IMODE(p.stat().st_mode),p.stat().st_gid)
                if target.startswith(SITE): require(web(target[len(SITE):])==(200,b),'Live web source differs')
            else:
                require(not p.exists() and not p.is_symlink(),'New file already exists')
                old[p]=None
            if p.suffix in ('.cjs','.mjs'):
                f=pathlib.Path(d)/p.name;f.write_bytes(raw);run([NODE,'--check',str(f)])
            new[p]=raw
    protect(NG)
    b=NG.read_bytes()
    old[NG]=(b,stat.S_IMODE(NG.stat().st_mode),NG.stat().st_gid)
    new[NG]=nginx_patch(b)
    require(migration and migration.count(b'COMMIT;')==1,'Migration transaction differs')
    sql(migration.replace(b'COMMIT;',b'ROLLBACK;'))
    print('PASS: pinned runtime, restricted owner ingress, syntax and rollback-only location migration')
    return prior,old,new,migration
def verify(prior=None):
    r=readiness()
    require(r.get('agentLoginEnabled') is True,'Agent sign-in unavailable')
    require(r.get('approvedOwnerLoginEnabled') is True or r.get('enabled') is True,'Approved owner readiness absent')
    if prior:
        for key in ('enabled','ownerLoginEnabled'):
            require(r.get(key)==prior.get(key),'Public release flags changed')
    for source,digest,target,_ in FILES:
        if target:
            p=pathlib.Path(target);protect(p)
            require(blob(p.read_bytes())==digest,'Installed hash differs: '+p.name)
            if target.startswith(SITE):
                require(web(target[len(SITE):]+'?v=127')==(200,p.read_bytes()),'Published asset differs: '+p.name)
    protect(NG)
    require(NG.read_text().count('location = /'+API+'owner_location {')==1,'Owner location route missing')
    status,_=web(API+'owner_location',True)
    if status==429:
        time.sleep(35)
        status,_=web(API+'owner_location',True)
    require(status in (401,403),'Unauthenticated owner access differs (HTTP '+str(status)+')')
    print('NATIVE_OWNER_LOCATION_READY; NO PUBLIC RELEASE OR PAYMENT CHANGE')
def audit():
    print('Readiness:',json.dumps(readiness(),sort_keys=True))
    print(sql(b"""BEGIN READ ONLY;
SELECT count(*) FILTER (WHERE f.state='approved') AS approved_agent_free,
 count(*) FILTER (WHERE f.state='approved' AND teyza_agent_assist.native_approved_owner_127(b.uid)) AS eligible_owners,
 count(*) FILTER (WHERE f.state='approved' AND teyza_registration.commerce_listing_active(f.registration_id)) AS active_listings,
 count(*) FILTER (WHERE f.state='approved' AND jsonb_typeof(a.record#>'{location,latitude}')='number' AND jsonb_typeof(a.record#>'{location,longitude}')='number') AS recorded_coordinates
 FROM teyza_agent_assist.owner_bindings b
 JOIN teyza_registration.public_final_submissions f ON f.intake_id=b.intake_id AND f.mode='agent_free'
 LEFT JOIN teyza_registration.applications a ON a.registration_id=f.registration_id;
COMMIT;""").decode())
    for route in ('.well-known/apple-app-site-association','.well-known/assetlinks.json'):
        s,b=web(route);print(route,'HTTP',s,'invitation path mentioned:',b'/agent-native-owner.html' in b)
    print('Map publication and installed-device app link still require live verification.')
def main():
    ap=argparse.ArgumentParser();ap.add_argument('action',choices=['preflight','install','verify','audit']);ap.add_argument('--ref')
    args=ap.parse_args();require(os.geteuid()==0,'Run as root');os.umask(0o077)
    if args.action=='verify': verify();return
    if args.action=='audit': audit();return
    prior,old,new,migration=prepare(args.ref)
    if args.action=='preflight': print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
    backup=pathlib.Path(tempfile.mkdtemp(prefix='/root/teyza-owner-location-128-'))
    for p,entry in old.items():
        if entry is not None: (backup/p.name).write_bytes(entry[0])
    (backup/'manifest.json').write_text(json.dumps([{'path':str(p),'copy':p.name,'mode':entry[1],'gid':entry[2]} for p,entry in old.items() if entry is not None]))
    (backup/'schema.sql').write_bytes(run(['runuser','-u','postgres','--','pg_dump','-d','teyza_staff','--schema-only','-n','teyza_agent_assist','-n','teyza_registration']))
    print('Private rollback backup:',backup,flush=True)
    sql(migration)
    require(all(p.read_bytes()==entry[0] if entry else not p.exists() and not p.is_symlink() for p,entry in old.items()),'Concurrent source change')
    try:
        run(['systemctl','stop',SERVICE])
        for p,b in new.items():
            entry=old[p];write(p,b,entry[1] if entry else 0o644,entry[2] if entry else 0)
        run(['nginx','-t'])
        run(['systemctl','start',SERVICE])
        run(['systemctl','reload','nginx'])
        wait_readiness()
        verify(prior)
    except Exception:
        run(['systemctl','stop',SERVICE])
        for p,entry in old.items():
            if entry: write(p,*entry)
            elif p.exists(): p.unlink()
        run(['nginx','-t'])
        run(['systemctl','start',SERVICE])
        run(['systemctl','reload','nginx'])
        wait_readiness()
        print('PREVIOUS_OWNER_RUNTIME_RESTORED; LOCATION_DATABASE_FOUNDATION_RETAINED')
        raise
if __name__=='__main__':
    try: main()
    except Exception as err: raise SystemExit('STOPPED: '+str(err))
