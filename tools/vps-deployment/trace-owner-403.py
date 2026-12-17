#!/usr/bin/env python3
"""One-minute, fail-closed installation of match-only telemetry for one approved intake.
Authorization decisions, API results, approvals and grants are never changed.
Run locally as the operator, with sudo. No web requests or authentication tokens.
"""
import hashlib
import json
import os
import re
import secrets
import signal
import subprocess
import sys
import time

PSQL=['/usr/bin/psql','-X','-w','-A','-t','-v','ON_ERROR_STOP=1','-P','pager=off',
      '-h','/var/run/postgresql','-d','teyza_staff']
DB=['/usr/bin/sudo','-n','-u','postgres','--']+PSQL
FUNC='teyza_registration.public_final_status(text,text,text,text)'
REF='b7eb6928'
ROLE='teyza_public_evidence'
EXPECTED="""
DECLARE who uuid;
BEGIN
 SELECT o.intake_id INTO who FROM teyza_registration.owner_intake o JOIN teyza_registration.public_contact_admissions a USING(intake_id)
 WHERE o.auth_project='business-lift-3c19c' AND o.auth_uid=p_uid AND o.provider_id=p_provider AND o.provider_subject=p_subject
 AND lower(btrim(o.verified_email))=lower(btrim(p_email));
 IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;
 RETURN jsonb_build_object('status',200,'result',teyza_registration.final_owner_projection(who));
END """
ANCHOR=" IF who IS NULL THEN RETURN jsonb_build_object('status',403); END IF;"
INTRO="SET search_path=pg_catalog; SET lock_timeout='1500ms'; SET statement_timeout='6s';\n"
META=f"""
SELECT json_build_object('oid',p.oid::bigint,'body',p.prosrc,'def',pg_get_functiondef(p.oid),
  'owner',p.proowner::bigint,'acl',p.proacl::text,'db',current_database())
FROM pg_proc p WHERE p.oid='{FUNC}'::regprocedure AND p.prosecdef AND p.prokind='f'
 AND p.prorettype='jsonb'::regtype AND p.provolatile='v'
 AND p.proargnames=ARRAY['p_uid','p_provider','p_subject','p_email']::text[]
 AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
 AND p.proconfig=ARRAY['search_path=pg_catalog, teyza_registration, teyza, pg_temp'];
"""

def require(ok,why):
    if not ok: raise RuntimeError(why)

def sql(stmt,timeout=12):
    p=subprocess.run(DB+['-q'],input=INTRO+stmt,text=True,capture_output=True,timeout=timeout)
    if p.returncode:
        raise RuntimeError('PostgreSQL check failed. No database error text disclosed.')
    return p.stdout.strip()

def state():
    s=sql(META)
    require(s.startswith('{'),'Unexpected routine, attributes or search path. Stopped.')
    return json.loads(s)

def verified():
    old=state()
    require(old['db']=='teyza_staff','Unexpected database.')
    require(old['body'].replace('\r\n','\n').strip()==EXPECTED.strip() and
            old['def'].count(old['body'])==1,'Function has changed or another trace is active. Stopped.')
    # Only one unambiguous, approved Google owner, with active admission.
    ok=sql(f"""
    SELECT (count(*)=1 AND count(*) FILTER(WHERE
      o.provider_id='google.com' AND a.intake_id IS NOT NULL
      AND f.state='approved' AND b.status='approved' AND b.owner_id=o.canonical_owner_id)=1
      AND has_function_privilege('{ROLE}','{FUNC}','EXECUTE'))::int
    FROM teyza_registration.owner_intake o
    LEFT JOIN teyza_registration.public_contact_admissions a USING(intake_id)
    LEFT JOIN teyza_registration.public_final_submissions f USING(intake_id)
    LEFT JOIN teyza_registration.applications b ON b.registration_id=f.registration_id
    WHERE left(o.intake_id::text,8)='{REF}';""")
    require(ok=='1','Approved intake could not be uniquely verified. Stopped.')
    return old

def instrument(old,channel,until):
    require(re.fullmatch('tz403_[0-9a-f]{24}',channel) and isinstance(until,int),'Invalid trace parameters.')
    # The original SELECT and both RETURNs remain byte-for-byte intact.
    # Notifications are delivered only on successful transaction commit.
    hook=f""" -- TZ403 time-limited observation
 IF session_user='{ROLE}' AND clock_timestamp()<to_timestamp({until}/1000.0)
    AND current_setting('transaction_read_only')='off' THEN
  DECLARE flags text;
  BEGIN
   SELECT CASE WHEN (o.auth_uid=p_uid OR
     (o.provider_id=p_provider AND o.provider_subject=p_subject) OR
     lower(btrim(o.verified_email))=lower(btrim(p_email))) THEN
      'M'||(o.auth_uid IS NOT DISTINCT FROM p_uid)::int::text
         ||(o.provider_id IS NOT DISTINCT FROM p_provider)::int::text
         ||(o.provider_subject IS NOT DISTINCT FROM p_subject)::int::text
         ||(lower(btrim(o.verified_email)) IS NOT DISTINCT FROM lower(btrim(p_email)))::int::text
         ||CASE WHEN who IS NULL THEN 'D' WHEN who=o.intake_id THEN 'A' ELSE 'X' END
     ELSE 'OTHER' END INTO STRICT flags
   FROM teyza_registration.owner_intake o WHERE left(o.intake_id::text,8)='{REF}';
   IF pg_notification_queue_usage()<0.5 THEN
    PERFORM pg_catalog.pg_notify('{channel}',flags);
   END IF;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
 END IF;
"""
    body=old['body'].replace(ANCHOR,hook+ANCHOR)
    require(body!=old['body'],'Insertion point missing. Stopped.')
    return dict(old,body=body,**{'def':old['def'].replace(old['body'],body)})

