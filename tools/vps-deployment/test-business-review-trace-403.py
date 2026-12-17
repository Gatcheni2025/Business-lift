"""Disposable CI-only PostgreSQL test. No connection to live accounts."""
import importlib.util
import os
import pathlib
import secrets
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

assert os.environ.get('GITHUB_ACTIONS')=='true' and os.environ.get('PGPASSWORD')=='ephemeral-test-only'
path=pathlib.Path(__file__).with_name('trace-owner-403.py')
spec=importlib.util.spec_from_file_location('trace',path)
trace=importlib.util.module_from_spec(spec)
spec.loader.exec_module(trace)
conn=['psql','-X','-w','-A','-t','-v','ON_ERROR_STOP=1','-P','pager=off','-h','localhost','-U','postgres']
subprocess.run(conn+['-d','postgres','-c','CREATE DATABASE teyza_staff'],check=True)
trace.DB=conn+['-d','teyza_staff']
trace.PSQL=trace.DB
def run(stmt):
    p=subprocess.run(trace.DB+["-q"],input=trace.INTRO+stmt,text=True,capture_output=True,timeout=12)
    assert p.returncode==0,p.stderr
    return p.stdout.strip()

schema="""
CREATE SCHEMA teyza_registration;
CREATE ROLE teyza_public_evidence;
GRANT USAGE ON SCHEMA teyza_registration TO teyza_public_evidence;
CREATE TABLE teyza_registration.owner_intake(intake_id uuid,auth_project text,auth_uid text,provider_id text,provider_subject text,verified_email text,canonical_owner_id text);
CREATE TABLE teyza_registration.public_contact_admissions(intake_id uuid);
CREATE TABLE teyza_registration.public_final_submissions(intake_id uuid,registration_id text,state text);
CREATE TABLE teyza_registration.applications(registration_id text,owner_id text,status text);
CREATE FUNCTION teyza_registration.final_owner_projection(uuid) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"state":"approved"}'::jsonb$$;
INSERT INTO teyza_registration.owner_intake VALUES
 ('b7eb6928-1111-1111-1111-111111111111','business-lift-3c19c','old-user','google.com','original','owner@example.invalid','acct'),
 ('00000000-1111-1111-1111-111111111111','business-lift-3c19c','other','google.com','different','other@example.invalid','other');
INSERT INTO teyza_registration.public_contact_admissions SELECT intake_id FROM teyza_registration.owner_intake;
INSERT INTO teyza_registration.public_final_submissions SELECT intake_id,'good','approved' FROM teyza_registration.owner_intake WHERE canonical_owner_id='acct';
INSERT INTO teyza_registration.applications VALUES ('good','acct','approved');
"""
run(schema)
definition=pathlib.Path('services/teyza-vps-registration/021_public_final_approval.sql').read_text()
function=definition[definition.index('CREATE FUNCTION teyza_registration.public_final_status('):definition.index('CREATE FUNCTION teyza_registration.public_final_submit(')]
# Simulate the DOS-style newlines in the hosted routine, without psql converting them.
run("DO $$BEGIN EXECUTE convert_from(decode('"+function.replace('\n','\r\n').encode().hex()+"','hex'),'UTF8'); END$$;")
print(run("SELECT proconfig,proargnames FROM pg_proc WHERE oid='teyza_registration.public_final_status(text,text,text,text)'::regprocedure"))
old=trace.verified()
assert '\r' in old['body']
print('Preflight, owner binding and exact CRLF source accepted')
channel='tz403_'+secrets.token_hex(12)
live=trace.instrument(old,channel,int(time.time()*1000)+60000)
undo=trace.swap(live,old)
assert trace.listen(channel,0)==[]
print('Notification loopback verified')
def lookup(uid='old-user',provider='google.com',subject='original',email='owner@example.invalid'):
    return run(f"""SET SESSION AUTHORIZATION teyza_public_evidence;
    SELECT teyza_registration.public_final_status('{uid}','{provider}','{subject}','{email}')->>'status';""")
cases=[({},'200','M1111A'),({'email':' OWNER@example.invalid '},'200','M1111A'),
       ({'uid':'new-user'},'403','M0111D'),({'subject':'new'},'403','M1101D'),
       ({'provider':'apple.com'},'403','M1011D'),({'email':'new@example.invalid'},'403','M1110D'),
       ({'uid':'other','subject':'different','email':'other@example.invalid'},'200','OTHER'),
       ({'uid':'unknown','subject':'other','email':'x@example.invalid'},'403','OTHER')]
for args,status,_ in cases: assert lookup(**args)==status,(status,lookup(**args))
run(trace.swap(old,live))
assert trace.state()==live
with ThreadPoolExecutor(1) as pool:
    watching=pool.submit(trace.listen,channel,5)
    time.sleep(.6)
    for args,status,_ in cases: assert lookup(**args)==status
    labels=watching.result()
    assert labels==[case[2] for case in cases],labels
    trace.report(labels)
run(undo)
assert trace.state()==old
print('All match flags, old and new login denials, unchanged authorization and exact restore passed')
for args,status,_ in cases: assert lookup(**args)==status
# Simulate an interrupted session. No matching notification after expiry.
expired=trace.instrument(old,channel,int(time.time()*1000)-100)
run(trace.swap(old,expired))
with ThreadPoolExecutor(1) as pool:
    watching=pool.submit(trace.listen,channel,2)
    time.sleep(.4)
    assert lookup()=='200'
    assert watching.result()==[]
# Capture the independent timer command, exercise its exact SQL on a fresh connection.
with patch('subprocess.run') as proc:
    trace.arm(trace.swap(expired,old),channel[6:])
    command=proc.call_args.args[0]
assert '--on-active=80s' in command and command[-2]=='-c'
rollback=command[command.index('psql'):]
subprocess.run(rollback,check=True)
assert trace.state()==old
subprocess.run(rollback,check=True)
assert trace.state()==old
print('Trace expiry and backup restoration SQL on independent PostgreSQL connections passed')
changed=trace.instrument(old,'tz403_'+secrets.token_hex(12),int(time.time()*1000)-100)
run(trace.swap(old,changed))
assert subprocess.run(rollback,capture_output=True).returncode!=0
assert trace.state()==changed
run(trace.swap(changed,old))
print('Unrelated change protected')
