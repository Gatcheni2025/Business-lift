import hashlib,importlib.util,pathlib,subprocess,tempfile,unittest
from types import SimpleNamespace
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
    self.assertIn('TEYZA_LISTING_BILLING_ENABLED=false\n',m.FLAGS)
    self.assertIn('TEYZA_LISTING_BILLING_LIVE_ACCEPTED=false\n',m.FLAGS)
    self.assertNotIn(m.P+'paystack-reconciliation-worker.cjs',m.FILES)
    self.assertNotIn(m.P+'paystack-vps-verification.cjs',m.FILES)
    self.assertIn(m.P+'listing-billing-runtime.cjs',m.FILES)
 def test_unit_points_to_separate_runtime(self):
    def unit(role,root,node,modules,entry,extra,oneshot):
        self.assertEqual(root,m.RENEW);self.assertEqual(entry,'listing-billing-runtime.cjs');self.assertTrue(oneshot)
        return extra
    service,timer=m.unit_bytes(SimpleNamespace(PROLE='teyza_registration_payment',unit=unit),'/usr/bin/node','/fixture/modules')
    self.assertIn(b'EnvironmentFile=/opt/teyza-listing-billing/runtime.env',service)
    self.assertIn(b'LoadCredential=authorization-key:/opt/teyza-registration-payment/private/authorization-key.v1',service)
    self.assertIn(b'Unit=teyza-listing-billing.service',timer)
if __name__=='__main__':unittest.main()
