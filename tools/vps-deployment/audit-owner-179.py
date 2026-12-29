"""Read-only Teyza evidence locator. Never print raw logs, credentials, identifiers or test references."""
import datetime as dt, json, re, subprocess, collections, os
from pathlib import Path
zone=dt.timezone(dt.timedelta(hours=2))
def day(t):return dt.datetime.fromtimestamp(t,zone).strftime('%Y-%m-%d')
def db(q):
    p=subprocess.run(['runuser','-u','postgres','--','psql','-X','-qAtw','-v','ON_ERROR_STOP=1','-d','teyza_staff'],
        cwd='/',input="""BEGIN READ ONLY; SET LOCAL statement_timeout='12s'; SET LOCAL lock_timeout='2s';
        SET LOCAL TIME ZONE 'Africa/Johannesburg'; SET LOCAL search_path=pg_catalog;
        SELECT coalesce(json_agg(t),'[]'::json) FROM ("""+q+") t; ROLLBACK;\n",capture_output=True,text=True,timeout=18)
    if p.returncode:raise RuntimeError('Unavailable query')
    return json.loads(p.stdout)
def report(label,q):
    try:
        rows=db(q)
        print(label, json.dumps(rows, separators=(',',':')) if rows else 'no retained matches')
    except Exception:print(label,'unavailable or timed out')
def database():
    schema='teyza_agent_assist'
    report('Current controls',"""SELECT enabled,owner_flow_verified,whatsapp_fallback_verified,shop_verified,
     to_jsonb(c)->'manual_sms_fallback_verified' AS manual_sms,teyza_agent_assist.native_public_release_ready() AS ready
     FROM teyza_agent_assist.native_release_control c WHERE singleton""")
    report('Configured pilot only - historical association, not proof of completed testing',"""
      SELECT s.created_at::date AS session_day, count(*) AS credential_sessions,
      count(*) FILTER(WHERE a.status='approved') AS currently_approved
      FROM teyza_agent_assist.native_sessions s
      JOIN teyza_agent_assist.owner_bindings b ON b.uid=s.owner_uid
      JOIN teyza_agent_assist.native_pilot_evidence_config cfg ON cfg.phone_hash=b.phone_hash AND cfg.singleton
      LEFT JOIN teyza_registration.public_final_submissions f ON f.intake_id=b.intake_id
      LEFT JOIN teyza_registration.applications a ON a.registration_id=f.registration_id
      WHERE s.credential_version IS NOT NULL AND s.proof_id IS NULL
      GROUP BY 1 ORDER BY 1 DESC LIMIT 15""")
    report('Pilot submission records',"""SELECT f.submitted_at::date AS submitted,
      count(*) AS submissions,count(*) FILTER(WHERE f.state='approved') AS now_approved
      FROM teyza_agent_assist.owner_bindings b JOIN teyza_agent_assist.native_pilot_evidence_config cfg
      ON cfg.phone_hash=b.phone_hash AND cfg.singleton JOIN teyza_registration.public_final_submissions f
      ON f.intake_id=b.intake_id GROUP BY 1 ORDER BY 1 DESC LIMIT 15""")
    report('Pilot owner OTP proofs consumed (no delivery channel inferred)',"""
      SELECT p.consumed_at::date AS day,count(*) FILTER(WHERE p.purpose='login') AS login_proofs,
      count(*) FILTER(WHERE p.purpose='initial_password') AS setup_proofs
      FROM teyza_agent_assist.owner_otp_proofs p JOIN teyza_agent_assist.owner_bindings b USING(uid)
      JOIN teyza_agent_assist.native_pilot_evidence_config cfg ON cfg.phone_hash=b.phone_hash AND cfg.singleton
      WHERE p.consumed_at IS NOT NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 15""")
    report('All credentialed native owner sessions (context only)',"""SELECT created_at::date AS day,count(*) AS sessions
      FROM teyza_agent_assist.native_sessions WHERE owner_uid IS NOT NULL AND credential_version IS NOT NULL
      AND proof_id IS NULL GROUP BY 1 ORDER BY 1 DESC LIMIT 12""")
    try:
        cols=db("""SELECT n.nspname AS ns,c.relname AS tbl,a.attname AS col FROM pg_namespace n
          JOIN pg_class c ON c.relnamespace=n.oid JOIN pg_attribute a ON a.attrelid=c.oid
          WHERE n.nspname IN ('teyza_agent_assist','teyza_registration','teyza','teyza_commerce')
          AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped
          AND a.atttypid IN ('timestamptz'::regtype,'timestamp'::regtype,'date'::regtype)
          AND (a.attname ~ '(fallback|sms|whatsapp|login|approved|verified|delivery|shop_access|merchant_access)'
          OR (c.relname ~ '(otp|owner|pilot|native_case|fallback|sms|whatsapp|merchant_access|shop_access)' AND a.attname ~ '(sent|consumed|used|approved|completed|delivered|verified|claimed)_at'))
          ORDER BY (a.attname ~ '(fallback|sms|whatsapp|shop_access|merchant_access)') DESC,1,2,3 LIMIT 32""")
        for x in cols:
            ns,t,k=x['ns'],x['tbl'],x['col']
            if not all(re.fullmatch('[a-z_][a-z_0-9]*',s) for s in (ns,t,k)):continue
            report(ns+'.'+t+'.'+k,f'SELECT "{k}"::date AS day,count(*) AS n FROM "{ns}"."{t}" WHERE "{k}" IS NOT NULL AND "{k}" >= current_date-90 GROUP BY 1 ORDER BY 1 DESC LIMIT 8')
    except Exception:print('Additional timeline unavailable')
