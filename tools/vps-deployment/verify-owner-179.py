"""VPS checks and operator-attested launch. No account, order, OTP or payment creation."""
import datetime as dt, fcntl, json, os, re, subprocess, sys, time, urllib.request, urllib.error
from pathlib import Path

table='teyza_agent_assist.native_release_control'
ready='teyza_agent_assist.native_public_release_ready()'
base='https://teyza.co.za/api/'
agent=base+'registration/v1/agent-native/readiness'
def require(ok,msg):
    if not ok: raise RuntimeError(msg)
def sql(statement):
    p=subprocess.run(['runuser','-u','postgres','--','psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-d','teyza_staff'],
        input="SET statement_timeout='8s'; SET lock_timeout='3s'; "+statement+'\n',text=True,check=True,stdout=subprocess.PIPE,timeout=18,cwd='/')
    return p.stdout.strip()
def flags():
    return json.loads(sql(f"""BEGIN READ ONLY;
    SELECT json_build_object('enabled',enabled,'owner',owner_flow_verified,
      'whatsapp',whatsapp_fallback_verified,'shop',shop_verified,
      'manual',to_jsonb(c)->'manual_sms_fallback_verified','ready',{ready},
      'enrollment',teyza_agent_assist.native_agent_enrollment_ready(),
      'revision',xmin::text) FROM {table} c WHERE singleton; COMMIT;"""))
class Direct(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):return None
web=urllib.request.build_opener(urllib.request.ProxyHandler({}),Direct())
def get(url):
    with web.open(url,timeout=12) as r:
        require(r.status==200 and r.url==url,'Unexpected response '+url)
        return json.loads(r.read(65536))
def probe():
    for unit in ['teyza-commerce','teyza-staff','teyza-public-review','teyza-markets178']:
        subprocess.run(['systemctl','is-active','--quiet',unit+'.service'],check=True,timeout=10)
    a=get(agent)
    require(all(a.get(k) is True for k in ('enabled','native','agentLoginEnabled','ownerLoginEnabled','approvalEnabled')) and
        a.get('pilotEnabled') is False and a.get('paymentMode')=='agent_free_listing_optional_selling','Agent enrolment mismatch')
    print('Public ownerCommerceEnabled:',a.get('ownerCommerceEnabled'))
    for root in [base+'commerce/v1/','http://127.0.0.1:18792/api/commerce/v1/']:
        p=get(root+'payment/health')
        require(p['ok'] is True and p['nativeCommerceReady'] is True and p['provider']=='paystack' and p['sellingMonthlyCents']==9900,'Native payment readiness failed')
        if root.startswith('https'):
            require(p['checkoutReady'] is True and p['testReady'] is False and p['customerCardPaymentsReady'] is True,'Payment readiness failed')
    h=get(base+'commerce/v1/health')
    require(h['merchantEnabled'] is True and h['customerCardPaymentsEnabled'] is True,'Merchant service unavailable')
    m=get(base+'markets178/health')
    require(m['products']>0 and m['checkoutCountries']==['ZA'],'Check market policy')
    s=get(base+'commerce/v1/supplier-checkout')
    require(s['checkoutEnabled'] is True and s['quoteEnabled'] is True and s['fulfilmentMode']=='manual' and s['automaticSupplierDebits'] is False,'Supplier policy mismatch')
    v=get(base+'commerce/v1/services')
    require(v['serviceRequestsEnabled'] is True and v['checkoutEnabled'] is False,'Service booking policy mismatch')
    # Mirror the installed readiness contract with its fixed invalid test token.
    req=urllib.request.Request('http://127.0.0.1:18791/api/commerce/v1',data=b'{"action":"merchant_products","data":{}}',
        headers={'Content-Type':'application/json','Authorization':'Bearer vps1.'+'0'*43})
    try:
        with web.open(req,timeout=5): raise RuntimeError('Invalid merchant session accepted')
    except urllib.error.HTTPError as e:
        require(e.code==401,'Expected merchant HTTP 401')
        j=json.loads(e.read(4096))
        require(j.get('ok') is False and j.get('schema')==1 and j.get('error')=='Shop request unavailable.','Merchant denial contract mismatch')
    print('PASS: VPS technical checks. These do not prove owner, fallback or shop pilot results.')
    return a
