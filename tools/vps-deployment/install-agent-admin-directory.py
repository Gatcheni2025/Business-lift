#!/usr/bin/env python3
"""Admin-only deployment. Phone admission, evidence, payments and SMS remain off."""
import argparse, hashlib, os, re, secrets, shutil, stat, subprocess, sys, tempfile, time
from pathlib import Path
from pwd import getpwnam
from grp import getgrnam
ROOT=Path('/opt/teyza-staff-v72-email-411566186bb8da63')
SERVICE='teyza-staff.service'
BASE='services/teyza-vps-registration/agent-assist/'
ASSET='app-business-review-110.js'
ASSET_URL='/admin/staff-business-review-110.js'
SECRET=Path('/etc/teyza-agent-assist/phone-hmac')
FILES={
    'sql': (BASE+'admin-agent-directory.sql','a85db01e30e471bbd98da0476bbc9c30c6440d7a597cca8051f2911acf9647e4'),
    'adapter': (BASE+'admin-directory.cjs','b082c604fe053c1a49da2be45d34202cff8761782bdb0b54f53ce4a8ee082c4f'),
    'ui': ('web/app-first/public/js/agent-assist-admin.mjs','30ef311fe6fa89e16b0a0c8de5c5bb45476031ce2ad8122c0c8e9566893df036'),
}
def req(x,m):
    if not x: raise RuntimeError(m)
def run(cmd,data=None,timeout=45):
    r=subprocess.run(cmd,input=data,capture_output=True,timeout=timeout)
    if r.returncode: raise RuntimeError(cmd[0]+' failed ('+str(r.returncode)+')')
    return r.stdout
def out(cmd):return run(cmd).decode().strip()
def sysprop(key):return out(['systemctl','show',SERVICE,'-p',key,'--value'])
def sql(text):return run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],text.encode()).decode().strip()
def curl(path,post=False,body=False):
    cmd=['curl','--disable','--noproxy','*','--fail-with-body' if body else '-sS','--max-time','10','--resolve','admin.teyza.co.za:443:127.0.0.1']
    if post:cmd+=['-H','X-Teyza-Admin: 1','-H','Origin: https://admin.teyza.co.za','-H','Content-Type: application/json','--data','{}']
    if body:cmd+=['-sS']
    else:cmd+=['-o','/dev/null','-w','%{http_code}']
    return run(cmd+['https://admin.teyza.co.za'+path])
def one(s,a,b):
    req(s.count(a)==1,'Live Admin source differs; no files changed')
    return s.replace(a,b,1)
def wrap_ui(src):
    req(src.count('export function mountAgentProvisioning(')==1,'Unexpected UI source')
    return '''
;(()=> {
'''+src.replace('export function mountAgentProvisioning(','function mountAgentProvisioning(',1)+'''
 let unmount=null;
 const originalLoad=loadRealReview,originalReset=resetRealReview;
 resetRealReview=function(...args){unmount?.();unmount=null;return originalReset.apply(this,args);};
 loadRealReview=async function(...args){
  const value=await originalLoad.apply(this,args);
  if(!isVerificationAdmin()||$('business-verification').hidden||$('real-business-review').hidden)return value;
  unmount?.();
  const g=generation;
  unmount=mountAgentProvisioning($('real-business-review'),{
    isCurrent:()=>g===generation&&isVerificationAdmin()&&!$('business-verification').hidden&&!$('real-business-review').hidden,
    request:(action,input)=>api('agent-management/'+(action==='admin_list_agents'?'agent-list':'agent-create'),input)
  });
  return value;
 };
})();
'''
def patched(g,a,adapter,ui):
    req('const {createAdminDirectory}' not in g and 'const originalLoad=loadRealReview' not in a,'Agent management already installed')
    anchor="   }else if(req.method==='POST'&&req.url==='/admin/crm/list'){"
    route="""   }else if(req.method==='POST'&&['/admin/agent-management/agent-list','/admin/agent-management/agent-create'].includes(req.url)){
      const id=await auth.session(token);requireAdmin(id);
      result=await require('./agent-directory.cjs').createAdminDirectory({db})(id,token,req.url.split('/').pop(),await jsonBody(req));
      if(!same(await auth.session(token),id))throw err(403,'Session changed.');
"""
    g=one(g,anchor,route+anchor)
    req(all(x in a for x in ('function loadRealReview(','function resetRealReview(','function','isVerificationAdmin()','generation','api(')),'Active Admin JS missing known hooks')
    return {'gateway.cjs':g.encode(),ASSET:(a+'\n'+wrap_ui(ui)).encode(),'agent-directory.cjs':adapter.encode()}
