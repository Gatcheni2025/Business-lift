#!/usr/bin/env python3
"""Explicit all-approved-agent admission, independently of full commerce release."""
import argparse, hashlib, json, os, pathlib, re, stat, subprocess, tempfile, time
R=pathlib.Path('/opt/teyza-agent-native-125')
S='services/teyza-vps-registration/agent-assist/'
SERVICE='teyza-agent-native-125.service'
NODE='/opt/teyza/runtime/node-v22.23.5-linux-x64/bin/node'
DB=['runuser','-u','postgres','--','psql','-X','-qAt','-w','-d','teyza_staff','-v','ON_ERROR_STOP=1']
FILES={
 'native-owner-release-main.cjs':('9e58f32e3f32265fe9e7da810305d41262dce209','native-agent-main.cjs','decb4e162ce87d178ab73d3bd3b54a1600e4b732'),
 'native-owner-release-gate.cjs':('9f653d7bbd78c1f82442f5dbc84a8bb41e35ec66','native-owner-release-gate.cjs','939386dcfa2526fb29e6fbcd2f792cadf919825d'),
 'native-owner-release-gate.test.cjs':('8bfa01aab7c251fb7404e2738aced37ff0e6caf3',None,None),
 'native-agent-enrollment-132.sql':('ca6c1b4cf7a3c9bb56c877f72c8e04a3019a6a39',None,None),
}
def need(v,msg):
    if not v: raise RuntimeError(msg)
def run(args,data=None):
    r=subprocess.run(args,input=data,capture_output=True,timeout=100)
    need(r.returncode==0,str(args[0])+' failed ('+str(r.returncode)+')')
    return r.stdout
def db(q):return run(DB,q.encode()).decode().strip()
def blob(b):return hashlib.sha1(('blob '+str(len(b))+'\0').encode()+b).hexdigest()
def read(p):
    st=p.lstat()
    need(p.resolve()==p and stat.S_ISREG(st.st_mode) and st.st_uid==0 and not st.st_mode&0o022,'Unsafe runtime source')
    return p.read_bytes(),stat.S_IMODE(st.st_mode),st.st_gid
def write(p,b,mode,gid):
    fd,tmp=tempfile.mkstemp(dir=p.parent)
    try:
        with os.fdopen(fd,'wb') as f:
            f.write(b);f.flush();os.fchown(f.fileno(),0,gid);os.fchmod(f.fileno(),mode);os.fsync(f.fileno())
        os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
def web(route,post=False):
    args=['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-sS','--max-time','10','-w','\n%{http_code}']
    if post:args+=['-X','POST','-H','Origin: https://teyza.co.za','-H','Content-Type: application/json', '--data','{"legalType":"individual"}' if route=='create' else '{}']
    payload,status=run(args+['https://teyza.co.za/api/registration/v1/agent-native/'+route]).rsplit(b'\n',1)
    return int(status),json.loads(payload)
def wait_ready(opened):
    until=time.monotonic()+100
    while time.monotonic()<until:
        try:
            code,r=web('readiness')
            if code==200 and r.get('agentLoginEnabled') is True and r.get('enabled') is opened and (not opened or (r.get('ownerLoginEnabled') is True and r.get('approvalEnabled') is True and r.get('ownerCommerceEnabled') is False)):return r
        except (RuntimeError,ValueError,subprocess.TimeoutExpired):pass
        time.sleep(5)
    raise RuntimeError('Requested enrollment readiness not established')
