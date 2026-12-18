#!/usr/bin/env python3
import importlib.util, tempfile, unittest, os, json
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location('config',Path(__file__).with_name('configure-agent-providers.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
ACCOUNT='AC'+'a'*32
DIRECT='VA'+'b'*32
PILOT='VA'+'c'*32
AGENT='VA'+'d'*32
RECORD={'sid':AGENT,'account_sid':ACCOUNT,'friendly_name':m.NAME,'code_length':6,'psd2_enabled':False,'custom_code_enabled':False}
class Tests(unittest.TestCase):
    def test_distinct(self):
        self.assertTrue(m.trusted_service(RECORD,ACCOUNT,{DIRECT,PILOT}))
        self.assertFalse(m.trusted_service(RECORD,ACCOUNT,{DIRECT,AGENT}))
        self.assertFalse(m.trusted_service(dict(RECORD,code_length=4),ACCOUNT,set()))
        self.assertFalse(m.trusted_service(dict(RECORD,custom_code_enabled=True),ACCOUNT,set()))
        self.assertFalse(m.trusted_service(dict(RECORD,account_sid='AC'+'e'*32),ACCOUNT,set()))
    def test_existing_service_is_reused_without_creation(self):
        calls=[]
        def mock_request(auth,url,fields=None):
            calls.append((url,fields))
            if '?' in url:return {'services':[RECORD],'meta':{'next_page_url':None}}
            if url.endswith(DIRECT):return {'sid':DIRECT,'account_sid':ACCOUNT}
            if url.endswith(PILOT):return {'sid':PILOT,'account_sid':ACCOUNT}
            return RECORD
        def mock_live(unit):return [ACCOUNT,DIRECT if 'public-contact' in unit else PILOT,'SK'+'e'*32,'fixturesecret'*3]
        with patch.object(m,'check_root'),patch.object(m,'live',mock_live),patch.object(m,'request',mock_request),patch.object(m,'secure_write') as save,patch.object(m,'configure_firebase'),patch.object(m.os,'geteuid',return_value=0),patch.object(m.sys.stdin,'isatty',return_value=True),patch('builtins.print'):
            m.main()
            self.assertEqual(save.call_args.args[0]['serviceSid'],AGENT)
            self.assertTrue(all(fields is None for _,fields in calls))
    def test_no_create_without_confirmation(self):
        def mock_request(auth,url,fields=None):
            if fields is not None:self.fail('Service creation without confirmation')
            if '?' in url:return {'services':[],'meta':{'next_page_url':None}}
            return {'sid':url.rsplit('/',1)[1],'account_sid':ACCOUNT}
        def mock_live(unit):return [ACCOUNT,DIRECT if 'public-contact' in unit else PILOT,'SK'+'e'*32,'fixturesecret'*3]
        with patch.object(m,'check_root'),patch.object(m,'live',mock_live),patch.object(m,'request',mock_request),patch.object(m,'secure_write') as save,patch.object(m,'configure_firebase'),patch.object(m.os,'geteuid',return_value=0),patch.object(m.sys.stdin,'isatty',return_value=True),patch('builtins.print'),patch('builtins.input',return_value=''):
            m.main();save.assert_not_called()
    def test_firebase_credential_shape_and_permissions(self):
        payload={'type':'service_account','project_id':'business-lift-3c19c','token_uri':'https://oauth2.googleapis.com/token','client_email':'fixture@example.iam.gserviceaccount.com','private_key':'-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----'}
        with tempfile.TemporaryDirectory() as tmp,patch.dict(os.environ,{'SUDO_UID':str(os.getuid())}):
            path=Path(tmp)/'service-account.json'
            path.write_text(json.dumps(payload))
            path.chmod(0o600)
            self.assertEqual(m.credential(path),path.read_bytes())
            path.chmod(0o644)
            self.assertIsNone(m.credential(path))
            path.chmod(0o600)
            path.write_text(json.dumps(dict(payload,project_id='wrong-project')))
            self.assertIsNone(m.credential(path))
if __name__=='__main__':unittest.main()
