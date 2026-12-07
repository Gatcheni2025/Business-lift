import hashlib,importlib.util,pathlib,subprocess,tempfile,unittest
ROOT=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('release',ROOT/'install-registration-live-services.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class LiveServices(unittest.TestCase):
    def test_exact_package(self):
        with tempfile.TemporaryDirectory() as d:
            z=pathlib.Path(d)/'release.zip'
            subprocess.run(['git','archive','--format=zip','--output='+str(z),'HEAD',*sorted(m.FILES)],cwd=ROOT.parents[1],check=True,capture_output=True)
            self.assertEqual(set(m.bundle(z,hashlib.sha256(z.read_bytes()).hexdigest())),m.FILES)
    def test_separate_privilege_and_sockets(self):
        units={n:m.unit_text(n,r,'/usr/bin/node','/opt/staff/node_modules','staffgroup') for n,r in m.SERVICES.items()}
        self.assertIn('Group=staffgroup\n',units['teyza-public-review.service'])
        self.assertIn('RuntimeDirectoryMode=0750',units['teyza-public-review.service'])
        self.assertIn('LoadCredential=evidence-key:',units['teyza-public-evidence.service'])
        self.assertIn('SupplementaryGroups=teyza_real_evidence',units['teyza-public-evidence.service'])
        self.assertNotIn('LoadCredential=',units['teyza-public-contact.service'])
        self.assertTrue(all('NoNewPrivileges=true' in x and 'ProtectSystem=strict' in x for x in units.values()))
    def test_provider_values_are_exact(self):
        raw='TEYZA_FIREBASE_WEB_API_KEY=AIza'+'x'*35+'\nTEYZA_TWILIO_ACCOUNT_SID=AC'+'a'*32+'\nTEYZA_TWILIO_VERIFY_SERVICE_SID=VA'+'b'*32+'\nTEYZA_TWILIO_API_KEY_SID=SK'+'c'*32+'\nTEYZA_TWILIO_API_KEY_SECRET='+'d'*32+'\n'
        self.assertEqual(set(m.provider_values(raw)),set(m.PROVIDER))
        with self.assertRaises(RuntimeError):m.provider_values(raw+raw)
if __name__=='__main__':unittest.main()
