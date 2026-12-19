#!/usr/bin/env python3
"""Read-only launch audit; optional explicitly authorised rotation of one restricted pilot owner."""
import argparse,getpass,hashlib,hmac,json,os,re,subprocess,sys,tempfile,time
from pathlib import Path
CFG=Path('/etc/teyza-agent-assist/owner-pilot.json')
KEY=Path('/etc/teyza-agent-assist/phone-hmac')
SERVICE='teyza-agent-native-125.service'
EVIDENCE='teyza-agent-evidence-125.service'
PREFIX='https://teyza.co.za/api/registration/v1/agent-native/'
AGENT=re.compile(r'teyza-native-agent-[0-9a-f-]{36}')
HASH=re.compile(r'[a-f0-9]{64}')
def need(v,m):
    if not v:raise RuntimeError(m)
def run(args,data=None,timeout=45):
    p=subprocess.run(args,input=data,capture_output=True,timeout=timeout)
    need(p.returncode==0,args[0]+' failed ('+str(p.returncode)+')')
    return p.stdout
def sql(q):
    return run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff','-f','-'],q.encode()).decode().strip()
def query(q):return sql('BEGIN READ ONLY;\n'+q+'\nCOMMIT;')
def active(unit):
    p=subprocess.run(['systemctl','is-active',unit],capture_output=True,timeout=10)
    return p.returncode==0 and p.stdout.strip()==b'active'
