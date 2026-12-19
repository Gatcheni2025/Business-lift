#!/usr/bin/env python3
"""Improve location feedback in the existing controlled pilot only. Evidence remains disabled."""
import argparse, hashlib, json, os, re, stat, subprocess, sys, tempfile
from pathlib import Path
OLD='ccb82038474bf3b1cf89f0c8b7668a20341273545152205c62673f880a9a8632'
NEW='e266485498db0c894e00800c4c37a16503287253d06674be6fb31dc2584b09c8'
SITE=Path('/opt/teyza-agent-site-125')
DEST=SITE/'js/agent-native-pilot-registration.mjs'
URL='https://teyza.co.za/js/agent-native-pilot-registration.mjs'
ROOT='https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'
SOURCE='web/app-first/public/js/agent-native-pilot-registration-evidence-v2.mjs'
def require(v,m):
    if not v:raise RuntimeError(m)
def run(args, data=None):
    p=subprocess.run(args,input=data,capture_output=True,timeout=50)
    require(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def sha(b):return hashlib.sha256(b).hexdigest()
def https(url):
    return run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','--proto','=https','-fsS','--max-time','15',url])
def protected(p):
    s=p.lstat();require(stat.S_ISREG(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022 and p.resolve()==p,'Protected source differs')
def atom(b,mode):
    fd,tmp=tempfile.mkstemp(dir=DEST.parent,prefix='.capture-feedback-')
    try:
        with os.fdopen(fd,'wb') as f:f.write(b);f.flush();os.fsync(f.fileno())
        os.chmod(tmp,mode);os.chown(tmp,0,0);os.replace(tmp,DEST)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def flags():
    x=json.loads(https('https://teyza.co.za/api/registration/v1/agent-native/readiness'))
    require(x.get('native') is True and x.get('enabled') is False and x.get('ownerLoginEnabled') is False and x.get('agentLoginEnabled') is True and 'pilotEnabled' in x,'Restricted pilot readiness differs')
    return x
def check():
    protected(DEST);require(sha(DEST.read_bytes()) in (OLD,NEW),'Unexpected pilot JS source')
    require(https(URL)==DEST.read_bytes(),'Live JS does not match disk')
    return flags()
def diagnostic():
    print('=== PRIVATE IMAGE WORKER AND ACCESS ===',flush=True)
    for service in ('teyza-agent-native-125.service','teyza-real-registration.service','teyza-public-evidence.service'):
        print(service,flush=True)
        print(run(['systemctl','show',service,'--no-pager','-p','ActiveState','-p','User','-p','Group','-p','SupplementaryGroups','-p','WorkingDirectory']).decode(),end='')
    socket=Path('/run/teyza-real-evidence/image.sock')
    if socket.exists():
        print(run(['namei','-l',str(socket)]).decode(),end='')
    else:print('Image worker socket missing')
    print('=== EVIDENCE SCHEMA CONTRACT (NO CUSTOMER DATA) ===',flush=True)
    q="""BEGIN READ ONLY;
SELECT table_name,column_name,data_type,is_nullable
FROM information_schema.columns
WHERE table_schema='teyza_registration' AND table_name IN
 ('real_capture_permits','real_evidence_assets','real_business_attestations','pilot_business_details','pilot_whatsapp_preferences','real_review_requests')
ORDER BY table_name,ordinal_position;
SELECT conrelid::regclass,conname,pg_get_constraintdef(oid)
FROM pg_constraint WHERE conrelid IN (
 'teyza_registration.real_capture_permits'::regclass,'teyza_registration.real_evidence_assets'::regclass,
 'teyza_registration.real_business_attestations'::regclass,'teyza_registration.pilot_business_details'::regclass)
 AND contype IN ('c','f','u') ORDER BY conrelid,conname;
SELECT n.nspname,p.proname,pg_get_function_identity_arguments(p.oid) AS args,md5(pg_get_functiondef(p.oid)) AS definition_md5
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname IN ('teyza_registration','teyza_agent_assist') AND p.proname IN
 ('public_contact_owner','pilot_phone_intake','real_attestation_save','real_evidence_context','real_evidence_save',
 'public_real_evidence_context','public_real_evidence_save','real_capture_purge_expired','native_owner_evidence_principal','native_bound_intake')
ORDER BY n.nspname,p.proname;
SELECT p.proname || ': ' || b
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
CROSS JOIN LATERAL regexp_split_to_table(pg_get_functiondef(p.oid), E'\\n') b
WHERE n.nspname='teyza_registration' AND p.proname IN
 ('public_contact_owner','pilot_phone_intake','real_attestation_save','real_evidence_context','real_capture_purge_expired')
 AND b ~* '(auth_project|auth_uid|provider_id|public_contact|pilot_phone|pilot_business|real_capture_permit|real_business_attestation|expires_at|DELETE FROM|INSERT INTO|identity_links)';
COMMIT;"""
    print(run(['runuser','-u','postgres','--','psql','-X','-d','teyza_staff','-P','pager=off','-v','ON_ERROR_STOP=1'],q.encode()).decode(),end='')
    for path in ('/opt/teyza-registration-live-services/public-evidence-runtime.cjs','/opt/teyza-registration-live-services/public-evidence-gateway.cjs','/opt/teyza-registration-live-services/real-evidence-location.cjs','/opt/teyza-registration-live-services/real-evidence-crypto.cjs','/opt/teyza-registration-live-services/real-evidence-worker-client.cjs','/opt/teyza-registration-live-services/real-business-attestation.cjs'):
        p=Path(path);print(p.name,sha(p.read_bytes()) if p.is_file() else 'MISSING')
    print('EVIDENCE_CONTRACT_CHECK_COMPLETE; NO_DOCUMENT_READ_OR_UPLOADED',flush=True)
def main():
    os.umask(0o077);p=argparse.ArgumentParser();p.add_argument('mode',choices=['install','verify','diagnostic']);p.add_argument('--ref',required=True);a=p.parse_args()
    require(os.geteuid()==0 and re.fullmatch(r'[a-f0-9]{40}',a.ref),'Root and immutable ref required')
    if a.mode=='diagnostic':diagnostic();return
    f=check()
    if a.mode=='install':
        data=run(['curl','--disable','--proto','=https','-fsS','--max-time','45','--max-filesize','100000',ROOT+a.ref+'/'+SOURCE])
        require(sha(data)==NEW,'Pinned new source differs')
        if sha(DEST.read_bytes())==OLD:
            old=DEST.read_bytes();mode=stat.S_IMODE(DEST.stat().st_mode)
            with tempfile.NamedTemporaryFile(prefix='teyza-capture-feedback-125-',suffix='.mjs',dir='/root',delete=False) as b:
                b.write(old);print('Private JS backup:',b.name,flush=True)
            with tempfile.NamedTemporaryFile(suffix='.mjs') as fixture:
                fixture.write(data);fixture.flush()
                node=Path(os.readlink('/proc/'+run(['systemctl','show','teyza-agent-native-125.service','-p','MainPID','--value']).decode().strip()+'/exe'))
                run([str(node),'--check',fixture.name])
            try:
                require(DEST.read_bytes()==old,'Concurrent source change');atom(data,mode);check()
            except Exception:
                atom(old,mode);raise
    require(sha(DEST.read_bytes())==NEW,'Updated source not installed');check()
    print('LOCATION_FEEDBACK_VERIFIED; OWNER_EVIDENCE_REMAINS_DISABLED; PILOT_ACTIVE='+str(f.get('pilotEnabled') is True).upper())
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