def main():
    os.umask(0o077)
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['preflight','install','verify','close']);p.add_argument('--ref',required=True);a=p.parse_args()
    need(os.geteuid()==0 and re.fullmatch('[a-f0-9]{40}',a.ref),'Root and pinned commit required')
    if a.mode=='close':
        need(db('UPDATE teyza_agent_assist.native_release_control SET agent_enrollment_enabled=false WHERE singleton RETURNING singleton;')=='t','Enrollment gate not found')
        print('AGENT_ENROLLMENT_CLOSED; EXISTING_ACCOUNTS_RETAINED');return
    src={}
    for name,(sha,_,_) in FILES.items():
        b=run(['curl','--disable','--proto','=https','-fsS','--max-time','60','https://raw.githubusercontent.com/Gatcheni2025/Business-lift/'+a.ref+'/'+S+name])
        need(blob(b)==sha,'Source pin differs: '+name);src[name]=b
    need(run(['systemctl','is-active',SERVICE]).strip()==b'active','Agent service inactive')
    need(run(['systemctl','show',SERVICE,'-p','WorkingDirectory','--value']).strip()==str(R).encode(),'Unexpected agent service binding')
    def verify():
        for name,(_,target,_) in FILES.items():
            if target:need(read(R/target)[0]==src[name],'Live runtime source differs')
        need(db('SELECT teyza_agent_assist.native_agent_enrollment_ready() AND NOT teyza_agent_assist.native_public_release_ready();')=='t','Independent enrollment admission differs')
        print('Readiness:',json.dumps(wait_ready(True)),flush=True)
        for route in ('agent_me','agent_list','create'):
            code,_=web(route,True);need(code==401,'Unauthenticated route not denied: '+route+' HTTP '+str(code))
        print('ALL_APPROVED_AGENTS_OPEN; FREE_REGISTRATION_ONLY; NO_PAYMENT_OR_MESSAGE_SENT')
    if a.mode=='verify':verify();return
    need(db('SELECT NOT teyza_agent_assist.native_public_release_ready();')=='t','Full release already active; review before changing')
    need(db("""SELECT EXISTS(SELECT 1 FROM teyza_agent_assist.owner_bindings b JOIN teyza_registration.public_final_submissions f ON f.intake_id=b.intake_id WHERE f.mode='agent_free' AND f.state='approved' AND teyza_agent_assist.native_approved_owner_127(b.uid) AND teyza_registration.commerce_listing_active(f.registration_id));""")=='t','No completed approved free owner listing found')
    need(db("SELECT to_regprocedure('teyza_agent_assist.native_agent_enrollment_ready()') IS NULL;")=='t','Admission migration already present; no overwrite')
    old={};new={}
    for name,(_,target,prev) in FILES.items():
        if target:
            path=R/target;old[path]=read(path);need(blob(old[path][0])==prev,'Existing runtime source differs: '+target);new[path]=src[name]
    with tempfile.TemporaryDirectory() as root:
        stage=pathlib.Path(root)
        for name,b in src.items():(stage/name).write_bytes(b)
        run([NODE,'--check',stage/'native-owner-release-main.cjs'])
        run([NODE,'--test',stage/'native-owner-release-gate.test.cjs'])
    sql=src['native-agent-enrollment-132.sql'];need(sql.count(b'\nCOMMIT;\n')==1,'Migration boundary differs')
    run(DB,sql.replace(b'\nCOMMIT;\n',b'\nROLLBACK;\n'))
    print('PASS: prior approved listing, pinned sources, gate fixtures and rollback-only SQL',flush=True)
    print('Eligible password-ready agents:',db('SELECT count(*) FROM teyza_agent_assist.agent_profiles WHERE teyza_agent_assist.native_agent_eligible(auth_uid);'),flush=True)
    if a.mode=='preflight':print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
    backup=pathlib.Path(tempfile.mkdtemp(prefix='teyza-agent-enrollment-132-',dir='/root'))
    for path,(b,mode,gid) in old.items():(backup/path.name).write_bytes(b)
    (backup/'manifest.json').write_text(json.dumps([{'path':str(path),'mode':mode,'gid':gid} for path,(b,mode,gid) in old.items()]))
    print('Private rollback backup:',backup,flush=True)
    need(all(read(path)==entry for path,entry in old.items()),'Concurrent runtime change')
    run(DB,sql)
    try:
        run(['systemctl','stop',SERVICE])
        for path,b in new.items():write(path,b,old[path][1],old[path][2])
        run(['systemctl','start',SERVICE])
        wait_ready(False)
        need(db('UPDATE teyza_agent_assist.native_release_control SET agent_enrollment_enabled=true WHERE singleton AND NOT enabled RETURNING singleton;')=='t','Admission flag not changed')
        verify()
    except BaseException:
        db('UPDATE teyza_agent_assist.native_release_control SET agent_enrollment_enabled=false WHERE singleton;')
        run(['systemctl','stop',SERVICE])
        for path,(b,mode,gid) in old.items():write(path,b,mode,gid)
        run(['systemctl','start',SERVICE])
        print('PREVIOUS_RUNTIME_RESTORED; ENROLLMENT_CLOSED; ADDITIVE_SQL_RETAINED',flush=True);raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED:',str(e) if isinstance(e,RuntimeError) else type(e).__name__,flush=True);raise SystemExit(1)
