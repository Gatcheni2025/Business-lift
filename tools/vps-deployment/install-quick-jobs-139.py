#!/usr/bin/env python3
"""Install isolated Work routes on the existing VPS; leave other commerce untouched."""
import argparse, os, re, runpy, json, stat, sys, tempfile, time
from pathlib import Path
from html.parser import HTMLParser
PRIOR=Path('/root/teyza-storefront-135.py')
STAFF=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
STAFF_SVC='teyza-staff.service'
FILES={'agent-139.sql': '4ca1e3f7669cc971d4061526e9d91576bea1901d', 'agent-ingress-139.cjs': '886809d6bb00a7a27e1d29363f8f073e748529aa', 'agent-admin-139.js': '7ad00b25e8b87c222737eb431c0dc75c90cbc10e', 'work-admin-ui.js': 'c0778e3dca0bdbbe1a25f1f97676d216f7148686'}
def main():
    ap=argparse.ArgumentParser();ap.add_argument('mode',choices=['preflight','install','verify']);ap.add_argument('--ref',required=True);a=ap.parse_args()
    assert os.geteuid()==0 and re.fullmatch('[0-9a-f]{40}',a.ref),'Root and immutable ref required'
    os.umask(0o077)
    import hashlib
    raw=PRIOR.read_bytes();assert hashlib.sha1(('blob '+str(len(raw))+'\0').encode()+raw).hexdigest()=='2dec33fc4a9bb8b85ea0b983429dc7665be96c73','Prior installer differs'
    m=runpy.run_path(str(PRIOR))
    run,safe,write,req,psql,pid,live,health,replace,h=(m[k] for k in ('run','safe','write','require','psql','pid','live','health','replace','hash_'))
    entry,active,svc=m['ENTRY'],m['ACTIVE'],m['SERVICE']
    route=m['REAL']/'agent-assist/work-ingress.cjs'
    gw=STAFF/'gateway.cjs'
    def prop(service,key):return run(['systemctl','show','--no-pager',service,'-p',key,'--value']).decode().strip()
    req(prop(STAFF_SVC,'WorkingDirectory')==str(STAFF) and prop(STAFF_SVC,'User')=='teyza_staff_app','Admin service binding differs')
    class Index(HTMLParser):
        def __init__(self):super().__init__();self.scripts=[]
        def handle_starttag(self,tag,attrs):
            if tag=='script' and dict(attrs).get('src'):self.scripts.append(dict(attrs)['src'])
    p=Index();p.feed(safe(STAFF/'index.html').decode())
    gateway=safe(gw)
    paths=[]
    for src in p.scripts:
        if not src.startswith('/admin/'):continue
        matches=re.findall(r"['\"]"+re.escape(src)+r"['\"]\s*:\s*\[\s*['\"]([a-zA-Z0-9_.-]+\.js)['\"]",gateway.decode())
        for name in matches:
            f=STAFF/name
            if b'teyzaResetAcquisitionOverview();' in safe(f):paths.append(f)
    req(len(set(paths))==1,'Active Admin Work integration asset not uniquely located')
    ui=paths[0]
    origins={f:safe(f) for f in (route,ui)}
    source={}
    with tempfile.TemporaryDirectory() as tmp:
        for name,expected in FILES.items():
            b=run(['curl','--disable','-fsSL','--max-time','60',m['BASE']+a.ref+'/services/teyza-vps-registration/work/'+name])
            req(h(b)==expected,'Pinned source differs: '+name);source[name]=b;(Path(tmp)/name).write_bytes(b)
        node=os.readlink('/proc/'+pid()+'/exe')
        def anon():
            raw=run(['curl','--disable','--noproxy','*','-sS','--max-time','8','-w','\n%{http_code}','-H','Content-Type: application/json','-H','X-Teyza-Work: 1','--data','{"action":"jobs","data":{"query":""}}','http://127.0.0.1:18791/api/commerce/v1'])
            body,code=raw.rsplit(b'\n',1)
            req(code==b'401' and b'Teyza Work request unavailable.' in body,'Work anonymous denial differs')

        req(b'work_admin_136' in gateway,'Work Admin gateway missing')
        for f in ('agent-admin-139.js','agent-ingress-139.cjs'):run([node,'--check',str(Path(tmp)/f)])
        sql=source['agent-139.sql']
        before=origins[route]
        print('Live Work route:',h(before),flush=True)
        req(live(pid(),route)==before,'Running merchant and host Work routes differ')
        anchor=b'const valid=(a,d)=>{'
        rule=b"if(a==='agent_apply')return exact(d,['message'])&&str(d.message,1,1000);"
        req(rule in source['agent-ingress-139.cjs'],'Unexpected rule')
        req(all(k in before for k in (anchor,b'!valid(b.action,b.data)',b'teyza_registration.work_136(',b'profile_save',b'const exact=',b'const str=')),'Unrecognised Work validator or dispatch; no patch')
        req(b'agent_apply' not in before or before.count(rule)==1,'Different application rule present')
        expected=before if rule in before else replace(before,anchor,anchor+b'\n '+rule)
        run([node,'--check','-'],expected)
        def verify():
            health();anon()
            req(rule in expected and live(pid(),route)==expected,'Ingress differs')
            req(source['agent-admin-139.js'] in live(prop(STAFF_SVC,'MainPID'),ui),'Admin UI differs')
            req(psql(b"SELECT to_regclass('teyza_work.agent_applications') IS NOT NULL;").strip()==b't','Inbox table missing')
            print('AGENT_APPLICATIONS_READY; NO PAYMENT OR AGENT APPROVAL CHANGE')
        if a.mode=='verify':verify();return
        req(before!=expected,'Application rule already installed; use verify')
        changed={route:expected,ui:replace(origins[ui],source['work-admin-ui.js'],source['agent-admin-139.js'])}
        run([node,'--check','-'],changed[ui])
        health();anon()
        psql(sql.replace(b'COMMIT;',b'ROLLBACK;'))
        print('PASS: Work route, Admin bundle and rollback-only database preflight')
        if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        backup=Path(tempfile.mkdtemp(prefix='teyza-quick-jobs-139-',dir='/root'))
        modes={f:(stat.S_IMODE(f.stat().st_mode),f.stat().st_gid) for f in origins}
        for f,b in origins.items():(backup/f.name).write_bytes(b)
        print('Private rollback backup:',backup,flush=True)
        req(all(safe(f)==b for f,b in origins.items()),'Concurrent source change')
        psql(sql)
        try:
            for f,b in changed.items():write(f,b,*modes[f])
            for s in [svc,STAFF_SVC]:run(['systemctl','restart',s])
            for i in range(15):
                try:verify();return
                except Exception:
                    if i==14:raise
                    time.sleep(2)
        except BaseException:
            for f,b in origins.items():write(f,b,*modes[f])
            for s in [svc,STAFF_SVC]:run(['systemctl','restart',s])
            print('PREVIOUS_RUNTIME_RESTORED; WORK_DATABASE_RETAINED',flush=True);raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED:',str(e),file=sys.stderr);sys.exit(1)