def digest(s):
    return hashlib.sha256(s.encode()).hexdigest()

def swap(before,after):
    # Only touch the exact routine read at preflight. A different change must
    # never be overwritten. Revalidate OID, definition, ACL and owner before commit.
    def sig(m): return digest(m['def'])
    current="encode(sha256(convert_to(pg_get_functiondef(target),'UTF8')),'hex')"
    acl=digest(before['acl'] or '')
    same=f"""EXISTS(SELECT 1 FROM pg_proc WHERE oid=target AND proowner={before['owner']}
        AND encode(sha256(convert_to(coalesce(proacl::text,''),'UTF8')),'hex')='{acl}')"""
    code=f"""
DECLARE target oid:='{FUNC}'::regprocedure;
BEGIN
 IF NOT pg_try_advisory_xact_lock(723141,119403) THEN RAISE EXCEPTION 'Other trace busy'; END IF;
 IF target<>{before['oid']} OR NOT {same} THEN RAISE EXCEPTION 'Routine metadata changed'; END IF;
 IF {current}='{sig(after)}' THEN RETURN; END IF;
 IF {current}<>'{sig(before)}' THEN RAISE EXCEPTION 'Routine changed'; END IF;
 EXECUTE convert_from(decode('{after['def'].encode().hex()}','hex'),'UTF8');
 IF {current}<>'{sig(after)}' OR NOT {same} THEN RAISE EXCEPTION 'Verification failed'; END IF;
END"""
    return "DO '"+code.replace("'","''")+"';"

def arm(restore,tag):
    # Independent of the terminal. Idempotent compare-and-restore, no secrets.
    stmt=(INTRO+restore).replace('\n',' ')
    require('$' not in stmt and '%' not in stmt,'Unsafe timer argument.')
    subprocess.run(['/usr/bin/sudo','-n','--','/usr/bin/systemd-run','--quiet',
      '--unit=teyza-403-'+tag,'--on-active=80s','--timer-property=AccuracySec=1s',
      '--property=User=postgres','--property=Group=postgres','--collect',
      *PSQL,'-c',stmt],check=True,capture_output=True,timeout=10)

def listen(channel,secs):
    # Keep the raw psql output private. Only decode strictly validated flags.
    cmds=f"LISTEN {channel};\nNOTIFY {channel}, 'BEGIN';\n" + "SELECT pg_sleep(1);\n"*secs
    cmds+=f"NOTIFY {channel}, 'END';\n"
    p=subprocess.run(DB,input=INTRO+cmds,capture_output=True,text=True,timeout=secs+12)
    require(p.returncode==0,'Listener failed.')
    flags=re.findall(r'"'+channel+r'"[^"\n]*"(BEGIN|END|OTHER|M[01]{4}[ADX])"',p.stdout+'\n'+p.stderr)
    require('BEGIN' in flags and 'END' in flags,'Notification channel not verified.')
    return [v for v in flags if v not in ('BEGIN','END')]

def report(flags):
    rows=sorted(set(flags)-{'OTHER'})
    print('=== OWNER TRACE ===')
    if not rows: print('NO TARGET MATCH')
    for v in rows:
        print(' '.join(k+'='+('MATCH' if x=='1' else 'DIFFERENT')
            for k,x in zip(['UID','PROVIDER','SUBJECT','EMAIL'],v[1:5])),
            'LOOKUP='+{'D':'DENIED','A':'TARGET_ALLOWED','X':'OTHER_RECORD'}[v[-1]])
    print('Unmatched traffic:', 'YES' if 'OTHER' in flags else 'NO')

def main():
    require(os.geteuid()!=0,'Run as your SSH user, not root.')
    subprocess.run(['/usr/bin/sudo','-v'],check=True)
    original=verified()
    tag=secrets.token_hex(12)
    channel='tz403_'+tag
    listen(channel,0)
    print('Preflight passed. The original access decision stays in force.',flush=True)
    input('Open the affected account in Teyza. Press Enter when ready, or Ctrl+C to cancel. ')
    subprocess.run(['/usr/bin/sudo','-v'],check=True)
    live=instrument(original,channel,int(time.time()*1000)+60000)
    undo=swap(live,original)
    arm(undo,tag)
    flags=[]
    try:
        sql(swap(original,live))
        require(state()==live,'Trace installation not verified.')
        print('60-second window: tap Refresh status in 5 seconds, then once more in 15 seconds.',flush=True)
        flags=listen(channel,60)
    finally:
        for sig in [signal.SIGINT,signal.SIGHUP,signal.SIGTERM]:
            signal.signal(sig,signal.SIG_IGN)
        restored=False
        for _ in range(3):
            try:
                sql(undo)
                if state()==original:
                    restored=True
                    break
            except (RuntimeError,subprocess.SubprocessError,OSError): pass
            time.sleep(1)
        if not restored:
            print('RESTORE NOT CONFIRMED. Independent rollback scheduled for 80 seconds from start.')
            print('Check: sudo systemctl status teyza-403-'+tag+'.service --no-pager')
            sys.exit(2)
        print('RESTORED: original function, owner and privileges verified.',flush=True)
    report(flags)

if __name__=='__main__':
    try: main()
    except RuntimeError as e: sys.exit(str(e))
    except (EOFError,KeyboardInterrupt): sys.exit('Stopped.')
    except (OSError,subprocess.SubprocessError,ValueError): sys.exit('Stopped. Check sudo, systemd and PostgreSQL availability.')
