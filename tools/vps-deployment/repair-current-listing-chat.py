#!/usr/bin/env python3
"""Install the already-tested listing chat gateway on the current card runtime.
No payment, membership, address, or approval change. Unknown versions fail closed.
"""
import argparse, fcntl, hashlib, json, os, re, stat, subprocess, tempfile, time
from pathlib import Path

UNIT = 'teyza-commerce.service'
ROOT = Path('/opt/teyza-shopper-card-runtime')
GATE = ROOT / 'production-card-merchant-gateway.cjs'
RUNTIME = ROOT / 'production-card-merchant-runtime.cjs'
OLD = 'efa9b959c8926e6e598a567368e69b01be0ac4e5'
NEW = '84919c2c331fef4bef073a0b3cbe09d80bff6f7d'
RUNTIME_PINS = {'9b44bcc0fae522aa7a860f7499d86c8cd49afcd7','2c2716857b7dcf891efee7c2aa847ea86b00b9c9'}
REF = '7ddb3fd24341c2796219fdb76e1069899d329cd4'
BASE = 'https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+REF+'/services/teyza-vps-registration/commerce/'
SQL_PIN = 'bcf5efe24b391fa58cba5ee42b8d4128016d22d1'
SIG = 'teyza_registration.listing_chat(text,text,text,text,text,jsonb)'
PSQL = ['runuser','-u','postgres','--','psql','-X','-w','-Atq','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-']

def need(ok, message):
    if not ok: raise RuntimeError(message)
def run(args, data=None, timeout=60):
    r=subprocess.run([str(a) for a in args],input=data,capture_output=True,timeout=timeout)
    if r.returncode:
        if args[0]=='runuser': raise RuntimeError('SQL check failed: '+r.stderr.decode(errors='replace')[-1000:])
        raise RuntimeError('Command failed: '+str(args[0]))
    return r.stdout
def sql(text): return run(PSQL,text.encode()).decode().strip()
def blob(data): return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
def trusted(path):
    need(path.is_file() and not path.is_symlink() and path.resolve()==path,'Unexpected path: '+str(path))
    for p in (path,*path.parents):
        s=p.stat()
        need(s.st_uid==0 and not s.st_mode&0o022,'Untrusted permissions: '+str(p))
    return path.read_bytes()
def source(name,pin):
    b=run(['curl','--disable','--proto','=https','--noproxy','*','-fsS','--max-time','40','--max-filesize','200000',BASE+name])
    need(blob(b)==pin,'Unexpected source hash: '+name)
    return b
def pid():
    p=run(['systemctl','show',UNIT,'-p','MainPID','--value']).decode().strip()
    need(p.isdigit() and int(p)>1,'Commerce service not active')
    return p
def mounted(p,path):
    return (Path('/proc')/p/'root'/str(path).lstrip('/')).read_bytes()
