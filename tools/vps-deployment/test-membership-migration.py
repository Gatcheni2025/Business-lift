"""Run installer SQL against the disposable CI database, including a rollback rehearsal."""
import os,subprocess,runpy
from pathlib import Path
import json
from unittest.mock import patch
m=runpy.run_path(str(Path(__file__).with_name('install-membership-117.py')))
db=os.environ['TEST_DATABASE_URL']
assert db=='postgresql://postgres:synthetic-ci-only@127.0.0.1:5432/teyza_staff'
def sql(*args,data):
    return subprocess.run(['psql',db,'-X','-qAt','-v','ON_ERROR_STOP=1','-f','-'],input=data,stdout=subprocess.PIPE,check=True).stdout
with patch.dict(m['sql'].__globals__,run=sql):
    m['sql']()
    assert sql(data=b"select to_regclass('teyza_registration.memberships') is null;").strip()==b't'
    m['sql'](True)
    totals=json.loads(sql(data=m['READINESS_SQL'].encode()))
    assert len(totals)==10 and all(n==0 for n in totals.values())
    print('Installer rollback, clean database cutover and read-only counters passed.')
