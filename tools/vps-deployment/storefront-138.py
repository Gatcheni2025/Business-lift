#!/usr/bin/env python3
"""Repair the commerce proxy limit, independently inspect public listing contracts."""
import os, pathlib, re, subprocess as sp, tempfile, shutil, time, json, sys
P=pathlib.Path
def run(*args, data=None):
    return sp.run(args,input=data,stdout=sp.PIPE,check=True).stdout.decode().strip()

def patch(source):
    pattern=r'(?m)^[ \t]*location\s+=\s+/api/commerce/v1\s*\{(?:[ \t]*\n|[ \t]*#[^\n]*\n|[ \t]*limit_except[^\n]*\n|[ \t]*if [^\n]*\n)*[ \t]*client_max_body_size 16k;'
    blocks=re.findall(pattern,source)
    if len(blocks)!=1: raise ValueError("Expected exact merchant location followed by 16k limit")
    old=blocks[0]
    # Leave the other routes bounded. Original application checks still required.
    new=old.replace('client_max_body_size 16k;',"""# Teyza 138 storefront limit
        client_max_body_size 720k;
        set $teyza138_length $content_length;
        if ($http_x_teyza_native_profile = 1) { set $teyza138_length 0; }
        if ($teyza138_length ~ "^(?:[1-9][0-9]{5,}|[2-9][0-9]{4}|1[7-9][0-9]{3}|16[4-9][0-9]{2}|1639[0-9]|1638[5-9])$") { return 413; }""")
    return source.replace(old,new,1)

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
guard=r"""function cardShape(x,base,search=false){
 if(!x||typeof x!=='object'||Array.isArray(x))return false;
 const {aboutBusiness,coverUrl,...prior}=x;
 if(Object.hasOwn(x,'aboutBusiness')&&!(typeof aboutBusiness==='string'&&aboutBusiness.length<=1000&&!/[\x00-\x1f\x7f]/.test(aboutBusiness)))return false;
 if(Object.hasOwn(x,'coverUrl')){
   const prefix='https://teyza.co.za/public-business-logos/'+x.id+'-';
   if(typeof coverUrl!=='string'||!coverUrl.startsWith(prefix)||!(/^[a-f0-9]{64}\.jpg$/).test(coverUrl.slice(prefix.length)))return false;
 }
 return priorCardShape138(prior,base,search);
}
function priorCardShape138(x,base,search=false){"""
anchor='function cardShape(x,base,search=false){'
def reader_patch(old):
    if old.count(anchor)!=1 or 'priorCardShape138' in old:raise ValueError('Unexpected reader source')
    return old.replace(anchor,guard)
def verify_reader():
    for q in ('Meva+Essentials','Teyza+Sevives'):
        data=json.loads(run('curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-fsS','--max-time','12','https://teyza.co.za/api/registration/v1/approved-listings?q='+q))
        if data.get('provider')!='teyza_verified_search' or not any(row.get('name')==q.replace('+',' ') and row.get('teyzaVerified') is True for row in data.get('entries',[])):raise ValueError("Missing business")
        print(q,'verified public result')
def mapcheck():
    coords=run('runuser','-u','postgres','--','psql','-XqAt','-d','teyza_staff','-v','ON_ERROR_STOP=1',data=b"""
BEGIN READ ONLY;
SELECT a.record#>>'{location,latitude}',a.record#>>'{location,longitude}'
FROM teyza_registration.applications a JOIN teyza_registration.public_final_submissions f USING(registration_id)
WHERE f.mode='agent_free' AND f.state='approved' AND a.status='approved'
AND a.record#>>'{business,name}'='Meva Essentials'
AND a.record#>>'{business,locationPublicationConsent}'='true'
AND a.record#>>'{location,mapPublicationPending}'='false'
AND a.record#>>'{location,geographyChecked}'='true';
ROLLBACK;
""")
    if not re.fullmatch(r'-?[0-9.]+[|][0-9.]+',coords):
        print('No unique confirmed Meva location');return
    lat,lon=map(float,coords.split('|'))
    for k in ('spaza','variety','wholesale'):
        url=f'http://127.0.0.1:8794/api/registration/v1/approved-listings?lat={lat:.6f}&lon={lon:.6f}&radius=3000&category={k}'
        body=json.loads(run('curl','--disable','--noproxy','*','-sS','--max-time','10','-K','-',data=('url = "'+url+'"'+chr(10)).encode()))
        print(k,'provider',body.get('provider',body.get('status')),'Meva verified pin',any(e.get('name')=='Meva Essentials' and e.get('teyzaVerified') is True for e in body.get('entries',[])))
def reader():
    unit='teyza-approved-listings.service'
    def pidpath():
        pid=int(run('systemctl','show',unit,'-p','MainPID','--value'))
        if pid<=1:raise ValueError('Reader not running')
        return P('/proc')/str(pid)
    proc=pidpath()
    args=proc.joinpath('cmdline').read_bytes().decode().split(chr(0))
    files=[s for s in args if P(s).name=='approved-listings-runtime.cjs']
    if len(files)!=1:raise ValueError('Unexpected reader command')
    target=P(files[0])
    if not target.is_absolute():target=(proc/'cwd').resolve()/target
    path=proc/'root'/target.relative_to('/')
    sha=run('git','hash-object',str(path))
    print('Live reader',target,sha)
    old=path.read_text()
    if guard in old:return verify_reader()
    if sha!='c7394398f063d365171c3ea9315ba4170b3da0e1':
        print('Reader shape',*[s[:240] for s in old.splitlines() if s.startswith(('function cardShape','const cardKeys','const searchKeys','const keys='))])
        raise ValueError('Unrecognised reader; no change')
    if not re.fullmatch(r'/opt/[A-Za-z0-9./_-]+',str(target)) or '..' in target.parts:raise ValueError('Unexpected target')
    override=P('/etc/systemd/system')/(unit+'.d')/'98-storefront-138.conf'
    if override.exists():raise ValueError('Existing override')
    stage=P(tempfile.mkdtemp(prefix='teyza-reader-138-',dir='/opt'))
    fixed=stage/target.name
    fixed.write_text(reader_patch(old));fixed.chmod(0o644);stage.chmod(0o755)
    run(str((proc/'exe').resolve()),'--check',str(fixed))
    if not override.parent.exists():
        override.parent.mkdir();override.parent.chmod(0o755)
    print('Reader override',override,flush=True)
    def reload():
        run('systemctl','daemon-reload')
        run('systemctl','restart',unit)
        time.sleep(3)
    with override.open('x') as f:f.write('[Service]\nBindReadOnlyPaths='+str(fixed)+':'+str(target)+'\n')
    try:
        override.chmod(0o644)
        reload()
        if (pidpath()/'root'/target.relative_to('/')).read_bytes()!=fixed.read_bytes():raise ValueError('Mount mismatch')
        verify_reader()
    except BaseException:
        override.unlink();reload();print('Original reader restored');raise
    print('PUBLIC_SEARCH_READY')
if __name__=='__main__':
    os.umask(0o077)
    if sys.argv[1:]==['install']:
        for task in (install,reader,mapcheck,audit):
            try:task()
            except Exception as e: print('STOPPED',task.__name__,str(e)[:220]);sys.exitcode=1
        sys.exit(getattr(sys,'exitcode',0))
    elif sys.argv[1:]==['audit']:audit()
    else:sys.exit('Use audit or install')
