"""Run only in the disposable business-review PostgreSQL service."""
import importlib.util
import json
import os
import pathlib
import subprocess

assert os.environ.get('GITHUB_ACTIONS')=='true'
file=pathlib.Path(__file__).with_name('check-owner-403.py')
spec=importlib.util.spec_from_file_location('diagnostic',file)
diag=importlib.util.module_from_spec(spec)
spec.loader.exec_module(diag)
diag.DB=['psql','-X','-w','-qAt','-v','ON_ERROR_STOP=1','-h','localhost','-U','postgres','-d','postgres']

try:
    diag.run("""
    CREATE SCHEMA teyza;
    CREATE SCHEMA teyza_registration;
    CREATE TABLE teyza.accounts(id text, email text);
    CREATE TABLE teyza.identity_links(account_id text, issuer text, subject text);
    CREATE TABLE teyza_registration.owner_intake(intake_id text, auth_project text,auth_uid text,
        provider_id text,provider_subject text,verified_email text,canonical_owner_id text);
    CREATE TABLE teyza_registration.public_contact_admissions(intake_id text,consent_at timestamptz);
    CREATE TABLE teyza_registration.public_final_submissions(intake_id text,state text,registration_id text);
    CREATE TABLE teyza_registration.applications(registration_id text,owner_id text,status text,record jsonb);
    CREATE TABLE teyza_registration.legacy_review_registry(singleton bool, coverage_accepted bool,source_freeze_accepted bool,data jsonb);
    CREATE FUNCTION teyza_registration.public_final_status(text,text,text,text) RETURNS jsonb LANGUAGE sql AS $$
      SELECT CASE WHEN $1='original' THEN '{"status":200,"result":{"state":"approved","private":"sensitive"}}'::jsonb
      ELSE '{"status":403}'::jsonb END
    $$;
    INSERT INTO teyza.accounts VALUES ('one','owner@example.invalid'),('two','second@example.invalid');
    INSERT INTO teyza.identity_links VALUES ('one','firebase:proj:google.com','original-subject');
    INSERT INTO teyza_registration.owner_intake VALUES
      ('12345678-9','proj','original','google.com','original-subject','Owner@example.invalid','one'),
      ('88888888-9','proj','pilot','google.com','pilot-subject','pilot@example.invalid',NULL);
    INSERT INTO teyza_registration.public_contact_admissions VALUES ('12345678-9',now());
    INSERT INTO teyza_registration.public_final_submissions VALUES ('12345678-9','approved','reg1');
    INSERT INTO teyza_registration.applications VALUES
      ('reg1','one','approved','{"business":{"name":"Sample Salon"}}'),
      ('reg2','two','approved','{"business":{"name":"Older Shop"}}');
    INSERT INTO teyza_registration.legacy_review_registry VALUES(true,true,false,'{"emails":["legacy@example.invalid"]}');
    """)
    def check(email, name=''):
        q=diag.query(email,name)
        assert email not in q and (not name or name not in q)
        out=diag.run(q)
        assert all(s not in out for s in ('@','original-subject','sensitive','Sample Salon','12345678-9'))
        return json.loads(out)
    good=check('owner@example.invalid','sample salon')['matches']
    assert len(good)==1 and good[0]['providerLink'] and good[0]['sameOwner']
    assert good[0]['storedState']=='approved' and good[0]['appEmail'] and good[0]['name']
    wrong=check('wrong@example.invalid','Sample Salon')['matches']
    assert len(wrong)==1 and not wrong[0]['appEmail'] and wrong[0]['name']
    assert check('pilot@example.invalid')['matches'][0]['storedStatus']=='403'
    assert check('second@example.invalid','Older Shop')['matches'][0]['ref'] is None
    assert check('legacy@example.invalid')['historyEmail']
    assert not check('different@example.invalid',"' OR 1=1 --")['matches']
    assert diag.run(diag.watch(1))=='NOT_OBSERVED'
    # Keep a real SELECT active long enough to exercise aggregate activity detection.
    with subprocess.Popen(diag.DB+['-c','SELECT pg_sleep(1)','-c',"SELECT teyza_registration.public_final_status('a','b','c','d'), pg_sleep(1.5)"],
                          stdout=subprocess.DEVNULL) as client:
        observed=diag.run(diag.watch(10).replace("usename='teyza_public_evidence'","usename='postgres' AND pid<>pg_backend_pid()"))
        assert observed=='SEEN',repr(observed)
    print('Owner status: exact, mismatch, admission, older application, legacy, input, privacy and sampling checks passed')
except subprocess.CalledProcessError as exc:
    print(exc.stderr)
    raise
