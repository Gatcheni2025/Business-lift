import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location('installer',Path(__file__).with_name('deploy-synthetic-evidence-pilot.py'))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class RecoveryTest(unittest.TestCase):
    def test_old_worker_response_never_counts_as_success(self):
        for expected in (404,401):
            replies=iter([(503,'old worker'),(502,'starting'),(expected,'{"schema":1,"status":"unavailable"}')])
            delays=[]
            m.wait_gateway_denial(lambda:next(replies),expected,'TEST',pause=delays.append)
            self.assertEqual(delays,[1,1])
    def test_unexpected_success_and_rate_limit_stop_immediately(self):
        for status in (200,403,429):
            with self.assertRaisesRegex(RuntimeError,'received HTTP '+str(status)):
                m.wait_gateway_denial(lambda:(status,'{}'),404,'TEST',pause=lambda _:self.fail('unexpected retry'))
    def test_gateway_body_required_and_diagnostic_contains_status_only(self):
        for status in (404,503):
            with self.assertRaisesRegex(RuntimeError,'received HTTP '+str(status)) as ctx:
                m.wait_gateway_denial(lambda:(status,'not gateway sensitive body'),404,'TEST',attempts=2,pause=lambda _:None)
            self.assertNotIn('sensitive',str(ctx.exception))
    def test_exact_routes_and_interception(self):
        needle='location = /api/registration/v1/identity-pilot/business/status { limit_except POST { deny all; } client_max_body_size 20k; access_log off; proxy_pass http://127.0.0.1:8790; proxy_http_version 1.1; proxy_set_header Connection close; proxy_set_header Host $host; proxy_set_header Cookie ""; proxy_set_header X-Forwarded-For ""; proxy_set_header Authorization $http_authorization; proxy_set_header Origin $http_origin; proxy_set_header X-Teyza-Pilot-Key $http_x_teyza_pilot_key; proxy_connect_timeout 3s; proxy_read_timeout 30s; }'
        config='server { '+needle+' }'
        patched=m.patch(config)
        self.assertEqual(patched.count('proxy_pass http://127.0.0.1:8791;'),6)
        self.assertEqual(patched.count('proxy_intercept_errors off;'),6)
        self.assertEqual(patched.count('proxy_next_upstream off;'),6)
        self.assertIn(needle,patched)
        self.assertIn('location = '+m.PREFIX+'/readiness { limit_except GET',patched)
        with self.assertRaises(RuntimeError):m.patch(patched)
if __name__=='__main__':unittest.main()