def flags():
    x=json.loads(run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','--proto','=https','-fsS','--max-time','12',PREFIX+'readiness']))
    need(x.get('schema')==1 and x.get('native') is True and type(x.get('pilotEnabled')) is bool,'Unexpected native readiness response')
    return {k:x.get(k) for k in ('native','agentLoginEnabled','pilotEnabled','enabled','ownerLoginEnabled')}
def db_binding():
    return json.loads(query("SELECT jsonb_build_object('agentUid',agent_uid,'phoneHash',phone_hash,'expiresAt',round(extract(epoch FROM expires_at)*1000)::bigint) FROM teyza_agent_assist.native_pilot_evidence_config WHERE singleton;"))
def binding():
    c=json.loads(CFG.read_bytes())
    need(set(c)=={'agentUid','phoneHash','expiresAt'} and AGENT.fullmatch(c['agentUid']) and HASH.fullmatch(c['phoneHash']) and type(c['expiresAt']) is int,'Unexpected private pilot configuration')
    db=db_binding()
    need(c==db,'Private pilot configuration and evidence binding differ')
    return c
def denied():
    p=run(['curl','--disable','--noproxy','*','--resolve','teyza.co.za:443:127.0.0.1','-sS','--max-time','12','-X','POST','-H','Origin: https://teyza.co.za','-o','/dev/null','-w','%{http_code}',PREFIX+'owner_evidence_status'])
    return p==b'401'
def audit():
    print('=== VPS NATIVE AGENT LAUNCH READINESS (READ ONLY) ===')
    for name in (SERVICE,EVIDENCE,'teyza-agent-mail-125.service','teyza-staff.service','teyza-real-registration.service','teyza-public-evidence.service','teyza-membership-card.service'):
        print(name, 'ACTIVE' if active(name) else 'NOT_ACTIVE')
    f=flags();print('Native readiness:',json.dumps(f,sort_keys=True))
    need(f['enabled'] is False and f['ownerLoginEnabled'] is False,'Expected restricted pilot; full registration flag differs')
    evidence_denied=denied();print('Unauthenticated evidence denied:',evidence_denied)
    need(evidence_denied,'Expected unauthenticated evidence denial')
    c=binding();print('Private file and database pilot binding: MATCH')
    print('Pilot minutes remaining:',max(0,(c['expiresAt']-int(time.time()*1000))//60000))
    results=query("""SELECT jsonb_build_object(
      'approved_agents',(SELECT count(*) FROM teyza_agent_assist.agent_profiles WHERE state='approved'),
      'native_agent_passwords',(SELECT count(*) FROM teyza_agent_assist.native_agent_credentials),
      'agent_cases_all',(SELECT count(*) FROM teyza_agent_assist.cases),
      'cases_with_provider_challenge',(SELECT count(*) FROM teyza_agent_assist.cases WHERE challenge_id IS NOT NULL),
      'owner_bound_cases',(SELECT count(*) FROM teyza_agent_assist.cases WHERE owner_uid LIKE 'teyza-vps-phone-%'),
      'native_owner_intakes',(SELECT count(*) FROM teyza_registration.owner_intake WHERE auth_project='teyza-vps-native-v1'),
      'native_owner_passwords',(SELECT count(*) FROM teyza_agent_assist.owner_credentials WHERE uid LIKE 'teyza-vps-phone-%'),
      'native_evidence_packets',(SELECT count(*) FROM teyza_agent_assist.native_pilot_evidence_packets),
      'native_evidence_images',(SELECT count(*) FROM teyza_registration.real_evidence_assets a JOIN teyza_agent_assist.native_pilot_evidence_packets p USING(intake_id)),
      'complete_native_evidence_packets',(SELECT count(*) FROM (SELECT a.intake_id FROM teyza_registration.real_evidence_assets a JOIN teyza_agent_assist.native_pilot_evidence_packets p USING(intake_id) GROUP BY a.intake_id HAVING count(DISTINCT a.slot)=3 AND bool_and(a.context_hash=p.context_hash)) q),
      'native_review_requests',(SELECT count(*) FROM teyza_registration.real_review_requests r JOIN teyza_registration.owner_intake o USING(intake_id) WHERE o.auth_project='teyza-vps-native-v1'),
      'native_canonical_owners',(SELECT count(*) FROM teyza_registration.owner_intake WHERE auth_project='teyza-vps-native-v1' AND canonical_owner_id IS NOT NULL)
    );""")
    x=json.loads(results)
    for k,v in x.items():print(k+':',v)
    # Read only membership metadata. Do not treat lack of a row as proof a payment provider did not charge.
    columns=query("SELECT coalesce(string_agg(column_name,',' ORDER BY column_name),'') FROM information_schema.columns WHERE table_schema='teyza_registration' AND table_name='memberships';")
    if 'intake_id' in columns.split(','):
        print('native_membership_rows:',query("SELECT count(*) FROM teyza_registration.memberships m JOIN teyza_registration.owner_intake o USING(intake_id) WHERE o.auth_project='teyza-vps-native-v1';"))
    else:print('Native membership linkage: separate verification required')
    print('FULL_RELEASE_NOT_AUTHORISED; NO_SMS_EMAIL_PAYMENT_OR_ACCOUNT_CHANGE')
def atom(data):
    fd,p=tempfile.mkstemp(dir=CFG.parent,prefix='.owner-pilot-')
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        os.chmod(p,0o600);os.chown(p,0,0);os.replace(p,CFG)
    finally:
        if os.path.exists(p):os.unlink(p)
def swap(old,new):
    for x in (old,new):
        need(AGENT.fullmatch(x['agentUid']) and HASH.fullmatch(x['phoneHash']) and type(x['expiresAt']) is int,'Invalid configuration')
    need(old['agentUid']==new['agentUid'],'Agent change is not permitted')
    q="""BEGIN;
    SET LOCAL lock_timeout='5s';
    WITH changed AS (
      UPDATE teyza_agent_assist.native_pilot_evidence_config
      SET phone_hash='%s',expires_at=to_timestamp(%d/1000.0)
      WHERE singleton AND agent_uid='%s' AND phone_hash='%s'
      AND round(extract(epoch FROM expires_at)*1000)::bigint=%d
      RETURNING 1
    ) SELECT count(*) FROM changed;
    COMMIT;"""%(new['phoneHash'],new['expiresAt'],old['agentUid'],old['phoneHash'],old['expiresAt'])
    need(sql(q)=='1','Concurrent evidence binding change; not rotated')
def rotate():
    need(active(SERVICE) and active(EVIDENCE),'Private services must both be active')
    old=binding();f=flags()
    need(f['enabled'] is False and f['ownerLoginEnabled'] is False and f['agentLoginEnabled'] is True,'Full registration must stay closed')
    # A completed/partially onboarded native test owner must be handled separately.
    need(query("SELECT count(*) FROM teyza_agent_assist.owner_bindings WHERE phone_hash='%s';"%old['phoneHash'])=='0','Current test owner has an existing native binding; preserve it and request review')
    print('This will replace the single allowed test number for two hours, briefly restart agent sign-in, and preserve all accounts and cases.')
    need(getpass.getpass('Type REPLACE ONE OWNER TEST after obtaining the new owner’s consent: ').strip()=='REPLACE ONE OWNER TEST','Rotation not authorised')
    phone=re.sub(r'[ ()-]','',getpass.getpass('Consenting new test owner mobile (hidden; never registered on Teyza): ').strip())
    if re.fullmatch(r'0[1-9][0-9]{8}',phone):phone='+27'+phone[1:]
    need(re.fullmatch(r'\+27[1-9][0-9]{8}',phone),'Invalid South African mobile number')
    secret=KEY.read_text().strip();need(HASH.fullmatch(secret),'Private phone key differs')
    digest=hmac.new(secret.encode(),phone.encode(),hashlib.sha256).hexdigest()
    need(not hmac.compare_digest(digest,old['phoneHash']),'Choose a different test owner')
    # This check is private to the authorised VPS administrator. Public clients
    # still only discover collisions after the real OTP is accepted.
    match=query("""SELECT (EXISTS(SELECT FROM teyza_agent_assist.owner_bindings WHERE phone_hash='%s')
    OR EXISTS(SELECT FROM teyza_agent_assist.agent_profiles WHERE phone_hash='%s')
    OR EXISTS(SELECT FROM teyza_registration.pilot_phone_challenges WHERE phone='%s' AND (state='verified' OR (state IN ('reserved','confirming') AND expires_at>clock_timestamp())))
    OR EXISTS(SELECT FROM teyza_agent_assist.cases WHERE phone_hash='%s'))::text;"""%(digest,digest,phone,digest))
    need(match=='false','This number already has a known Teyza match or invitation. Choose a different consenting number.')
    phone='';secret=''
    need(binding()==old,'Pilot binding changed while awaiting input')
    new={'agentUid':old['agentUid'],'phoneHash':digest,'expiresAt':int(time.time()*1000)+7200000}
    before=CFG.read_bytes();backup=Path(tempfile.mkdtemp(prefix='teyza-launch-pilot-rotation-',dir='/root'))
    (backup/'owner-pilot.json').write_bytes(before);print('Private rollback backup:',backup,flush=True)
    stopped=False
    try:
        run(['systemctl','stop',SERVICE]);stopped=True
        need(query("SELECT count(*) FROM teyza_agent_assist.owner_bindings WHERE phone_hash='%s';"%old['phoneHash'])=='0','An owner binding was created while waiting')
        swap(old,new)
        atom(json.dumps(new).encode()+b'\n')
        run(['systemctl','start',SERVICE]);stopped=False
        for _ in range(20):
            try:
                f=flags()
                if f=={'native':True,'agentLoginEnabled':True,'pilotEnabled':True,'enabled':False,'ownerLoginEnabled':False} and denied() and binding()==new:break
            except Exception:pass
            time.sleep(1)
        else:raise RuntimeError('New restricted pilot readiness not confirmed')
        print('ONE_NEW_OWNER_TEST_READY; FULL_REGISTRATION_DISABLED; NO_SMS_EMAIL_PAYMENT_OR_ACCOUNT_CREATED',flush=True)
    except Exception:
        try:
            if not stopped:run(['systemctl','stop',SERVICE])
            current=db_binding()
            if current==new:swap(new,old)
            else:need(current==old,'Unexpected concurrent database binding; manual review required')
            atom(before);need(binding()==old,'Previous binding did not match');run(['systemctl','start',SERVICE])
            print('PREVIOUS_PILOT_BINDING_RESTORED',flush=True)
        except Exception:print('ROLLBACK_REVIEW_REQUIRED',file=sys.stderr)
        raise
def main():
    os.umask(0o077);p=argparse.ArgumentParser();p.add_argument('mode',choices=('audit','rotate-test-owner'));a=p.parse_args()
    need(os.geteuid()==0,'Root required')
    if a.mode=='audit':audit()
    else:rotate()
if __name__=='__main__':
    try:main()
    except Exception as e:print('STOPPED: '+(str(e) if isinstance(e,RuntimeError) else type(e).__name__),file=sys.stderr);sys.exit(1)
