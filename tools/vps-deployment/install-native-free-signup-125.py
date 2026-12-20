#!/usr/bin/env python3
"""Remove paid choices from the restricted native agent form only; no DB or payment changes."""
import argparse, hashlib, json, os, re, stat, subprocess, sys, tempfile, time
from pathlib import Path

SERVICE='teyza-agent-native-125.service'
RUNTIME=Path('/opt/teyza-agent-native-125')
SITE=Path('/opt/teyza-agent-site-125')
BACKEND=RUNTIME/'native-registration.cjs'
HTML=SITE/'agent-registration.html'
CONTRACT=RUNTIME/'case-contract.cjs'
CONTRACT_SHA='ae540977bfb2401730fe480203cf303d3478c176cf0aea27177f3067e7c7d94a'
PREFIX='https://teyza.co.za/api/registration/v1/agent-native/'
# Only known SMS and WhatsApp-v1 production sources; do not silently rewrite new versions.
VARIANTS=[
 ('e0cff8bb9ed49f384d2ee8931428a35a0f217a593bedd54b104af05d19174069','c36e2198c6b05852ecf87f99eaea6c1ef56238958c5655d688ce26ec471408d6','ab36035480cc3d93d0cf48410af6cb5ec839b011ebe75b40fd411b3cf5a12156','346be10244b4de22d20993d46b4080fb69dace5b2aa0e2873ea5c316c62d1d76','body'),
 ('b89daddba1d35404e6791affff8b9f1d8f09b6ccd441bdec3584dd4a42a845f1','e8488d9bf740f990bf61407e3a3a0ad5b6f1d6ead0dd7468e612b0a9a698de0a','a2c50906c1b9389b77f8c986d651f79ad683cd71f44bd84a2f29a787994ee4d7','dfefd77fb25c381fa553b14d2b6176837a156d6b06ed8231fa8e325da4f8d0a0','fields')
]
NOTE='<p class="muted">There is no membership selection or payment during agent registration. Business owners can choose whether to sell on Teyza after their business is approved.</p>\n'
TEST="'use strict';\nconst test=require('node:test'),assert=require('node:assert/strict');\nconst {createNativeRegistration}=require('./native-registration.cjs');\nconst {phoneDigest}=require('./case-contract.cjs');\ntest('native agent registration creates no tier or billing obligation, even from cached older forms',async()=>{\n const secret='a'.repeat(64),uid='fixture-agent',mobile='+27710000001';\n const cases=[],sends=[];\n const handle=createNativeRegistration({secret,agentReady:()=>true,registrationReady:()=>true,\n  sessions:{verify:async()=>({uid})},agentAuth:{ready:()=>true},agentProfile:async()=>({uid,state:'approved',phoneHash:phoneDigest(secret,'+27710000002')}),\n  agentRepository:{create:async r=>cases.push(r),recordOtpSent:async()=>{}},\n  ownerLogin:{ready:()=>true},ownerAdmission:{ready:()=>true},otp:{ready:()=>true,start:async r=>{sends.push(r);return {sent:true,challengeId:'VE'+'a'.repeat(32)};}}});\n const body={name:'Fixture Shop',role:'business',category:'Retail',about:'Fixture business profile',address:'Example street',area:'Central',city:'Durban',province:'KwaZulu-Natal',legalType:'individual',ownerPhone:mobile,consent:true,location:{latitude:-29.85,longitude:31,accuracyM:20,capturedAt:Date.now()}};\n for(const legacy of [{},{tier:'listing'},{tier:'plus'}]){\n  assert.equal((await handle({action:'create',body:{...body,...legacy},bearer:'fixture'})).status,201);\n  const details=cases.at(-1).details;\n  for(const key of ['tier','cents','billingEmail','payment','membership'])assert.equal(Object.hasOwn(details,key),false);\n }\n for(const extra of [{tier:'other'},{cents:9900},{billingEmail:'x@example.invalid'},{payment:true}]){\n  assert.equal((await handle({action:'create',body:{...body,...extra},bearer:'fixture'})).status,400);\n }\n assert.equal(cases.length,3);assert.equal(sends.length,3);\n assert.equal((await handle({action:'owner_activate',body:{cents:9900},bearer:'fixture'})).status,404);\n});\n"

def need(v,m):
    if not v: raise RuntimeError(m)
