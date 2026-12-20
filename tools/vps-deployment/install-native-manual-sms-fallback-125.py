#!/usr/bin/env python3
"""Stage one explicitly requested SMS per invitation. No public release or message."""
import argparse,hashlib,os,re,runpy,stat,sys,tempfile,time
from pathlib import Path
ROOT='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
S='services/teyza-vps-registration/agent-assist/'
W='web/app-first/public/'
R=Path('/opt/teyza-agent-native-125')
SITE=Path('/opt/teyza-agent-site-125')
HELP=Path('/root/teyza-owner-release-runtime-125.py')
PINS={
 S+'native-registration.cjs':'706ea47e15500c13c126e9940b1829587eaead80',
 S+'native-case-repository.cjs':'3c898d8bb4c73b36d81e21aacce185c0112ded59',
 S+'native-manual-sms-fallback.sql':'2106361acf33dd3772fa8b379f74bbc707c41076',
 S+'native-manual-sms-fallback.test.cjs':'14d10e69b46d7eea5583cd0180e15800984d352e',
 W+'agent-pilot-owner-review-v5.html':'75284182435d209cac4f9ed004e67aa6fba4e7c9',
 W+'js/agent-native-release-owner-v1.mjs':'ab5ce78863fb3084b15e769c521292d8706c3a65',
}
def blob(b):return hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def helper():
    st=HELP.lstat()
    need(stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022 and HELP.resolve()==HELP and blob(HELP.read_bytes())=='935435e0544a93041a654c44c62b3cc4a6ceca75','Pinned owner deployment helper differs')
    return runpy.run_path(str(HELP))
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['preflight','install','verify']);p.add_argument('--ref',required=True);a=p.parse_args()
    need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and pinned commit required')
    o=helper();run=o['run'];closed=o['closed'];regular=o['regular'];atom=o['atom'];service=o['SERVICE'];prop=o['prop']
    closed()
    src={}
    for path,digest in PINS.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','45',ROOT+a.ref+'/'+path]);need(blob(b)==digest,'Pinned source differs: '+path);src[path]=b
    html=src[W+'agent-pilot-owner-review-v5.html'].replace(b'/js/agent-native-pilot-owner-review-v5.mjs',b'/js/agent-native-pilot-owner-evidence-v2.mjs')
    new={R/'native-registration.cjs':src[S+'native-registration.cjs'],R/'native-case-repository.cjs':src[S+'native-case-repository.cjs'],SITE/'agent-native-owner.html':html,SITE/'js/agent-native-pilot-owner-evidence-v2.mjs':src[W+'js/agent-native-release-owner-v1.mjs']}
    oldpins={R/'native-registration.cjs':o['PINS'][S+'native-registration.cjs'],R/'native-case-repository.cjs':o['DEPS']['native-case-repository.cjs'],SITE/'agent-native-owner.html':'973e9dce96ea8f74366d22175f0692818458e87a',SITE/'js/agent-native-pilot-owner-evidence-v2.mjs':o['PINS'][W+'js/agent-native-release-owner-v1.mjs']}
    sql=src[S+'native-manual-sms-fallback.sql'];need(sql.count(b'\nCOMMIT;\n')==1,'SQL transaction differs')
    db=['runuser','-u','postgres','--','psql','-X','-w','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1']
    checksql="SELECT to_regprocedure('teyza_agent_assist.native_case_sms_reserve(text,text)') IS NOT NULL AND to_regprocedure('teyza_agent_assist.native_case_sms_finish(uuid,uuid,text)') IS NOT NULL"
    def verify():
        closed()
        for path,b in new.items():
            regular(path);need(path.read_bytes()==b,'Installed source differs: '+path.name)
            if path.is_relative_to(SITE):need(o['get']('/'+str(path.relative_to(SITE)))==b,'Published owner asset differs')
        need(run(db+['-c',checksql]).strip()==b't','Manual SMS database functions absent')
        need(o['get'](o['PREFIX']+'owner_otp',True).endswith(b'\n503'),'Closed owner gate differs')
    if a.mode=='verify':
        verify();print('MANUAL_SMS_FALLBACK_STAGED; PUBLIC_REGISTRATION_CLOSED; NO_MESSAGE_SENT');return
    old={}
    for path,digest in oldpins.items():
        mode=regular(path);b=path.read_bytes();need(blob(b)==digest,'Existing source differs: '+path.name);old[path]=(b,mode)
    # Pin every existing dependency, not only the files being replaced.
    for name,digest in o['DEPS'].items():
        path=R/name;regular(path);need(blob(path.read_bytes())==digest,'Existing dependency differs: '+name)
    for name,path in o['SOURCES'].items():
        target=R/name;regular(target);need(blob(target.read_bytes())==o['PINS'][S+path],'Existing staged service differs: '+name)
    pid=prop('MainPID');node=os.readlink('/proc/'+pid+'/exe')
    with tempfile.TemporaryDirectory() as d:
        stage=Path(d)
        for name in {*o['DEPS'],*o['SOURCES']}:
            path=R/name;(stage/name).write_bytes(new.get(path,path.read_bytes()))
        (stage/'native-manual-sms-fallback.test.cjs').write_bytes(src[S+'native-manual-sms-fallback.test.cjs'])
        run([node,'--test',stage/'native-manual-sms-fallback.test.cjs'])
        path=stage/'owner.mjs';path.write_bytes(new[SITE/'js/agent-native-pilot-owner-evidence-v2.mjs']);run([node,'--check',path])
    run(db,sql.replace(b'\nCOMMIT;\n',b'\nROLLBACK;\n'))
    print('PASS: pinned sources, closed gate, rollback-only SQL and fallback route tests',flush=True)
    if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
    backup=Path(tempfile.mkdtemp(prefix='teyza-manual-sms-125-',dir='/root'))
    for i,(path,(b,mode)) in enumerate(old.items()):(backup/str(i)).write_bytes(b)
    import json
    (backup/'manifest.json').write_text(json.dumps([{'path':str(path),'mode':mode,'copy':str(i)} for i,(path,(b,mode)) in enumerate(old.items())]))
    print('Private rollback backup:',backup,flush=True)
    need(prop('MainPID')==pid and all(path.read_bytes()==b for path,(b,_) in old.items()),'Concurrent service or source change')
    run(db,sql)
    try:
        run(['systemctl','stop',service])
        for path,b in new.items():atom(path,b,old[path][1])
        run(['systemctl','start',service])
        # Avoid repeated public probes and exhausted nginx rate limits.
        time.sleep(35);verify()
    except BaseException:
        run(['systemctl','stop',service])
        for path,(b,mode) in old.items():atom(path,b,mode)
        run(['systemctl','start',service]);print('PREVIOUS_RUNTIME_RESTORED; ADDITIVE_SQL_RETAINED',flush=True);raise
    print('MANUAL_SMS_FALLBACK_STAGED; PUBLIC_REGISTRATION_CLOSED; NO_MESSAGE_SENT')
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,file=sys.stderr);sys.exit(1)
