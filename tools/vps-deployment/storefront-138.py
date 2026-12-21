#!/usr/bin/env python3
"""Repair the commerce proxy limit, independently inspect public listing contracts."""
import os, pathlib, re, subprocess as sp, tempfile, shutil, time, json, sys
P=pathlib.Path
def run(*args, data=None):
    return sp.run(args,input=data,stdout=sp.PIPE,check=True).stdout.decode().strip()

def patch(source):
    pattern=r'(?m)^[ \t]*location\s+=\s+/api/commerce/v1\s*\{[^{}]*\}'
    blocks=re.findall(pattern,source)
    if len(blocks)!=1: raise ValueError("Expected one exact merchant location")
    old=blocks[0]
    if 'proxy_pass ' not in old: raise ValueError("Unexpected merchant proxy")
    if '# Teyza 138 storefront limit' in old:return source
    if old.count('client_max_body_size 16k;')!=1: raise ValueError("Unexpected previous body limit")
    # Leave the other routes bounded. Original application checks still required.
    new=old.replace('client_max_body_size 16k;',"""# Teyza 138 storefront limit
        client_max_body_size 720k;
        set $teyza138_length $content_length;
        if ($http_x_teyza_native_profile = 1) { set $teyza138_length 0; }
        if ($teyza138_length ~ "^(?:[1-9][0-9]{5,}|[2-9][0-9]{4}|1[7-9][0-9]{3}|16[4-9][0-9]{2}|1639[0-9]|1638[5-9])$") { return 413; }""")
    return source.replace(old,new)

def probe(n,profile=True):
    hdr=['-H','X-Teyza-Native-Profile: 1'] if profile else []
    return run('curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-sS','--max-time','10','-H','Content-Type: application/json','-H','Expect:',*hdr,'--data-binary','@-','-o','/dev/null','-w','%{http_code}','https://teyza.co.za/api/commerce/v1',data=b'{}'+b' '*(n-2))

def install():
    conf=run('nginx','-T')
    files=re.split(r'(?m)^# configuration file (.+):$',conf)
    paths={P(files[i]).resolve() for i in range(1,len(files),2) if re.search(r'location\s+=\s+/api/commerce/v1\s*\{',files[i+1])}
    if len(paths)!=1: raise ValueError("Merchant config not unique")
    path=paths.pop()
    if P('/etc/nginx') not in path.parents:raise ValueError("Unexpected config directory")
    old=path.read_text()
    if '# Teyza 138 storefront limit' in old:
        if probe(700000)!='401' or probe(17000,False)!='413':raise ValueError("Existing verification failed")
        print("Upload size check already installed");return
    new=patch(old)
    if probe(100)!='401' or probe(700000)!='413':raise ValueError("Unexpected original profile response")
    backup=P(tempfile.mkdtemp(prefix='teyza-proxy-138-',dir='/root'))/path.name
    shutil.copy2(path,backup)
    print('Backup',backup,flush=True)
    def write(s):
        with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:tmp=P(f.name)
        try:
            shutil.copy2(backup,tmp)
            tmp.write_text(s)
            os.replace(tmp,path)
            run('nginx','-t')
            run('systemctl','reload','nginx')
        finally:tmp.unlink(missing_ok=True)
    if path.read_text()!=old:raise ValueError('Config changed')
    try:
        write(new)
        time.sleep(2)
        codes=[probe(700000),probe(17000,False),probe(750000)]
        print("Profile, ordinary, oversized HTTP",codes)
        if codes!=['401','413','413']:raise RuntimeError("Unexpected response")
    except BaseException:
        write(old);print('Prior proxy restored');raise
    print('PROFILE_PROXY_READY; authenticated image save still requires device test')

def audit():
    for q in ('Meva+Essentials','Teyza+Sevives'):
        print(q,'direct reader HTTP',run('curl','--disable','--noproxy','*','--max-time','10','-sS','-o','/dev/null','-w','%{http_code}','http://127.0.0.1:8794/api/registration/v1/approved-listings?q='+q))
    logs=run('journalctl','-u','teyza-approved-listings.service','--no-pager','-n','40','-o','cat')
    print('Reader diagnostics',re.findall(r'APPROVED_LISTINGS (?:\w+_failed)(?: sqlstate=[A-Z0-9]{5})?',logs)[-5:])
    print(run('runuser','-u','postgres','--','psql','-X','-d','teyza_staff','-P','pager=off','-v','ON_ERROR_STOP=1',data=b"""
BEGIN READ ONLY;
SET LOCAL statement_timeout='8s';
SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='teyza_registration'::regnamespace AND proname IN ('public_approved_business_search','public_approved_nearby');
SET LOCAL ROLE teyza_approved_listing_reader;
WITH r AS MATERIALIZED (SELECT q,teyza_registration.public_approved_business_search(q) AS res FROM (VALUES ('Meva Essentials'),('Teyza Sevives')) v(q))
SELECT q,res->>'status' AS status,res#>>'{result,provider}' AS provider,
jsonb_array_length(res#>'{result,entries}') AS matches,
(SELECT jsonb_object_agg(key,jsonb_typeof(value)) FROM jsonb_each(res#>'{result,entries,0}')) AS field_types
FROM r;
ROLLBACK;
"""))
if __name__=='__main__':
    os.umask(0o077)
    if sys.argv[1:]==['install']:
        try:install()
        finally:audit()
    elif sys.argv[1:]==['audit']:audit()
    else:sys.exit('Use audit or install')
