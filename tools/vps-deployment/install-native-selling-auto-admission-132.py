#!/usr/bin/env python3
"""Automatic safe native selling admission (SQL only; no provider calls)."""
import argparse,hashlib,os,re,subprocess,tempfile
from pathlib import Path
BASE='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
S='services/teyza-vps-registration/agent-assist/'
PINS={
 'native-selling-auto-admission-132.sql':'6ed4e994946b1ed53af72680501eb3795e190a38',
 'native-selling-auto-admission-132-check.sql':'c33e53fa436845a9c8a5957991377238c8aef2c8',
}
DB=['runuser','-u','postgres','--','psql','-X','-w','-qAt','-d','teyza_staff','-v','ON_ERROR_STOP=1']
HEALTH='http://127.0.0.1:18792/api/commerce/v1/payment/health'
def need(ok,msg):
    if not ok:raise RuntimeError(msg)
def run(args,data=None,timeout=90):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    need(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def sql(text):
    return run(DB,text.encode() if isinstance(text,str) else text).decode().strip()
def blob(b):
    return hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()
def healthy():
    import json
    h=json.loads(run(['curl','--disable','--noproxy','*','-fsS','--max-time','10',HEALTH]))
    need(h.get('ok') is True and h.get('nativeCommerceReady') is True and h.get('sellingMonthlyCents')==9900,'Native R99 payment runtime unavailable')
def installed():
    return sql("SELECT to_regprocedure('teyza_agent_assist.native_selling_auto_eligible(text,text)') IS NOT NULL;")=='t'
def audit():
    print(sql("""SELECT jsonb_build_object(
      'provider_history_ready',teyza_registration.combined_history_ready(),
      'approved_with_billing',(SELECT count(*) FROM teyza_agent_assist.native_billing_contacts c WHERE teyza_agent_assist.native_commerce_registration(c.uid) IS NOT NULL),
      'automatically_eligible',(SELECT count(*) FROM teyza_agent_assist.native_billing_contacts c WHERE teyza_agent_assist.native_selling_auto_eligible(c.uid,teyza_agent_assist.native_commerce_registration(c.uid))),
      'active_selling',(SELECT count(*) FROM teyza_agent_assist.owner_bindings b WHERE teyza_registration.commerce_selling_active(teyza_agent_assist.native_commerce_registration(b.uid)) IS TRUE));"""),flush=True)
def check(source):
    # The only NOTICE deliberately emitted by this fixture is aggregate.
    # Never print session hashes, billing addresses or exception data.
    p=subprocess.run(DB,input=source,capture_output=True,timeout=90)
    need(p.returncode==0,'Rollback SQL preflight failed ('+str(p.returncode)+')')
    if b'PASS: verified owner, consent gate, automatic R99 reservation, duplicate idempotency' in p.stderr:
        print('PASS: active owner consent, automatic R99 reservation, duplicate denial/idempotency (rolled back)',flush=True)
    else:
        print('No eligible current owner session available; anonymous/ACL fixtures checked; live owner test pending',flush=True)
def main():
    import json
    os.umask(0o077)
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['preflight','install','verify']);p.add_argument('--ref',required=True);a=p.parse_args()
    need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and pinned source required')
    healthy()
    src={}
    for name,digest in PINS.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','60',BASE+a.ref+'/'+S+name])
        need(blob(b)==digest,'Pinned SQL source differs');src[name]=b
    migration=src['native-selling-auto-admission-132.sql'];fixture=src['native-selling-auto-admission-132-check.sql']
    need(migration.count(b'\nCOMMIT;\n')==1 and fixture.count(b'\nBEGIN;\n')==1 and fixture.endswith(b'\nROLLBACK;\n'),'SQL boundary differs')
    def verify():
        healthy()
        need(installed(),'Automatic admission function missing')
        need(sql("""SELECT strpos(pg_get_functiondef('teyza_agent_assist.native_commerce_status(text)'::regprocedure),'native_selling_auto_eligible(who,reg)')>0
         AND strpos(pg_get_functiondef('teyza_registration.native_selling_claim(text,uuid,text,text,text,boolean,boolean)'::regprocedure),'native_selling_reconcile(reg)')>0
         AND NOT has_function_privilege('teyza_commerce_payment','teyza_registration.native_selling_reconcile(text)','EXECUTE');""")=='t','Automatic checkout gate or permission differs')
        check(fixture)
        audit()
        print('AUTOMATIC_R99_ADMISSION_READY; PAYMENT_CONFIRMATION_REQUIRED; NO_PAYMENT_OR_EMAIL_SENT')
    if a.mode=='verify':verify();return
    need(not installed(),'Automatic admission already installed; use verify')
    # Run new functions and positive reservation test in ONE rolled-back transaction.
    check(migration.replace(b'\nCOMMIT;\n',b'\n')+fixture.replace(b'\nBEGIN;\n',b'\n'))
    if a.mode=='preflight':
        print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
    backup=Path(tempfile.mkdtemp(prefix='teyza-auto-selling-132-',dir='/root'))
    restore=sql("""SELECT pg_get_functiondef('teyza_agent_assist.native_commerce_status(text)'::regprocedure)||';'||chr(10)||
    pg_get_functiondef('teyza_registration.native_selling_claim(text,uuid,text,text,text,boolean,boolean)'::regprocedure)||';';""")
    (backup/'restore-functions.sql').write_text('BEGIN;\n'+restore+'\nDROP FUNCTION teyza_agent_assist.native_selling_auto_eligible(text,text);\nCOMMIT;\n')
    print('Private rollback script:',backup/'restore-functions.sql',flush=True)
    sql(migration)
    verify()
if __name__=='__main__':
    try:main()
    except Exception as e:
        print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True)
        raise SystemExit(1)
