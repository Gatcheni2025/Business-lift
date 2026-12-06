#!/usr/bin/env python3
"""Controlled deployment of the read-only owner identity queue.

Installs 004/005 and the validated Admin UI patch only. Existing registration
gateway and public entry stay unchanged. A failed Admin deployment restores
the original files and removes the new queue grant; the additive, private
004 schema is deliberately retained for inspection, not dropped.
"""
import argparse
import hashlib
import importlib.util
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile

PREFIX='services/teyza-vps-registration/'
FILES=('deploy-admin-owner-review.py','deploy-admin-verification.py',
       'patch-admin-owner-review.py','004_vps_owner_identity_review.sql',
       '005_admin_owner_review_grants.sql','owner-intake-service.cjs',
       'admin-owner-review-panel.html','admin-owner-review-ui.js')
ADAPTER='owner-intake-service.cjs'
NEW_ASSET='app-owner-review.js'

def require(condition,message):
    if not condition:raise RuntimeError(message)

def load_module(path,name):
    spec=importlib.util.spec_from_file_location(name,path)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module

def read_bundle(path,digest):
    require(re.fullmatch(r'[a-f0-9]{64}',digest) is not None,'Invalid archive checksum')
    require(path.is_file() and path.stat().st_size<=2_000_000,'Unexpected archive')
    require(hashlib.sha256(path.read_bytes()).hexdigest()==digest,'Archive checksum mismatch')
    with zipfile.ZipFile(path) as z:
        entries=[i for i in z.infolist() if not i.is_dir()]
        require(len(entries)==len(FILES) and {i.filename for i in entries}=={PREFIX+n for n in FILES},'Unexpected archive contents')
        require(all(i.file_size<300_000 for i in entries),'Unexpected file size')
        return {n:z.read(PREFIX+n).decode('utf-8') for n in FILES}

def validate_archive(source,folder):
    for name,data in source.items():
        (folder/name).write_text(data,encoding='utf-8')
    helper=load_module(folder/'deploy-admin-verification.py','admin_deploy_helper')
    patcher=load_module(folder/'patch-admin-owner-review.py','owner_review_patcher')
    return helper,patcher

def web_status(helper,host,path,post=False):
    cmd=['curl','--disable','--noproxy','*','-sS','--max-time','10',
         '--resolve',host+':443:127.0.0.1','-o','/dev/null','-w','%{http_code}']
    if post:
        cmd+=['-H','X-Teyza-Admin: 1','-H','Origin: https://admin.teyza.co.za',
              '-H','Content-Type: application/json','--data','{"offset":0}']
    return int(helper.get(cmd+['https://'+host+path]))

def baseline(h):
    routes=[('admin.teyza.co.za','/admin/',False),
            ('admin.teyza.co.za','/admin/staff-v72-verification.js',False),
            ('admin.teyza.co.za','/admin/registrations/verification/list',True),
            ('admin.teyza.co.za','/admin/registrations/verification/detail',True),
            ('teyza.co.za','/business-register.html',False),
            ('teyza.co.za','/api/registration/v1/readiness',False),
            ('api.teyza.co.za','/health',False)]
    result=[web_status(h,*r) for r in routes]
    require(result[0:2]==[200,200] and all(v in (401,403) for v in result[2:4])
            and result[4]==200 and result[5]!=200 and result[6]==200,
            'Existing website, API or Admin baseline failed')
    require(h.get(['systemctl','is-active','teyza-registration-stage1.service'])=='active','Existing independent gateway is not active')
    require(h.get(['curl','--disable','--noproxy','*','-fsS','--max-time','5','http://127.0.0.1:8789/health']).find('"mode":"read_only"')>=0,'Existing loopback gateway health failed')
    return result

def verify_permissions(h,granted):
    condition=h.sql("""
SELECT (
 has_function_privilege('teyza_staff_app','teyza_registration.admin_owner_intake_queue(bytea,integer)','EXECUTE')
 AND NOT has_function_privilege('teyza_staff_app','teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)','EXECUTE')
 AND NOT has_function_privilege('teyza_staff_app','teyza_registration.record_owner_intake(uuid,text,text,text,text,text)','EXECUTE')
 AND NOT has_table_privilege('teyza_staff_app','teyza_registration.owner_intake','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('teyza_staff_app','teyza_registration.owner_identity_review_audit','SELECT,INSERT,UPDATE,DELETE')
 AND NOT has_table_privilege('teyza_staff_app','teyza_registration.applications','SELECT')
 AND NOT has_table_privilege('teyza_staff_app','teyza_registration.private_evidence','SELECT')
)::text
""",True)
    require(condition==('true' if granted else 'false'),'Unexpected staff permission state')

