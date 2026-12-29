"""Interactive owner QA. No credentials in arguments, files or output. No release changes."""
import datetime as dt, getpass, json, re, subprocess, sys, urllib.request, urllib.error, warnings
BASE='https://teyza.co.za/api/'
OWNER='registration/v1/agent-native/'
ZA=dt.timezone(dt.timedelta(hours=2))
def stamp():
    return dt.datetime.now(ZA).isoformat(timespec='seconds')
def need(ok,msg):
    if not ok: raise RuntimeError(msg)
class Direct(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):return None
web=urllib.request.build_opener(urllib.request.ProxyHandler({}),Direct())
def api(path,data,token=None):
    headers={'Accept':'application/json','Content-Type':'application/json'}
    if token:headers['Authorization']='Bearer '+token
    req=urllib.request.Request(BASE+path,data=json.dumps(data).encode(),headers=headers)
    try:
        with web.open(req,timeout=30) as r:
            need(r.status==200 and r.url==BASE+path and r.headers.get_content_type()=='application/json',path+' unexpected response')
            raw=r.read(2097153)
            need(len(raw)<=2097152,'Response too large')
            result=json.loads(raw)
            need(isinstance(result,dict),'Malformed response')
            return result
    except urllib.error.HTTPError as e:
        raise RuntimeError(path+' HTTP '+str(e.code)) from None
def uuid(v):
    return isinstance(v,str) and re.fullmatch('[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}',v)
def valid(p):
    return (isinstance(p,dict) and uuid(p.get('id')) and type(p.get('published')) is bool
        and all(isinstance(p.get(k),str) and 0<len(p[k].encode('utf-16-le'))<=2*n for k,n in [('name',120),('category',80)])
        and all(type(p.get(k)) is int and a<=p[k]<=b for k,a,b in [('priceCents',1,5000000),('stock',0,1000000),('revision',1,999999999)]))
def shop():
    warnings.simplefilter('error',getpass.GetPassWarning)
    mobile=re.sub(r'[ ()-]','',getpass.getpass('Approved pilot mobile (hidden): ').strip())
    if mobile.startswith('0'):mobile='+27'+mobile[1:]
    need(re.fullmatch(r'\+27[1-9][0-9]{8}',mobile),'Invalid SA number')
    password=getpass.getpass('Teyza pilot password (hidden, one login attempt): ')
    need(0<len(password.encode())<=512,'Invalid password length')
    login=api(OWNER+'owner_password_login',dict(mobile=mobile,password=password))
    del mobile,password
    token=login.get('sessionToken')
    need(isinstance(token,str) and re.fullmatch(r'vps1\.[a-zA-Z0-9_-]{43}',token),'Invalid login result')
    try:
        need('customToken' not in login,'Unexpected authentication path')
        o=api(OWNER+'owner_status',{},token)
        need(o.get('schema')==1 and o.get('state')=='approved' and o.get('businessApproved') is True and uuid(o.get('registrationId')),'Approved owner not confirmed')
        c=api('commerce/v1',{'action':'merchant_products','data':{}},token)
        need(c.get('ok') is True and c.get('registrationId')==o['registrationId'],'Different or missing shop registration')
        rows=c.get('products')
        need(type(c.get('sellingActive')) is bool and isinstance(rows,list) and len(rows)<=500 and all(valid(p) for p in rows),'Catalogue incompatible with Build 179')
        print(stamp(),'Owner approved. Shop ID matches. Products:',len(rows),'Selling active:',c['sellingActive'])
        need(rows,'Access works but no product is available to verify')
        name=getpass.getpass('Enter one known product name from this shop (hidden): ').strip().casefold()
        need(name and any(p['name'].strip().casefold()==name for p in rows),'Expected product not matched')
    finally:
        try:
            need(api(OWNER+'owner_logout',{},token).get('state')=='signed_out','Logout unconfirmed')
        except Exception:raise RuntimeError('Pilot session logout not confirmed. Check the session before retrying.') from None
    print(stamp(),'PASS shop API and known product. Session closed. Device display is separate.')
def db(q):
    p=subprocess.run(['sudo','-n','-u','postgres','--','psql','-X','-qAtw','-d','teyza_staff','-v','ON_ERROR_STOP=1'],
       input="BEGIN READ ONLY; SET LOCAL statement_timeout='10s'; SET LOCAL lock_timeout='2s'; SET LOCAL TIME ZONE 'Africa/Johannesburg'; SET LOCAL search_path=pg_catalog; "+q+"; ROLLBACK;\n",
       cwd='/',capture_output=True,text=True,timeout=18)
    need(p.returncode==0,'Database read unavailable. Check sudo access and installed schema.')
    return json.loads(p.stdout)
def query(start):
    need(re.fullmatch('[0-9]{9,12}([.][0-9]{1,6})?',start),'Unexpected database time')
    return """WITH recent AS (
    SELECT c.sms_fallback_requested_at AS requested,coalesce(to_jsonb(c)->>'id',to_jsonb(c)->>'case_id') AS cid,
      c.details->>'whatsappConsent' AS opted,c.phone_hash
    FROM teyza_agent_assist.cases c
    WHERE c.sms_fallback_requested_at >= to_timestamp("""+start+""") AND c.sms_fallback_requested_at<=clock_timestamp()
    ), matched AS (
    SELECT r.requested,r.opted,(SELECT min(p.consumed_at)
        FROM teyza_agent_assist.owner_bindings b JOIN teyza_agent_assist.owner_otp_proofs p ON p.uid=b.uid
        WHERE b.phone_hash=r.phone_hash AND b.uid::text='teyza-vps-phone-'||r.cid
        AND p.purpose='initial_password' AND p.consumed_at>=r.requested AND p.consumed_at<=clock_timestamp()) AS setup
    FROM recent r)
    SELECT json_build_object('requests',count(*),'whatsapp',count(*) FILTER(WHERE opted='true'),
      'requested',min(requested),'completed',min(setup)) FROM matched"""
def sms():
    subprocess.run(['sudo','-v'],check=True)
    start=db('SELECT to_json(extract(epoch from clock_timestamp())::text)')
    db(query(start))
    print(stamp(),'Observer started. No SMS is sent by this script.')
    print('Use ONE new consenting pilot invitation with WhatsApp selected. Request SMS fallback in the invitation, use the received SMS code on the phone and finish password setup.')
    need(input('After completing setup, enter CHECK, or STOP: ').strip()=='CHECK','Stopped by operator')
    subprocess.run(['sudo','-v'],check=True)
    r=db(query(start))
    print('SAST evidence:',r)
    need(r.get('requests')==1,'Need exactly one new fallback request in this window')
    need(r.get('whatsapp')==1 and r.get('completed'),'WhatsApp invitation and same-case password setup not both confirmed')
    need(input('Only if the displayed time matches your pilot and the SMS code was received and used, enter SMS USED: ').strip()=='SMS USED','SMS delivery unconfirmed')
    print(stamp(),'Manual SMS fallback supported by same-case setup and operator confirmation. Automatic fallback NOT verified.')
if __name__=='__main__':
    try:
        need(sys.stdin.isatty() and len(sys.argv)==2 and sys.argv[1] in ('shop','sms'),'Run interactively: shop or sms')
        {'sms':sms,'shop':shop}[sys.argv[1]]()
    except RuntimeError as e:sys.exit('HOLD: '+str(e))
    except (KeyboardInterrupt,Exception) as e:sys.exit('HOLD: '+type(e).__name__)
