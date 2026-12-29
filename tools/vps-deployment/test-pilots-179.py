import contextlib,io,runpy,sys,subprocess,json
from unittest.mock import patch
m=runpy.run_path('check-pilots-179.py')
g=m['shop'].__globals__
uid='a'*8+'-aaaa-aaaa-aaaa-'+'a'*12
for mode in ['good','wrong','empty','malformed','unknown','logout']:
    calls=[]
    def fake(path,data,token=None):
        calls.append(path)
        if path.endswith('login'):return {'sessionToken':'vps1.'+'a'*43}
        if path.endswith('logout'):return {'state':'failed' if mode=='logout' else 'signed_out'}
        if path.endswith('status'):return dict(state='approved',businessApproved=True,schema=1,registrationId=uid)
        assert data==dict(action='merchant_products',data={})
        return dict(ok=True,registrationId='other' if mode=='wrong' else uid,sellingActive=True,products=[] if mode=='empty' else [
        dict(id=uid,name='item',category='test',priceCents=100,stock=-1 if mode=='malformed' else 0,revision=1,published=True)])
    g['api']=fake
    out=io.StringIO()
    with patch('getpass.getpass',side_effect=['0123456789','private_fixture','bogus' if mode=='unknown' else 'item']),contextlib.redirect_stdout(out):
        try:m['shop']()
        except RuntimeError:assert mode!='good'
    assert calls[-1].endswith('logout') and ('PASS shop' in out.getvalue())==(mode=='good') and 'private_fixture' not in out.getvalue()
    print('Shop test OK',mode)
for count,wa,setup,confirmed in [(1,1,True,True),(1,1,False,True),(2,2,True,True),(0,0,False,False),(1,0,True,True),(1,1,True,False)]:
    g['db']=lambda q: '1798500000.000000' if 'extract(epoch' in q else dict(requests=count,whatsapp=wa,completed=setup)
    passed=False
    with patch('subprocess.run'),patch('builtins.input',side_effect=['CHECK','SMS USED' if confirmed else 'STOP']),contextlib.redirect_stdout(io.StringIO()):
        try:m['sms']();passed=True
        except RuntimeError:pass
    assert passed==(count==1 and wa==1 and setup and confirmed)
print('SMS outcome tests OK')
if '--fixture' in sys.argv:
    def execute(sql):
        return subprocess.check_output(['psql','-X','-qAt','-v','ON_ERROR_STOP=1','-h','127.0.0.1','-U','postgres','-d','fixture179'],input=sql,text=True)
    execute("""CREATE SCHEMA teyza_agent_assist;
    SET search_path=teyza_agent_assist;
    CREATE TABLE cases(id uuid,phone_hash text,details jsonb,sms_fallback_requested_at timestamptz);
    CREATE TABLE owner_bindings(uid text,phone_hash text);
    CREATE TABLE owner_otp_proofs(uid text,purpose text,consumed_at timestamptz);
    INSERT INTO cases VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','fixture','{"whatsappConsent":true}',now()-interval '1 minute');
    INSERT INTO owner_bindings SELECT 'teyza-vps-phone-'||id,phone_hash FROM cases;
    INSERT INTO owner_otp_proofs SELECT uid,'initial_password',now() FROM owner_bindings;""")
    q=m['query']('1000000000.000000')
    assert json.loads(execute(q))['completed']
    execute("UPDATE teyza_agent_assist.owner_bindings SET uid='other'")
    assert not json.loads(execute(q))['completed']
    print('PostgreSQL matched and unrelated case checks passed')