def atom(p,data,meta):
    fd,tmp=tempfile.mkstemp(dir=p.parent,prefix='.'+p.name+'.')
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.chmod(tmp,stat.S_IMODE(meta.st_mode));os.chown(tmp,meta.st_uid,meta.st_gid);os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def body_sql(s):
    req(s.strip().startswith('-- Install separately') and s.strip().endswith('COMMIT;'),'Unexpected SQL transaction')
    return s.strip()[:-7]
CHECK="""
SET LOCAL ROLE teyza_staff_app;
DO $check$ BEGIN
 IF (teyza_agent_assist.admin_agent_list(decode(repeat('00',32),'hex'))->>'status') IS DISTINCT FROM '403'
 OR (teyza_agent_assist.admin_create_agent(decode(repeat('00',32),'hex'),gen_random_uuid(),'Fixture','fixture@example.invalid',repeat('b',64),'0000','Gauteng','Fixture')->>'status') IS DISTINCT FROM '403'
 OR has_table_privilege(current_user,'teyza_agent_assist.agent_profiles','SELECT')
 OR has_table_privilege(current_user,'teyza_agent_assist.agent_profiles','INSERT')
 THEN RAISE EXCEPTION 'Admin grants not isolated'; END IF;
END $check$;
RESET ROLE;
"""
UNDO="""BEGIN;
REVOKE EXECUTE ON FUNCTION teyza_agent_assist.admin_create_agent(bytea,uuid,text,text,text,text,text,text),teyza_agent_assist.admin_agent_list(bytea) FROM teyza_staff_app;
REVOKE USAGE ON SCHEMA teyza_agent_assist FROM teyza_staff_app;
DROP FUNCTION teyza_agent_assist.admin_create_agent(bytea,uuid,text,text,text,text,text,text),teyza_agent_assist.admin_agent_list(bytea);
COMMIT;"""
BRIDGE_BEFORE="""
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog,teyza_registration,teyza,pg_temp;
DO $$ BEGIN
 IF to_regprocedure('teyza_agent_assist.bound_intake(uuid,text)') IS NOT NULL
 OR to_regclass('teyza_agent_assist.activation_consents') IS NOT NULL
 OR EXISTS(SELECT FROM owner_intake WHERE provider_id='teyza.phone')
 OR EXISTS(SELECT FROM teyza_agent_assist.owner_bindings)
 THEN RAISE EXCEPTION 'Bridge already or partially installed'; END IF;
END $$;
CREATE TEMP TABLE old_owners AS SELECT intake_id,
 public_contact_owner(auth_uid,provider_id,provider_subject,verified_email) AS contact,
 pilot_phone_intake(auth_uid,provider_id,provider_subject,verified_email) AS phone,
 to_jsonb(o) AS row_data FROM owner_intake o;
CREATE TEMP TABLE old_members AS SELECT intake_id, to_jsonb(m) AS row_data,
 member_summary(intake_id,true) AS projection FROM memberships m;
CREATE TEMP TABLE old_attempts AS SELECT reference,to_jsonb(a) AS row_data FROM membership_attempts a;
CREATE TEMP TABLE old_eligible AS SELECT intake_id,registration_id,verified_email,auth_uid FROM member_eligible;
SET LOCAL ROLE teyza_registration_payment;
SELECT count(*) FROM teyza_registration.member_eligible;
RESET ROLE;
"""
BRIDGE_AFTER="""
-- A view can invoke a function using the querying role's permissions.
-- Grant only the existing payment worker access to this boolean helper.
GRANT USAGE ON SCHEMA teyza_agent_assist TO teyza_registration_payment;
GRANT EXECUTE ON FUNCTION teyza_agent_assist.is_agent_membership(uuid) TO teyza_registration_payment;
SET LOCAL ROLE teyza_registration_payment;
SELECT count(*) FROM teyza_registration.member_eligible;
RESET ROLE;
CREATE FUNCTION pg_temp.normal_summary(x jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN x IS NULL THEN NULL ELSE (x-'collectionMode')||jsonb_build_object('receipts',
 COALESCE((SELECT jsonb_agg(value-'cycle' ORDER BY ord) FROM jsonb_array_elements(x->'receipts') WITH ORDINALITY AS r(value,ord)),'[]'::jsonb)) END
$$;
DO $$ BEGIN
 IF EXISTS((SELECT * FROM old_owners EXCEPT SELECT intake_id,
 public_contact_owner(auth_uid,provider_id,provider_subject,verified_email),
 pilot_phone_intake(auth_uid,provider_id,provider_subject,verified_email),to_jsonb(o) FROM owner_intake o)
 UNION ALL (SELECT intake_id,public_contact_owner(auth_uid,provider_id,provider_subject,verified_email),
 pilot_phone_intake(auth_uid,provider_id,provider_subject,verified_email),to_jsonb(o) FROM owner_intake o EXCEPT SELECT * FROM old_owners))
 THEN RAISE EXCEPTION 'Existing owner changed'; END IF;
 IF EXISTS((SELECT intake_id,row_data,pg_temp.normal_summary(projection) FROM old_members EXCEPT
 SELECT intake_id,to_jsonb(m),pg_temp.normal_summary(member_summary(intake_id,true)) FROM memberships m)
 UNION ALL (SELECT intake_id,to_jsonb(m),pg_temp.normal_summary(member_summary(intake_id,true)) FROM memberships m EXCEPT
 SELECT intake_id,row_data,pg_temp.normal_summary(projection) FROM old_members))
 THEN RAISE EXCEPTION 'Existing membership changed'; END IF;
 IF EXISTS((SELECT * FROM old_attempts EXCEPT SELECT reference,to_jsonb(a) FROM membership_attempts a)
 UNION ALL (SELECT reference,to_jsonb(a) FROM membership_attempts a EXCEPT SELECT * FROM old_attempts))
 THEN RAISE EXCEPTION 'Existing payment changed'; END IF;
 IF EXISTS((SELECT * FROM old_eligible EXCEPT SELECT intake_id,registration_id,verified_email,auth_uid FROM member_eligible)
 UNION ALL (SELECT intake_id,registration_id,verified_email,auth_uid FROM member_eligible EXCEPT SELECT * FROM old_eligible))
 OR EXISTS(SELECT FROM member_eligible WHERE collection_mode IS DISTINCT FROM 'direct_r0_first')
 THEN RAISE EXCEPTION 'Existing payment eligibility changed'; END IF;
 IF EXISTS(SELECT FROM pg_roles r WHERE NOT r.rolsuper AND
  (has_function_privilege(r.oid,'teyza_agent_assist.admit_verified_phone(uuid,uuid,text,text,text,text)','EXECUTE')
  OR has_function_privilege(r.oid,'teyza_agent_assist.request_activation(text,text,integer,text,boolean)','EXECUTE')
  OR has_function_privilege(r.oid,'teyza_agent_assist.record_history_clearance(bytea,uuid,text,text,text,boolean)','EXECUTE'))
  AND NOT pg_has_role(r.oid,(SELECT proowner FROM pg_proc WHERE oid='teyza_agent_assist.admit_verified_phone(uuid,uuid,text,text,text,text)'::regprocedure),'MEMBER'))
 THEN RAISE EXCEPTION 'Unexpected phone runtime grants'; END IF;
END $$;
"""
def check_phone_bridge(ref,install=False):
    # Exercise the candidate migrations together, in one transaction that
    # always rolls back. No runtime grants, external calls or credentials.
    migrations = [
        ('owner-login-storage.sql','20d04e8a4df9055ad5958e076328c8f910799044e2c136590b890da6f3ac52db'),
        ('phone-intake-bridge.sql','d47c75e657b2c629ea18350753afe049ff3ae7bd273ee63a73e0a5e103e97f2e'),
        ('phone-review-bridge.sql','c28ab463e71b52006d1ef161c8e6fe287cb03030f7d4b27460ac8e9971b302c1'),
        ('approval-payment-bridge.sql','3d919b583721fdf4b18df48103d90c157c6b198d745bb09f2d39f09bfd51de7e'),
    ]
    chunks=['BEGIN ISOLATION LEVEL REPEATABLE READ;',BRIDGE_BEFORE]
    for name,expected in migrations:
        if name=='owner-login-storage.sql' and sql("SELECT (to_regclass('teyza_agent_assist.owner_login_challenges') IS NOT NULL)::text;")=='true':continue
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','30','--max-filesize','30000','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+ref+'/'+BASE+name])
        req(hashlib.sha256(b).hexdigest()==expected,'Release checksum differs: '+name)
        raw=b.decode()
        req(raw.count('BEGIN;')==1 and raw.strip().endswith('COMMIT;'),'Unexpected bridge transaction')
        chunk=raw.strip()[:-7].replace('BEGIN;','',1)
        chunks+=['\\echo CHECKING '+name,chunk]
    chunks+=['\\echo CHECKING preservation.sql',BRIDGE_AFTER,
             'COMMIT;' if install else 'ROLLBACK;',
             '\\echo BRIDGE_INSTALLED' if install else '\\echo BRIDGE_ROLLBACK_PASS']
    r=subprocess.run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=verbose','-d','teyza_staff','-f','-'],input=('\n'.join(chunks)+'\n').encode(),capture_output=True,timeout=90)
    for line in r.stdout.decode(errors='replace').splitlines():
        if re.fullmatch(r'CHECKING [a-z-]+\.sql|BRIDGE_ROLLBACK_PASS|BRIDGE_INSTALLED',line):print(line,flush=True)
    marker='BRIDGE_INSTALLED' if install else 'BRIDGE_ROLLBACK_PASS'
    if r.returncode or marker not in r.stdout.decode(errors='replace').splitlines():
        # Only emit fixed developer error anchors, not database rows or secrets.
        found=re.search(r'Unexpected (?:live (?:identity|review|approval/payment) function [A-Za-z0-9_.(), ]+|member eligibility view)',r.stderr.decode(errors='replace'))
        err=r.stderr.decode(errors='replace')
        detail=re.search(r'psql:<stdin>:(\d+): ERROR:\s+([0-9A-Z]{5}):',err)
        where=''
        if detail:
            line=int(detail.group(1))
            source='\n'.join(chunks).splitlines()
            markers=[(i+1,x) for i,x in enumerate(source[:line]) if x.startswith('\\echo CHECKING ')]
            if markers:where=' | '+markers[-1][1].removeprefix('\\echo CHECKING ')+'; line '+str(line-markers[-1][0])
            where+=' | SQLSTATE '+detail.group(2)
        print('BRIDGE STOPPED: '+(found.group(0) if found else 'database schema compatibility check failed')+where,flush=True)
        return False
    print('Bridge SQL '+('installed' if install else 'rollback completed')+
          '. Existing owner, membership and payment data verified. Runtime integration is still disabled.',flush=True)
    return True