def atomic(path,b,mode):
    fd,name=tempfile.mkstemp(prefix='.teyza-chat-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(b);f.flush();os.fchmod(f.fileno(),mode);os.fsync(f.fileno())
        os.replace(name,path)
    finally:
        if os.path.exists(name):os.unlink(name)
def health():
    result=[]
    for route in ('/health','/payment/health'):
        h=json.loads(run(['curl','--disable','--noproxy','*','--proto','=https','-fsS','--max-time','15','https://teyza.co.za/api/commerce/v1'+route]))
        need(h.get('ok') is True,'Commerce health unavailable: '+route)
        result.append(h)
    need(result[0].get('merchantEnabled') is True,'Merchant service inactive')
    need(result[1].get('checkoutReady') is True and result[1].get('provider')=='paystack','Payment baseline unavailable')
    return result
def probe():
    code=run(['curl','--disable','--proto','=https','--noproxy','*','-sS','--max-time','15','-o','/dev/null','-w','%{http_code}','-H','Content-Type: application/json','--data-binary','{"action":"chat_list","data":{}}','https://teyza.co.za/api/commerce/v1'])
    need(code==b'401','Unauthenticated chat request not denied')
def verify_sql(body):
    digest=hashlib.sha256(body.encode()).hexdigest()
    return """
DO $check$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure('"""+SIG+"""') AND p.prosecdef AND pg_get_userbyid(p.proowner)='postgres' AND encode(sha256(convert_to(p.prosrc,'UTF8')),'hex')='"""+digest+"""')
 OR NOT has_function_privilege('teyza_commerce_api','"""+SIG+"""','EXECUTE')
 OR has_table_privilege('teyza_commerce_api','teyza_registration.listing_chat_threads','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('teyza_commerce_api','teyza_registration.listing_chat_messages','SELECT,INSERT,UPDATE,DELETE')
 OR has_table_privilege('teyza_commerce_api','teyza_registration.listing_chat_reports','SELECT,INSERT,UPDATE,DELETE')
 THEN RAISE EXCEPTION 'Chat function or role differs'; END IF;
END $check$;
SET LOCAL ROLE teyza_commerce_api;
DO $probe$ BEGIN
 IF teyza_registration.listing_chat('teyza-chat-preflight-unregistered','google.com','teyza-chat-preflight-unregistered','teyza-chat-preflight@example.invalid','chat_list','{"asOwner":true}'::jsonb)->>'status' IS DISTINCT FROM '403' THEN RAISE EXCEPTION 'Unregistered owner was not denied'; END IF;
END $probe$;
RESET ROLE;
"""
def main(apply):
    need(os.geteuid()==0,'Run with sudo on the Teyza VPS')
    os.umask(0o077)
    with open('/run/lock/teyza-commerce-install.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        before=health()
        p=pid()
        old=trusted(GATE); runtime=trusted(RUNTIME)
        need(blob(old) in (OLD,NEW),'Current card gateway differs; no changes made')
        need(blob(runtime) in RUNTIME_PINS,'Current card runtime differs; no changes made')
        need(mounted(p,GATE)==old and mounted(p,RUNTIME)==runtime,'Unexpected mounted gateway or runtime')
        new=source('production-card-merchant-gateway-v2.cjs',NEW)
        raw=source('019_listing_chat.sql',SQL_PIN).decode()
        m=re.search(r'CREATE FUNCTION teyza_registration\.listing_chat\(.*? AS \$\$(.*?)\$\$;',raw,re.S)
        need(m is not None and raw.startswith('BEGIN;\n') and raw.rstrip().endswith('COMMIT;'),'Unexpected SQL source')
        verify=verify_sql(m.group(1))
        state=sql("SELECT (to_regprocedure('"+SIG+"') IS NOT NULL)::int||':'||(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='teyza_registration' AND c.relname IN ('listing_chat_threads','listing_chat_messages','listing_chat_reports') AND c.relkind='r');")
        need(state in ('0:0','1:3'),'Partial existing chat schema; no changes made')
        base="BEGIN; SET LOCAL lock_timeout='4s'; SET LOCAL statement_timeout='15s';\n"
        if state=='0:0': base+=raw[len('BEGIN;\n'):raw.rfind('COMMIT;')]
        run([Path('/proc')/p/'exe','--check','-'],new)
        sql(base+verify+'\nROLLBACK;')
        print('PREFLIGHT PASSED: authenticated chat schema and current payment runtime verified.',flush=True)
        if not apply:return
        sql(base+verify+'\nCOMMIT;')
        if old==new:
            probe();print('LISTING CHAT GATEWAY ALREADY ACTIVE. Verify with two signed-in accounts.');return
        backup=Path(tempfile.mkdtemp(prefix='teyza-chat-',dir='/root'))
        (backup/GATE.name).write_bytes(old)
        mode=stat.S_IMODE(GATE.stat().st_mode)
        need(trusted(GATE)==old,'Concurrent gateway change')
        atomic(GATE,new,mode)
        try:
            run(['systemctl','restart',UNIT])
            for attempt in range(15):
                try:
                    need(health()==before,'Commerce or payment health changed')
                    need(mounted(pid(),GATE)==new,'New gateway not mounted')
                    probe();break
                except (RuntimeError,OSError,ValueError,subprocess.SubprocessError):
                    if attempt==14:raise
                    time.sleep(2)
        except BaseException:
            need(trusted(GATE)==new,'Concurrent gateway edit; inspect backup')
            atomic(GATE,old,mode);run(['systemctl','restart',UNIT])
            print('Original gateway restored. Chat tables retained. Backup:',backup,flush=True)
            raise
        print('LISTING CHAT ROUTES ACTIVE. Payment and membership gates unchanged.')
        print('Private gateway backup:',backup)
if __name__=='__main__':
    a=argparse.ArgumentParser();a.add_argument('action',choices=['preflight','install'])
    try:main(a.parse_args().action=='install')
    except (RuntimeError,OSError,ValueError,subprocess.SubprocessError) as e:
        print('STOPPED:',e,flush=True);raise SystemExit(1)
