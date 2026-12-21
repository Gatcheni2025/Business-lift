#!/usr/bin/env python3
"""Install isolated Work routes on the existing VPS; leave other commerce untouched."""
import argparse, os, re, runpy, json, stat, sys, tempfile, time
from pathlib import Path
from html.parser import HTMLParser
PRIOR=Path('/root/teyza-storefront-135.py')
STAFF=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
STAFF_SVC='teyza-staff.service'
FILES={'work-136.sql':'a1e56501c9737665e13f538b7b144800c36db2b2','work-ingress.cjs':'786688d14c6681aeceab228ac968d5854f306779','work-ingress.test.cjs':'be816ae4f5a67ffcf7723dc039ee686067345717','work-admin-ui.js':'a0286a6710ed0e7fb3edb3fd029b06e07f779aed'}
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
    origins={f:safe(f) for f in (entry,gw,ui)}
    source={}
    with tempfile.TemporaryDirectory() as tmp:
        for name,expected in FILES.items():
            b=run(['curl','--disable','-fsSL','--max-time','60',m['BASE']+a.ref+'/services/teyza-vps-registration/work/'+name])
            req(h(b)==expected,'Pinned source differs: '+name);source[name]=b;(Path(tmp)/name).write_bytes(b)
        node=os.readlink('/proc/'+pid()+'/exe')
        run([node,'--test',str(Path(tmp)/'work-ingress.test.cjs')])
        anchor=b"const merchant=createNativeStorefrontIngress({db,scan:profileProcessor('/run/teyza-real-evidence/image.sock',{timeout:30000}),other:nativeMerchant});"
        newentry=b"const storefront=createNativeStorefrontIngress({db,scan:profileProcessor('/run/teyza-real-evidence/image.sock',{timeout:30000}),other:nativeMerchant});\n  const {createWorkIngress}=require("+json.dumps(str(route)).encode()+b");\n  const merchant=createWorkIngress({db,verify,other:storefront});"
        branch=b"""if(input.workAdmin===true){only(input,['workAdmin','action','data']);requireAdmin(id);const response=(await db.query('SELECT teyza_registration.work_admin_136($1::bytea,$2,$3::jsonb) AS r',[require('node:crypto').createHash('sha256').update(token).digest(),input.action,JSON.stringify(input.data)])).rows[0]?.r;if(response?.status!==200)throw err([400,403,409].includes(response?.status)?response.status:503,'Work review unavailable.');result=response.result;}else """
        def anon():
            raw=run(['curl','--disable','--noproxy','*','-sS','--max-time','8','-w','\n%{http_code}','-H','Content-Type: application/json','-H','X-Teyza-Work: 1','--data','{"action":"jobs","data":{"query":""}}','http://127.0.0.1:18791/api/commerce/v1'])
            body,code=raw.rsplit(b'\n',1)
            req(code==b'401' and b'Teyza Work request unavailable.' in body,'Work anonymous denial differs')
        def verify():
            health();anon()
            req(live(pid(),active)==safe(entry) and b'createWorkIngress' in safe(entry) and safe(route)==source[route.name] and live(pid(),route)==source[route.name],'Work merchant bind differs')
            staffpid=prop(STAFF_SVC,'MainPID');req(int(staffpid)>1,'Admin service inactive')
            for f in [gw,ui]:req(live(staffpid,f)==safe(f),'Admin live source differs')
            req(branch in safe(gw) and source['work-admin-ui.js'] in safe(ui),'Admin Work source missing')
            req(psql(b"SELECT to_regprocedure('teyza_registration.work_136(text,text,text,text,text,text,text,jsonb)') IS NOT NULL;").strip()==b't','Work database missing')
            print('TEYZA_WORK_RUNTIME_READY; AUTHENTICATED_RECRUITMENT_TEST_PENDING; NO_PAYMENT_CHANGE')
        if a.mode=='verify':verify();return
        run(['python3','-I',str(PRIOR),'verify','--ref','10e97f744399ddc3ab18528fe398fab6fa4b4f5b'])
        req(not route.exists(),'Work route already exists; inspect or verify')
        req(b'workAdmin' not in gateway and b'teyzaLoadWork136' not in origins[ui],'Work Admin already patched')
        req(b'const id=await auth.session(token);' in gateway and b'requireAdmin(id)' in gateway,'Existing Admin session anchor differs')
        changed={entry:replace(origins[entry],anchor,newentry),gw:replace(gateway,b'if(input.acquisitionOverview===true){',branch+b'if(input.acquisitionOverview===true){')}
        newui=replace(origins[ui],b'teyzaResetAcquisitionOverview();',b'teyzaResetAcquisitionOverview();teyzaResetWork136();')
        newui=replace(newui,b'void teyzaLoadAcquisitionOverview();',b'void teyzaLoadAcquisitionOverview();void teyzaLoadWork136();')
        changed[ui]=newui+b'\n'+source['work-admin-ui.js']+b'\n'
        for i,b in enumerate(changed.values()):
            f=Path(tmp)/('check'+str(i)+'.cjs');f.write_bytes(b);run([node,'--check',str(f)])
        sql=source['work-136.sql'];req(sql.count(b'\nCOMMIT;\n')==1,'SQL boundary differs')
        req(psql(b"SELECT to_regnamespace('teyza_work') IS NULL;").strip()==b't','Work database already exists; inspect retained migration')
        psql(sql.replace(b'\nCOMMIT;\n',b'\nROLLBACK;\n'))
        print('PASS: pinned prior merchant, exact Admin anchors, route tests and rollback-only SQL',flush=True)
        if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
        backup=Path(tempfile.mkdtemp(prefix='teyza-work-136-',dir='/root'))
        modes={f:(stat.S_IMODE(f.stat().st_mode),f.stat().st_gid) for f in origins}
        for f,b in origins.items():(backup/f.name).write_bytes(b)
        print('Private rollback backup:',backup,flush=True)
        req(all(safe(f)==b for f,b in origins.items()),'Concurrent source change')
        psql(sql)
        try:
            write(route,source[route.name])
            for f,b in changed.items():write(f,b,*modes[f])
            for s in [svc,STAFF_SVC]:run(['systemctl','restart',s])
            for i in range(15):
                try:verify();return
                except Exception:
                    if i==14:raise
                    time.sleep(2)
        except BaseException:
            for f,b in origins.items():write(f,b,*modes[f])
            route.unlink(missing_ok=True)
            for s in [svc,STAFF_SVC]:run(['systemctl','restart',s])
            print('PREVIOUS_RUNTIME_RESTORED; WORK_DATABASE_RETAINED',flush=True);raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED:',str(e),file=sys.stderr);sys.exit(1)
