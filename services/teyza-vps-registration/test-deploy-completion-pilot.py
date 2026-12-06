import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location('installer',Path(__file__).with_name('deploy-completion-pilot.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class InstallTests(unittest.TestCase):
    def test_private_routes_exact(self):
        original='    location = '+m.PREFIX+'/status { limit_except POST { deny all; } access_log off; proxy_pass http://127.0.0.1:8791; proxy_intercept_errors off; proxy_set_header X-Teyza-Pilot-Key $http_x_teyza_pilot_key; }'
        result=m.patch_routes('server {\n'+original+'\n}')
        self.assertIn(original,result)
        self.assertEqual(result.count('proxy_pass http://127.0.0.1:8791;'),4)
        self.assertEqual(result.count('access_log off;'),4)
        for a in m.ACTIONS:self.assertIn('location = '+m.PREFIX+'/'+a,result)
        with self.assertRaises(RuntimeError):m.patch_routes(result)
        with self.assertRaises(RuntimeError):m.patch_routes(original.replace('access_log off;',''))
    def test_expiry_cleanup_is_synthetic_only(self):
        source='BEGIN; SELECT pg_advisory_xact_lock(7348627,1); DELETE FROM teyza_registration.pilot_location_requests l WHERE synthetic_only AND recorded_at < now(); COMMIT;'
        result=m.patch_cleanup(source)
        self.assertIn('pilot_completion WHERE synthetic_only AND expires_at<=clock_timestamp()',result)
        self.assertIn(source[source.index('DELETE FROM'):],result)
        with self.assertRaises(RuntimeError):m.patch_cleanup(result)
        with self.assertRaises(RuntimeError):m.patch_cleanup('DELETE FROM anything;')
    def test_transport_length(self):
        source=Path(__file__).with_name('run-verified-completion-bundle.py').read_bytes()
        self.assertLess(len(source)*4/3+1000,8000)
if __name__=='__main__':unittest.main()
