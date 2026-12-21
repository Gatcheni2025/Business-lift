#!/usr/bin/env python3
"""Pinned UI-only patch; preserves owner sessions, payments and Admin decisions."""
import argparse, hashlib, os, re, stat, subprocess, tempfile
from pathlib import Path
SITE=Path('/opt/teyza-agent-site-125')
BASE='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
WEB='web/app-first/public/'
FILES={
 'agent-native-owner.html':('agent-owner-entry-127.html','85c274201db75ef1e712bbecd0a7e34afdc0590a','5fe601cd380557b7fb7563b0e783ea7310d0237b'),
 'js/agent-owner-entry-127.mjs':('js/agent-owner-entry-127.mjs','85d56395aa3208e1324c1fc48db3cf2781e63ac5','36098a782fa678056e423f00ae0fec11ef19a80a'),
 'js/agent-native-pilot-owner-evidence-v2.mjs':('js/agent-native-release-owner-v1.mjs','767c2b6c5974157c88bc5055911d0f73369b1da8','127a9d570d87a359463973d5596eedc41ba90062'),
}
def require(v,m):
    if not v:raise RuntimeError(m)
def run(args):
    p=subprocess.run(args,capture_output=True,timeout=60)
    require(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def blob(b):return hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()
def web(name):return run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-fsS','--max-time','15','https://teyza.co.za/'+name])
def read(p):
    s=p.lstat();require(stat.S_ISREG(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022,'Unsafe live asset '+p.name)
    return p.read_bytes(),stat.S_IMODE(s.st_mode),s.st_gid
def write(p,b,m,g):
    fd,tmp=tempfile.mkstemp(dir=p.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(b);f.flush();os.fchown(f.fileno(),0,g);os.fchmod(f.fileno(),m);os.fsync(f.fileno())
        os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['preflight','install','verify']);p.add_argument('--ref',required=True);a=p.parse_args()
    require(os.geteuid()==0 and re.fullmatch('[0-9a-f]{40}',a.ref),'Root and pinned source required')
    new={}
    for name,(src,_,sha) in FILES.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','45',BASE+a.ref+'/'+WEB+src])
        require(blob(b)==sha,'Pinned source differs: '+src)
        if name.endswith('evidence-v2.mjs'):b=b.replace(b'./agent-native-evidence-capture.mjs',b'./agent-native-evidence-capture.mjs?wizard=126')
        new[name]=b
    def verify():
        for name,b in new.items():
            require(read(SITE/name)[0]==b and web(name+'?v=134')==b,'Live asset differs: '+name)
        require(web('agent-native-owner.html?selling=return')==new['agent-native-owner.html'],'Payment return page differs')
        require(web('agent-native-owner.html?selling=cancel')==new['agent-native-owner.html'],'Payment cancel page differs')
    if a.mode=='verify':
        verify();print('OWNER_APPROVAL_UI_READY; DEVICE_TEST_PENDING; NO_ACCOUNT_OR_PAYMENT_CHANGE');return
    old={}
    for name,(_,sha,_) in FILES.items():
        old[name]=read(SITE/name)
        require(blob(old[name][0])==sha,'Existing asset differs: '+name+' '+blob(old[name][0])+' (Build 133 VPS patch must be installed first)')
        require(web(name)==old[name][0],'Existing live response differs: '+name)
    with tempfile.TemporaryDirectory() as d:
        for name,b in new.items():
            if name.endswith('.mjs'):
                f=Path(d)/Path(name).name;f.write_bytes(b);run(['node','--check',str(f)])
    require(b'name="confirm"' not in new['agent-native-owner.html'],'Extra listing checkbox remains')
    require(b'Your business is accepted' in new['js/agent-native-pilot-owner-evidence-v2.mjs'],'Approval heading absent')
    print('PASS: exact Build 133 web assets, syntax and both payment return paths preserved',flush=True)
    if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
    backup=Path(tempfile.mkdtemp(prefix='teyza-owner-approval-134-',dir='/root'))
    for name,(b,_,_) in old.items():(backup/Path(name).name).write_bytes(b)
    print('Private rollback backup:',backup,flush=True)
    require(all(read(SITE/name)==v for name,v in old.items()),'Concurrent source change')
    try:
        for name,b in new.items():write(SITE/name,b,old[name][1],old[name][2])
        verify()
    except BaseException:
        for name,(b,m,g) in old.items():write(SITE/name,b,m,g)
        print('PREVIOUS_WEB_ASSETS_RESTORED');raise
    print('OWNER_APPROVAL_UI_READY; DEVICE_TEST_PENDING; NO_ACCOUNT_OR_PAYMENT_CHANGE')
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__);raise SystemExit(1)