def records():
    n=0
    for f in sorted(Path('/root').glob('teyza-owner179-*/record.json'))[-10:]:
        try:
            if f.is_symlink() or f.parent.is_symlink() or f.stat().st_size>32768:continue
            data=json.loads(f.read_text())['operator_evidence']
            for k in ('owner','whatsapp','shop'):
                match=re.fullmatch(r'PASS ([0-9]{4}-[0-9]{2}-[0-9]{2}) [a-zA-Z0-9_-]{3,60}',data.get(k,''))
                if match:
                    print('Operator attestation only:',k,dt.date.fromisoformat(match[1]),'recorded',day(f.stat().st_mtime));n+=1
        except Exception:print('Unreadable attestation')
    if not n:print('No saved operator attestations found')
def journal():
    tags={'owner':r'owner_password_login|owner_login_otp_confirm|owner_free_final_submit|owner_review_submit',
          'fallback':r'sms_requested|sms_fallback|whatsapp_fallback|fallback (?:to )?sms|native_case_sms_finish|sms delivery could not be confirmed',
          'shop':r'merchant_products|native_business_status|shop_access'}
    for unit in ['teyza-agent-native-125','teyza-commerce','teyza-public-review','teyza-staff']:
        counts=collections.Counter();first=last=None
        try:
            with subprocess.Popen(['journalctl','--no-pager','-u',unit+'.service','--since','90 days ago','-o','json','--output-fields=MESSAGE'],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL) as p:
                for line in p.stdout:
                    try:
                        obj=json.loads(line);date=day(int(obj['__REALTIME_TIMESTAMP'])/1e6);s=obj.get('MESSAGE','')
                        if not isinstance(s,str):continue
                        first=first or date;last=date
                        for name,pattern in tags.items():
                            if hit:=re.search(pattern,s,re.I):
                                status=re.search(r'\b(?:http_status|statusCode|status|result|outcome)["\x27 :=]+(\d{3}|success|failed|denied|error|approved|rejected|delivered|pending)\b',s,re.I)
                                counts[(date,name+' '+hit[0].lower(),status[1].lower() if status else 'unspecified')]+=1
                    except (ValueError,KeyError,TypeError,OverflowError):continue
                rc=p.wait()
            print(unit,'retained range',first,last,'journal exit',rc)
            for (d,k,s),n in sorted(counts.items(),reverse=True)[:35]:print(' ',d,k,'logged status',s,'count',n)
            if not counts:print('  No action-specific matches')
        except OSError:print(unit,'journal unavailable')
if __name__=='__main__':
    if os.geteuid()!=0:raise SystemExit('Run via sudo')
    print('Teyza 179 evidence, SAST. No automatic certification.')
    records();database();journal()
    print('A session, SMS request, HTTP 200 or current approval alone cannot establish a pilot pass.')
