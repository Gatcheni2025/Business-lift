#!/usr/bin/env python3
"""Staged app handoff and approved-owner profile. No public release or payment change."""
import argparse, hashlib, json, os, pathlib, re, stat, subprocess, tempfile, time
FILES=json.loads(r'''[["services/teyza-vps-registration/agent-assist/owner-password.cjs","4e9cd8ab74220fead7023bfaac5fa4984c5cdbc6","/opt/teyza-agent-native-125/owner-password.cjs","b0a2ab6c3891ef1b3e6e16e94de7e844177e60c4"],["services/teyza-vps-registration/agent-assist/native-owner-login.cjs","35e86665ef03531a9a29de20253cee120e6c22b0","/opt/teyza-agent-native-125/native-owner-login.cjs","855001c0c03f69f22d751c4ad1784c629471a376"],["services/teyza-vps-registration/agent-assist/native-pending-runtime.cjs","ccc9d36bed24cc4ad00b1c9e83c64fd3ac0e71cb","/opt/teyza-agent-native-125/native-pending-runtime.cjs","a20edf07f67b9e7f4ea1959346f6c0a298a02e3e"],["services/teyza-vps-registration/agent-assist/native-owner-release-gate.cjs","fbe5ed5fa465ec9815b78d3f3d3fa5bf4f655795","/opt/teyza-agent-native-125/native-owner-release-gate.cjs","dca92d8b843e1a9958163cd4580e6d5de5780d72"],["services/teyza-vps-registration/agent-assist/native-owner-release-main.cjs","decb4e162ce87d178ab73d3bd3b54a1600e4b732","/opt/teyza-agent-native-125/native-agent-main.cjs","1783340a36bafa9cc6f97b2701e9539476b10293"],["services/teyza-vps-registration/agent-assist/native-case-repository.cjs","8f5d5565a895e9af0e4f89d35668da1d22503488","/opt/teyza-agent-native-125/native-case-repository.cjs","3c898d8bb4c73b36d81e21aacce185c0112ded59"],["services/teyza-vps-registration/agent-assist/native-owner-profile-127.sql","2ace182f6e9052e019d51af310d2013dc15464fb",null,null],["web/app-first/public/js/agent-owner-entry-127.mjs","8c639e91643068268f467d78a347f12ec0413e3c","/opt/teyza-agent-site-125/js/agent-owner-entry-127.mjs",null],["web/app-first/public/agent-owner-entry-127.html","f585013a920729e20b8c04e8a0ac9c714acc26e0","/opt/teyza-agent-site-125/agent-native-owner.html","58629db47c564f5ca38cc500721f91bae038b43b"]]''')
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
    # Copy only the existing static JavaScript route; never alter API ingress.
    text=b.decode()
    src='js/agent-native-pilot-owner-evidence-v2.mjs'
    dst='js/agent-owner-entry-127.mjs'
    marker='location = /'+src+' {'
    require(text.count(marker)==1 and dst not in text,'Static module ingress anchor differs')
    start=text.index(marker)
    end=text.index('\n}',start)+2
    block=text[start:end]
    for anchor in ('alias '+SITE+src+';','default_type "application/javascript"', 'limit_except GET { deny all; }','Content-Security-Policy','no-store','nosniff'):
        require(anchor in block,'Static module protection differs: '+anchor)
    require(block.count(src)==2,'Static module path count differs')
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
    print('PASS: pinned runtime, existing web asset, restricted static ingress, syntax and rollback-only owner profile migration')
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
    require(NG.read_text().count('location = /js/agent-owner-entry-127.mjs {')==1,'Static entry module route missing')
    status,_=web(API+'owner_status',True)
    if status==429:
        time.sleep(35)
        status,_=web(API+'owner_status',True)
    require(status in (401,403),'Unauthenticated owner access differs (HTTP '+str(status)+')')
    print('APP_HANDOFF_AND_APPROVED_OWNER_PROFILE_READY; NO PUBLIC RELEASE OR PAYMENT CHANGE')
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
    backup=pathlib.Path(tempfile.mkdtemp(prefix='/root/teyza-owner-profile-127-'))
    for p,entry in old.items():
        if entry is not None: (backup/p.name).write_bytes(entry[0])
    (backup/'manifest.json').write_text(json.dumps([{'path':str(p),'copy':p.name,'mode':entry[1],'gid':entry[2]} for p,entry in old.items() if entry is not None]))
    (backup/'schema.sql').write_bytes(run(['runuser','-u','postgres','--','pg_dump','-d','teyza_staff','--schema-only','-n','teyza_agent_assist']))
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
        print('PREVIOUS_RUNTIME_AND_WEB_RESTORED; PROFILE_DATABASE_FOUNDATION_RETAINED')
        raise
if __name__=='__main__':
    try: main()
    except Exception as err: raise SystemExit('STOPPED: '+str(err))
