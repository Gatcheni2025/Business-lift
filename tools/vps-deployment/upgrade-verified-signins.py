#!/usr/bin/env python3
"""Apply the validated referral-only update on Teyza's existing v3 installation."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

SOURCE = '5b1a8754cf150066646af0be43d58718970165af'
ROOT = 'https://raw.githubusercontent.com/Gatcheni2025/Business-lift/' + SOURCE + '/'
LEDGER = 'services/teyza-vps-registration/referrals/'
IOS_ID = 'AC775BUGG5.za.co.teyza.shopper'
PSQL = ['runuser','-u','postgres','--','psql','-X','-w','-Aqt','-v','ON_ERROR_STOP=1','-d','teyza_staff']

def need(ok, detail):
    if not ok:
        raise RuntimeError(detail)

def fetch(path, pin):
    data = subprocess.check_output(['curl','--disable','-fsS','--proto','=https','--max-time','45',
                                    '--max-filesize','1000000',ROOT+path],timeout=50)
    need(hashlib.sha1(b'blob '+str(len(data)).encode()+b'\x00'+data).hexdigest()==pin, 'Unexpected source for '+path)
    return data

def bodies(sql):
    pairs = re.findall(rb'CREATE (?:OR REPLACE )?FUNCTION teyza_referrals\.(\w+)\(.*? AS \$\$(.*?)\$\$;',sql,re.S)
    return {name.decode():hashlib.md5(body).hexdigest() for name,body in pairs}

def sql(command):
    return subprocess.check_output(PSQL,input=command,timeout=120).decode().strip()

def state():
    return json.loads(sql(b"""SELECT json_object_agg(proname,md5(prosrc)) FROM pg_proc
      WHERE pronamespace='teyza_referrals'::regnamespace;"""))

def run(operation):
    need(operation in ('preflight','install') and os.geteuid()==0,'Use sudo and preflight or install')
    os.umask(0o077)
    os.chdir('/')
    with tempfile.TemporaryDirectory(prefix='teyza-signins-',dir='/root') as temp:
        route=Path(temp)/'smart.py'
        raw=fetch('tools/vps-deployment/install-smart-referral-links.py','752d409a27ed12d2f49e5cbfdca0801cab84283e')
        # Allow workers using the old nginx configuration to finish.
        anchor=b'run(["systemctl","reload","nginx"])\n            verify_routes()'
        need(raw.count(anchor)==1,'Unexpected nginx installer')
        route.write_bytes(raw.replace(anchor,anchor.replace(b'\n            verify_routes()',b'\n                import time\n                time.sleep(2)\n            verify_routes()')))
        old=fetch(LEDGER+'003_continuing_rewards.sql','87312a862e461343a3a22467652c33895b40b1f2')
        new=fetch(LEDGER+'004_verified_signins.sql','d5890e4543c179f58857fbfced5f0b826697452e')
        previous, target = bodies(old), bodies(new)
        need(len(target)==6 and target.keys()<=previous.keys(),'Unexpected migration scope')
        def association(mode):
            subprocess.run([sys.executable,'-I',str(route),mode,'--apple-app-id',IOS_ID],check=True,timeout=240)
        association('preflight')
        live=state()
        current={key:live.get(key) for key in target}
        need(current==target or current=={key:previous[key] for key in target},'Existing referral definitions differ. No change applied.')
        need(new.strip().endswith(b'COMMIT;'),'Missing transaction end')
        transaction=new.strip()[:-7]
        sql(transaction+b'ROLLBACK;')
        print('Referral migration dry run passed. Existing links and payment history preserved.',flush=True)
        if operation=='preflight':
            return
        association('install')
        if current!=target:
            with open('/run/lock/teyza-referrals-install.lock','a') as lock:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
                backup=Path(tempfile.mkdtemp(prefix='teyza-referral-backup-',dir='/root'))/'referrals.dump'
                with backup.open('wb') as fp:
                    subprocess.run(['runuser','-u','postgres','--','pg_dump','-Fc','-n','teyza_referrals','-d','teyza_staff'],stdout=fp,check=True,timeout=300)
                need(backup.stat().st_size>0,'No rollback backup')
                print('Private database backup:',backup,flush=True)
                need(state()==live,'Concurrent database change. Migration stopped.')
                sql(new)
        after=state()
        need(all(after.get(k)==v for k,v in target.items()),'Post-install definition check failed')
        print('VERIFIED SIGN-INS ACTIVE. Sender confirmations disabled. Ten eligible sign-ins unlock R50. Apple association verified.')

if __name__=='__main__':
    try:
        run(sys.argv[1] if len(sys.argv)==2 else '')
    except Exception as exc:
        print('STOPPED:',str(exc))
        sys.exit(1)