def confirm(tty,label,answer):
    print(label,flush=True)
    require(tty.readline().strip()==answer,'Stopped without changing access')
def main():
    require(os.geteuid()==0 and sys.argv[1:] in [['check'],['activate']],'Use sudo with check or activate')
    os.umask(0o077)
    lock=open('/root/.teyza-owner179.lock','a')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    f=flags()
    print('Release controls:',f,flush=True)
    a=probe()
    if sys.argv[1]=='check' or f['enabled']:
        print('READY' if f['ready'] and a.get('ownerCommerceEnabled') is True else 'HOLD: owner commerce is not ready')
        return
    require(f['enrollment'] and not f['ready'] and a.get('ownerCommerceEnabled') is False,'Unexpected initial release state')
    rev=f['revision']
    require(re.fullmatch('[0-9]+',rev),'Revision unavailable')
    evidence={}
    with open('/dev/tty','r') as tty:
        for name,test in [('owner','Owner registration, approval and sign-in'),('whatsapp','WhatsApp fallback succeeded when the primary route failed'),('shop','Approved owner accessed the correct shop and its products')]:
            print(test+' — enter PASS YYYY-MM-DD evidence-reference, or STOP. Use a non-personal reference only.',flush=True)
            line=tty.readline().strip()
            require(re.fullmatch(r'PASS [0-9]{4}-[0-9]{2}-[0-9]{2} [a-zA-Z0-9_-]{3,60}',line),'No verified result. Access unchanged.')
            require(dt.date.fromisoformat(line.split()[1])<=dt.datetime.now(dt.timezone(dt.timedelta(hours=2))).date(),'Future result')
            evidence[name]=line
        confirm(tty,'To record all three verified tests and ENABLE LIVE agent-assisted owner commerce, type ENABLE OWNER COMMERCE. Anything else stops.','ENABLE OWNER COMMERCE')
    require(flags()==f,'Database state changed. Check again.')
    probe()
    folder=Path('/root/teyza-owner179-'+str(time.time_ns()))
    folder.mkdir(mode=0o700)
    (folder/'record.json').write_text(json.dumps(dict(before=f,operator_evidence=evidence),indent=2))
    print('Audit folder:',folder,flush=True)
    restore=','.join(k+'='+('TRUE' if f[n] else 'FALSE') for k,n in [('enabled','enabled'),('owner_flow_verified','owner'),('whatsapp_fallback_verified','whatsapp'),('shop_verified','shop')])
    rollback=f"""DO $$ BEGIN UPDATE {table} SET {restore} WHERE singleton AND enabled AND xmin::text='REV';
    IF NOT FOUND THEN RAISE EXCEPTION 'Changed state; inspect manually'; END IF; END $$;"""
    # Store prior values before committing and use the returned revision for conditional rollback.
    change=f"""BEGIN;
    UPDATE {table} SET enabled=true,owner_flow_verified=true,whatsapp_fallback_verified=true,shop_verified=true
    WHERE singleton AND NOT enabled AND xmin::text='{rev}' RETURNING xmin::text;
    DO $$ BEGIN IF {ready} IS DISTINCT FROM true THEN RAISE EXCEPTION 'Release predicate failed'; END IF; END $$;
    COMMIT;"""
    (folder/'prior-values.txt').write_text(restore)
    new=sql(change)
    require(re.fullmatch('[0-9]+',new),'Update not confirmed. Recheck flags.')
    undo=rollback.replace('REV',new)
    try:
        (folder/'rollback.sql').write_text(undo+'\n')
        print('Rollback: sudo bash -c "runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d teyza_staff < '+str(folder)+'/rollback.sql"',flush=True)
        for _ in range(5):
            if get(agent).get('ownerCommerceEnabled') is True and flags()['ready']:
                print('PASS: public ownerCommerceEnabled=true. Store submission is a separate step.')
                return
            time.sleep(2)
        raise RuntimeError('Public readiness did not turn on')
    except BaseException:
        sql(undo)
        print('Prior flags restored:',flags())
        raise
if __name__=='__main__':main()