def run(args,timeout=40):
    p=subprocess.run(args,capture_output=True,timeout=timeout)
    need(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def prop(k):return run(['systemctl','show',SERVICE,'-p',k,'--value']).decode().strip()
def sha(b):return hashlib.sha256(b).hexdigest()
def protected(p):
    s=p.lstat()
    need(stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1 and p.resolve()==p and not s.st_mode&0o022,'Unexpected file protection '+p.name)
    return s
def curl(url,post=False,empty_body=False):
    a=['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','--proto','=https','-sS','--max-time','15']
    if post:
        a+=['-o','/dev/null','-w','%{http_code}','-X','POST','-H','Origin: https://teyza.co.za']
        if not empty_body:a+=['-H','Content-Type: application/json','--data','{}']
    else:a+=['-f']
    return run(a+[url])
def readiness():
    need(prop('WorkingDirectory')==str(RUNTIME) and prop('User')=='teyza_agent_native' and prop('ActiveState')=='active','Unexpected native systemd binding')
    f=json.loads(curl(PREFIX+'readiness'))
    need(f.get('native') is True and f.get('agentLoginEnabled') is True and f.get('enabled') is False and f.get('ownerLoginEnabled') is False and f.get('pilotEnabled') is False,'Full release and pilot must remain closed for this patch')
    # Evidence status requires a zero-length POST; a JSON object is rejected before authentication.
    need(curl(PREFIX+'agent_me',True)==b'401','Existing agent authentication gate differs')
    need(curl(PREFIX+'owner_evidence_status',True,empty_body=True)==b'401','Existing evidence authentication gate differs')
    need(curl(PREFIX+'owner_activate',True)==b'404','Existing payment gate differs')
def patch_backend(raw,field):
    old='    const parsed=draft('+field+',now());'
    new="""    // Legacy cached forms may still send a tier; never persist or activate it.
    const {tier:legacyTier,...unpaidFields}="""+field+""";
    if(legacyTier!==undefined&&!['listing','plus'].includes(legacyTier))return bad();
    const parsed=draft({...unpaidFields,tier:'listing'},now());
    delete parsed.details.tier;"""
    s=raw.decode();need(s.count(old)==1,'Native draft anchor differs')
    return s.replace(old,new).encode()
def patch_html(raw):
    lines=raw.decode().splitlines(keepends=True)
    need(sum('<h3>Membership selection</h3>' in line for line in lines)==1,'Membership section differs')
    return ''.join(NOTE if '<h3>Membership selection</h3>' in l else l for l in lines).encode()
def state():
    for p in [BACKEND,HTML,CONTRACT]:protected(p)
    b,h,c=BACKEND.read_bytes(),HTML.read_bytes(),CONTRACT.read_bytes()
    need(sha(c)==CONTRACT_SHA,'Shared registration contract differs; no changes')
    need(curl('https://teyza.co.za/agent-registration.html')==h,'Live page differs from disk')
    for oldb,newb,oldh,newh,field in VARIANTS:
        if (sha(b),sha(h))==(oldb,oldh):
            nb,nh=patch_backend(b,field),patch_html(h)
            need(sha(nb)==newb and sha(nh)==newh,'Patched source digest differs')
            return False,b,h,c,nb,nh
        if (sha(b),sha(h))==(newb,newh):return True,b,h,c,b,h
    raise RuntimeError('Existing native source is not an exact recognised release; no changes')
def fixtures(b,c,h):
    need(b'name="tier"' not in h and b'R59' not in h and b'R99' not in h and NOTE.encode() in h,'Unexpected plan selector')
    pid=prop('MainPID');need(pid.isdigit() and int(pid)>1,'Missing native process')
    node=os.readlink('/proc/'+pid+'/exe')
    with tempfile.TemporaryDirectory() as d:
        p=Path(d)
        (p/'native-registration.cjs').write_bytes(b)
        (p/'case-contract.cjs').write_bytes(c)
        (p/'test.cjs').write_text(TEST)
        run([node,'--check',str(p/'native-registration.cjs')])
        run([node,'--test',str(p/'test.cjs')])
    print('PASS: exact native source, paid selection removed, no paid tier stored, billing fields denied, payment route disabled',flush=True)
def atom(p,data,meta):
    fd,t=tempfile.mkstemp(dir=p.parent,prefix='.teyza-free-')
    try:
        with os.fdopen(fd,'wb') as out:out.write(data);out.flush();os.fsync(out.fileno())
        os.chown(t,meta.st_uid,meta.st_gid);os.chmod(t,stat.S_IMODE(meta.st_mode));os.replace(t,p)
    finally:
        if os.path.exists(t):os.unlink(t)
def wait_ready():
    for _ in range(25):
        try:
            readiness()
            if state()[0]:return
        except Exception:pass
        time.sleep(1)
    raise RuntimeError('Live patched health not confirmed')
def main():
    os.umask(0o077);p=argparse.ArgumentParser();p.add_argument('mode',choices=('preflight','install','verify'));a=p.parse_args()
    need(os.geteuid()==0,'Root required')
    readiness();done,b,h,c,nb,nh=state();fixtures(nb,c,nh)
    if a.mode=='preflight':
        print('PREFLIGHT_PASSED; NO_PRODUCTION_CHANGE');return
    if a.mode=='verify':
        need(done,'Free signup patch not installed')
        print('FREE_AGENT_SIGNUP_VERIFIED; REGISTRATION_STILL_CLOSED; NO_PAYMENT_OR_ACCOUNT_CHANGE');return
    if done:
        print('FREE_AGENT_SIGNUP_ALREADY_INSTALLED; REGISTRATION_STILL_CLOSED');return
    meta={x:protected(x) for x in [BACKEND,HTML]}
    backup=Path(tempfile.mkdtemp(prefix='teyza-free-agent-125-',dir='/root'))
    (backup/'native-registration.cjs').write_bytes(b);(backup/'agent-registration.html').write_bytes(h)
    print('Private rollback backup:',backup,flush=True)
    need(state()[1:4]==(b,h,c),'Concurrent source change')
    stopped=False
    try:
        run(['systemctl','stop',SERVICE]);stopped=True
        atom(BACKEND,nb,meta[BACKEND]);atom(HTML,nh,meta[HTML])
        run(['systemctl','start',SERVICE],90);stopped=False;wait_ready()
        print('FREE_AGENT_SIGNUP_VERIFIED; REGISTRATION_STILL_CLOSED; NO_PAYMENT_OR_ACCOUNT_CHANGE')
    except Exception:
        try:
            if not stopped:run(['systemctl','stop',SERVICE])
            atom(BACKEND,b,meta[BACKEND]);atom(HTML,h,meta[HTML]);run(['systemctl','start',SERVICE],90)
            readiness();need(not state()[0],'Unexpected rollback source')
            print('PREVIOUS_NATIVE_SOURCE_RESTORED',flush=True)
        except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
        raise
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
