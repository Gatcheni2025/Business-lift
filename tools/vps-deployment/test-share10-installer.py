import importlib.util
from pathlib import Path
import unittest
spec=importlib.util.spec_from_file_location("installer",Path(__file__).with_name("install-share10-referrals.py"))
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
class Proxy(unittest.TestCase):
    sample=b"""server {
    server_name teyza.co.za;
    location = /business-growth.html { return 200; }
    location = /api/commerce/v1 { limit_req zone=teyza_combined_evidence burst=12 nodelay; limit_conn teyza_combined_evidence_connections 3; return 401; }
}
"""
    def test_adds_only_exact_routes(self):
        result=module.proxy_candidate(self.sample)
        self.assertIn(b"location = /api/referrals/v1 {",result)
        self.assertIn(b"location = /api/referrals/v1/health {",result)
        self.assertIn(b"location = /referral.html {",result)
        self.assertIn(b"location = /api/commerce/v1 { limit_req",result)
        self.assertIn(b"proxy_set_header Authorization $http_authorization;",result)
        self.assertIn(b"access_log off;",result)
        self.assertIn(b"client_max_body_size 5m;",result)
        with self.assertRaises(RuntimeError):module.proxy_candidate(result)
    def test_rejects_unknown_site(self):
        with self.assertRaises(RuntimeError):module.proxy_candidate(b"server {}")
if __name__=="__main__":unittest.main()
