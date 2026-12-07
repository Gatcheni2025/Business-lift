import hashlib,importlib.util,pathlib,subprocess,tempfile,unittest
ROOT=pathlib.Path(__file__).resolve().parent
s=importlib.util.spec_from_file_location('m',ROOT/'install-recurring-billing.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class Release(unittest.TestCase):
 def test_bundle(self):
    with tempfile.TemporaryDirectory() as d:
        z=pathlib.Path(d)/'release.zip'
        subprocess.run(['git','archive','--format=zip','--output='+str(z),'HEAD',*sorted(m.FILES)],cwd=ROOT.parents[1],check=True,capture_output=True)
        self.assertEqual(set(m.bundle(z,hashlib.sha256(z.read_bytes()).hexdigest())),m.FILES)
        with self.assertRaises(RuntimeError):m.bundle(z,'0'*64)
 def test_no_renewal_flags(self):
    self.assertNotIn(b'TEYZA_LISTING_BILLING_ENABLED',m.ENV_EXPECTED)
    self.assertNotIn(b'TEYZA_LISTING_BILLING_LIVE_ACCEPTED',m.ENV_EXPECTED)
if __name__=='__main__':unittest.main()