def main():
    p=argparse.ArgumentParser();p.add_argument('ref');p.add_argument('mode',choices=['preflight','install','bridge-preflight','bridge-install']);a=p.parse_args()
    req(os.geteuid()==0 and re.fullmatch('[0-9a-f]{40}',a.ref),'Run as root with full commit SHA')
    if a.mode in ('bridge-preflight','bridge-install'):
        if not check_phone_bridge(a.ref):sys.exit(1)
        if a.mode=='bridge-install':
            backup=Path(tempfile.mkdtemp(prefix='teyza-agent-bridge-',dir='/root'))
            os.chmod(backup,0o700)
            dump=run(['runuser','-u','postgres','--','pg_dump','-w','-d','teyza_staff','--schema-only',
                      '--schema=teyza_registration','--schema=teyza_agent_assist','--schema=teyza'],timeout=120)
            req(len(dump)>1000,'Schema backup incomplete')
            with (backup/'before-schema.sql').open('xb') as f:
                os.fchmod(f.fileno(),0o600);f.write(dump);f.flush();os.fsync(f.fileno())
            print('Private schema backup: '+str(backup),flush=True)
            if not check_phone_bridge(a.ref,install=True):sys.exit(1)
        return
    data={}
    for key,(path,hashval) in FILES.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','30','--max-filesize','30000','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+a.ref+'/'+path])
        req(hashlib.sha256(b).hexdigest()==hashval,'Release checksum differs: '+key)
        data[key]=b.decode()
    req(sysprop('WorkingDirectory')==str(ROOT) and sysprop('ActiveState')=='active','Expected live Admin service not found')
    pid=sysprop('MainPID');req(pid.isdigit() and int(pid)>1,'No running Admin')
    node=os.readlink('/proc/'+pid+'/exe');req(Path(node).name in ('node','nodejs') and Path(node).is_file(),'Unexpected Admin runtime')
    group=sysprop('Group') or getpwnam(sysprop('User')).pw_gid
    gid=getgrnam(group).gr_gid if isinstance(group,str) else group
    req(gid!=0 and sysprop('User') not in ('','root'),'Unsafe service identity')
    paths=[ROOT/'gateway.cjs',ROOT/ASSET]
    req(all(x.is_file() and not x.is_symlink() for x in paths),'Expected Admin files missing')
    req(not (ROOT/'agent-directory.cjs').exists() and not SECRET.parent.exists(),'Partial/prior deployment; inspect before retrying')
    req(curl('/admin/')==b'200' and curl(ASSET_URL,body=True)==paths[1].read_bytes(),'Admin or current asset differs')
    originals={x.name:x.read_bytes() for x in paths};meta={x.name:x.stat() for x in paths}
    updated=patched(originals['gateway.cjs'].decode(),originals[ASSET].decode(),data['adapter'],data['ui'])
    with tempfile.TemporaryDirectory() as td:
        for n,b in updated.items():
            f=Path(td)/n;f.write_bytes(b);run([node,'--check',str(f)])
    req(sql("SELECT (to_regclass('teyza_agent_assist.agent_profiles') IS NOT NULL AND to_regprocedure('teyza_agent_assist.admin_agent_list(bytea)') IS NULL AND to_regprocedure('teyza_agent_assist.admin_create_agent(bytea,uuid,text,text,text,text,text,text)') IS NULL AND NOT has_schema_privilege('teyza_staff_app','teyza_agent_assist','USAGE'))::text;")=='true','Existing Admin grants or functions differ')
    sql(body_sql(data['sql'])+CHECK+'ROLLBACK;')
    print('PASS: existing Admin source, syntax, database permissions and unauthorised session denial. No accounts, SMS or payments changed.',flush=True)
    if a.mode=='preflight':return
    req(sysprop('MainPID')==pid and all(x.read_bytes()==originals[x.name] for x in paths),'Admin changed during preflight')
    backup=Path(tempfile.mkdtemp(prefix='teyza-agent-admin-',dir='/root'));os.chmod(backup,0o700)
    for n,b in originals.items():(backup/n).write_bytes(b)
    (backup/'rollback-grants.sql').write_text(UNDO)
    print('Private backup: '+str(backup),flush=True)
    db=False;key=False;modified=False
    try:
        sql(body_sql(data['sql'])+CHECK+'COMMIT;');db=True
        SECRET.parent.mkdir(mode=0o750);key=True;os.chown(SECRET.parent,0,gid)
        fd=os.open(SECRET,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o640)
        with os.fdopen(fd,'w') as f:f.write(secrets.token_hex(32)+'\n');f.flush();os.fsync(f.fileno())
        os.chown(SECRET,0,gid);os.chmod(SECRET,0o640)
        modified=True
        for n,b in updated.items():atom(ROOT/n,b,meta.get(n,meta['gateway.cjs']))
        run(['systemctl','restart',SERVICE])
        for _ in range(20):
            try:
                if sysprop('ActiveState')=='active' and curl('/admin/')==b'200':break
            except RuntimeError:pass
            time.sleep(1)
        else:raise RuntimeError('Admin did not recover')
        req(curl(ASSET_URL,body=True)==updated[ASSET],'New Admin UI not served')
        for action in ('agent-list','agent-create'):req(curl('/admin/agent-management/'+action,True)==b'401','Unauthenticated route response differs')
        print('INSTALLED: Admin agent directory. Phone login, verification admission and payments remain disabled.',flush=True)
    except BaseException:
        if modified:
            for n,b in originals.items():atom(ROOT/n,b,meta[n])
            (ROOT/'agent-directory.cjs').unlink(missing_ok=True)
        if db:sql(UNDO)
        # Retain key if profiles may have been created during restart; never invalidate them.
        if key and sql('SELECT count(*) FROM teyza_agent_assist.agent_profiles;')=='0':
            SECRET.unlink(missing_ok=True);SECRET.parent.rmdir()
        if modified:run(['systemctl','restart',SERVICE])
        raise
if __name__=='__main__':
    try:main()
    except (RuntimeError,OSError,subprocess.SubprocessError) as e:sys.exit('STOPPED: '+str(e))