def deploy(h,patcher,source,folder,apply):
    require(os.geteuid()==0,'Run the installer with sudo')
    root=Path(h.get(['systemctl','show',h.SERVICE,'-p','WorkingDirectory','--value']))
    require(root==h.EXPECTED_ROOT and h.get(['systemctl','is-active',h.SERVICE])=='active','Unexpected permanent Admin service')
    node=h.service_node()
    originals=['gateway.cjs','app-verification.js','index.html']
    require(all((root/n).is_file() and not (root/n).is_symlink() for n in originals),'Unexpected installed verification files')
    require(all(not (root/n).exists() for n in (ADAPTER,NEW_ASSET)),'Owner review files already present; inspect before retry')
    original={n:(root/n).read_bytes() for n in originals}
    meta={n:(root/n).stat() for n in originals}
    updated=patcher.patch_sources(*(original[n].decode('utf-8') for n in originals),
                  source['admin-owner-review-panel.html'],source['admin-owner-review-ui.js'])
    updated[ADAPTER]=source[ADAPTER]
    for name,data in updated.items():
        path=folder/('candidate-'+name);path.write_text(data)
        if path.suffix in ('.js','.cjs'):h.run([node,'--check',str(path)],timeout=20)
    h.run([node,'-e',"const x=require(process.argv[1]);if(typeof x.makeIdentityReview!=='function')process.exit(1)",str(folder/('candidate-'+ADAPTER))],timeout=20)
    before=baseline(h)
    schema=h.sql("""
SELECT (
 to_regclass('teyza_registration.owner_intake') IS NOT NULL
 AND to_regclass('teyza_registration.owner_identity_review_audit') IS NULL
 AND to_regprocedure('teyza_registration.record_owner_intake(uuid,text,text,text,text,text)') IS NULL
 AND to_regprocedure('teyza_registration.admin_owner_intake_queue(bytea,integer)') IS NULL
 AND to_regprocedure('teyza_registration.admin_release_new_owner(bytea,uuid,text,boolean,boolean)') IS NULL
)::text
""",True)
    require(schema=='true','Expected untouched identity review schema; inspect before retry')
    sql=source['004_vps_owner_identity_review.sql']+'\n'+source['005_admin_owner_review_grants.sql']
    h.sql('BEGIN;\n'+sql+'\nROLLBACK;')
    print('ADMIN SOURCE / MODULE GRAPH / SQL DRY RUN: PASSED',flush=True)
    if not apply:
        print('DRY RUN COMPLETE. No changes made.',flush=True);return
    backup=Path(tempfile.mkdtemp(prefix='teyza-owner-review-backup-',dir='/root'))
    backup.chmod(0o700)
    for n in originals:shutil.copy2(root/n,backup/n)
    print('ADMIN BACKUP:',backup,flush=True)
    installed=False;changed=False
    try:
        h.sql('BEGIN;\n'+sql+'\nCOMMIT;');installed=True
        verify_permissions(h,True)
        changed=True
        for n,data in updated.items():
            h.atom(root/n,data.encode('utf-8'),meta.get(n,meta['app-verification.js'] if n==NEW_ASSET else meta['gateway.cjs']))
        h.run(['systemctl','restart',h.SERVICE],timeout=40)
        h.wait_health()
        require(baseline(h)==before,'Existing endpoint or service status changed')
        require(web_status(h,'admin.teyza.co.za','/admin/staff-v72-owner-review.js')==200,'Owner review asset unavailable')
        require(web_status(h,'admin.teyza.co.za','/admin/registrations/identity/list',True) in (401,403),'Identity queue unauthenticated request not denied')
        verify_permissions(h,True)
        print('ADMIN OWNER IDENTITY QUEUE: INSTALLED',flush=True)
        print('UNAUTHENTICATED IDENTITY ACCESS: DENIED')
        print('DIRECT STAFF TABLE ACCESS: DENIED')
        print('IDENTITY RELEASE / PUBLIC SIGNUP: DISABLED')
        print('EXISTING ADMIN / DIRECTORY / LOOPBACK GATEWAY: UNCHANGED')
        print('ADMIN OWNER REVIEW INSTALLATION PASSED',flush=True)
    except Exception:
        print('DEPLOYMENT FAILED; restoring original Admin files and revoking new grant',flush=True)
        errors=[]
        # Revoke first so no new queue permission survives a failed restore.
        if installed:
            try:h.sql('REVOKE EXECUTE ON FUNCTION teyza_registration.admin_owner_intake_queue(bytea,integer) FROM teyza_staff_app;')
            except Exception:errors.append('revoke queue grant')
        if changed:
            try:
                for n,data in original.items():h.atom(root/n,data,meta[n])
                (root/ADAPTER).unlink(missing_ok=True)
                (root/NEW_ASSET).unlink(missing_ok=True)
                h.run(['systemctl','restart',h.SERVICE],timeout=40)
                h.wait_health()
            except Exception:errors.append('restore Admin files/service')
        print('ROLLBACK:', 'CHECK '+', '.join(errors) if errors else 'ADMIN RESTORED',flush=True)
        if installed:print('Private additive 004 schema retained; inspect before retry. No customer data dropped.',flush=True)
        raise SystemExit('Owner review deployment stopped.')

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('bundle',type=Path)
    parser.add_argument('--expected-sha256',required=True)
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument('--apply',action='store_true')
    mode.add_argument('--check-bundle',action='store_true')
    args=parser.parse_args()
    source=read_bundle(args.bundle,args.expected_sha256.lower())
    with tempfile.TemporaryDirectory(prefix='teyza-admin-owner-deploy-') as td:
        folder=Path(td)
        helper,patcher=validate_archive(source,folder)
        if args.check_bundle:
            subprocess.run(['node','--check',str(folder/ADAPTER)],check=True)
            subprocess.run(['node','-e',"if(typeof require(process.argv[1]).makeIdentityReview!=='function')process.exit(1)",str(folder/ADAPTER)],check=True)
            print('ADMIN OWNER REVIEW ARCHIVE: PASSED');return
        deploy(helper,patcher,source,folder,args.apply)

if __name__=='__main__':
    try:main()
    except RuntimeError as e:raise SystemExit(str(e))
