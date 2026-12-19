#!/usr/bin/env python3
"""Welcome verified new owners and explain mobile/password sign-in; no database or ingress changes."""
import argparse,hashlib,json,os,re,stat,subprocess,sys,tempfile,shutil
from pathlib import Path
ROOT='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
W='web/app-first/public/'
SITE=Path('/opt/teyza-agent-site-125')
ORIGIN='https://teyza.co.za'
TARGETS={'agent-native-owner.html': ('agent-pilot-owner-evidence-v4.html', 'aed9dbc12e74aae27c90db99dab372dc4b0471b1989871428b7108e65d6ffb8f'), 'js/agent-native-pilot-owner-evidence-v2.mjs': ('js/agent-native-pilot-owner-evidence-v4.mjs', '1e6774f58ca237bac3426e8b5c6e425a0c9b0e269a555fcf6f096592dbc73e12')}
PINS={'web/app-first/public/agent-pilot-owner-evidence-v4.html': '1bb3a537e0e149866c9afa199b064c6bb3932231ed061bdefec6d1ab4459bbdc', 'web/app-first/public/js/agent-native-pilot-owner-evidence-v4.mjs': '1d8eb512560c7e75476cac6aa7e0d2b9740f922839c71c941af645bc810a0c3f', 'web/app-first/public/js/agent-native-owner-welcome.test.mjs': 'd4090f599fa2fccdd4941539c1d48f080bd8afe004eeff7854671d401cebe4c7', 'web/app-first/public/js/agent-native-api.mjs': '1eb68f32d70f627bdfba07c319a94e1d39c84a8891eed328f672bea873435e61', 'web/app-first/public/js/agent-native-evidence-capture.mjs': '06689dbeca563210c79cc35dc99ba13fca6649aba4cbc4bb5d5b701090384ed4'}
def req(v,m):
    if not v:raise RuntimeError(m)
def run(a):
    p=subprocess.run(a,capture_output=True,timeout=60)
    req(p.returncode==0,a[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def sha(b):return hashlib.sha256(b).hexdigest()
def get(url,header=False):
    return run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','--proto','=https','-fsS','--max-time','15']+(['-D','-','-o','/dev/null'] if header else [])+[url])
def check():
    flags=json.loads(get(ORIGIN+'/api/registration/v1/agent-native/readiness'))
    req(flags.get('native') is True and flags.get('agentLoginEnabled') is True and flags.get('enabled') is False and flags.get('ownerLoginEnabled') is False and 'pilotEnabled' in flags,'Restricted readiness flags differ')
    h=get(ORIGIN+'/agent-native-owner.html',True).decode().lower()
    req('permissions-policy: camera=(self)' in h,'Existing owner camera policy differs')
    states=[]
    for dest,(src,old) in TARGETS.items():
        p=SITE/dest;s=p.lstat()
        req(stat.S_ISREG(s.st_mode) and p.resolve()==p and s.st_uid==0 and not s.st_mode&0o022,'Unexpected protected source')
        data=p.read_bytes();d=sha(data)
        req(d in (old,PINS[W+src]),'Unexpected owner UI source: '+dest)
        req(get(ORIGIN+'/'+dest)==data,'Live asset differs from disk: '+dest)
        states.append(d==PINS[W+src])
    req(all(states) or not any(states),'Partial owner welcome UI update')
    return all(states)
def atom(path,data,mode):
    fd,n=tempfile.mkstemp(dir=path.parent,prefix='.owner-welcome-')
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.chmod(n,mode);os.chown(n,0,0);os.replace(n,path)
    finally:
        if os.path.exists(n):os.unlink(n)
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser();p.add_argument('mode',choices=('preflight','install','verify'));p.add_argument('--ref',required=True);a=p.parse_args()
    req(os.geteuid()==0 and re.fullmatch(r'[a-f0-9]{40}',a.ref),'Root and immutable ref required')
    done=check()
    if a.mode=='verify':
        req(done,'Owner welcome is not installed')
        print('VERIFIED_OWNER_WELCOME_READY; MOBILE_PASSWORD_SIGN_IN_EXPLAINED; PILOT_UNCHANGED; NO_SMS_OR_PAYMENT_SENT');return
    with tempfile.TemporaryDirectory(prefix='teyza-owner-welcome-') as tmp:
        stage=Path(tmp)
        for src,digest in PINS.items():
            data=run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','100000',ROOT+a.ref+'/'+src])
            req(sha(data)==digest,'Pinned source differs: '+src)
            f=stage/src;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(data)
        pid=run(['systemctl','show','teyza-agent-native-125.service','-p','MainPID','--value']).decode().strip()
        node=os.readlink('/proc/'+pid+'/exe')
        run([node,'--test',str(stage/(W+'js/agent-native-owner-welcome.test.mjs'))])
        print('PASS: exact live UI, camera policy, new owner welcome and duplicate/invalid OTP fixtures',flush=True)
        if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        if not done:
            req(not check(),'Concurrent owner UI change')
            backup=Path(tempfile.mkdtemp(prefix='teyza-owner-welcome-125-',dir='/root'))
            modes={}
            for i,d in enumerate(TARGETS):
                modes[d]=stat.S_IMODE((SITE/d).stat().st_mode);shutil.copyfile(SITE/d,backup/str(i));(backup/str(i)).chmod(0o600)
            print('Private UI rollback backup:',backup,flush=True)
            try:
                for d,(src,_) in TARGETS.items():atom(SITE/d,(stage/(W+src)).read_bytes(),modes[d])
                req(check(),'Live updated owner UI not verified')
            except Exception:
                for i,d in enumerate(TARGETS):atom(SITE/d,(backup/str(i)).read_bytes(),modes[d])
                raise
        print('VERIFIED_OWNER_WELCOME_READY; MOBILE_PASSWORD_SIGN_IN_EXPLAINED; PILOT_UNCHANGED; NO_SMS_OR_PAYMENT_SENT')
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
