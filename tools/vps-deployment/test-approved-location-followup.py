import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
p=Path(__file__).resolve().parent/"install-approved-location-followup.py"
s=importlib.util.spec_from_file_location("location",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class LocationTests(unittest.TestCase):
    def test_exact_route_permission_and_retry(self):
        before=(b"server {\n location = /api/commerce/v1 {\n        limit_except POST { deny all; }\n        client_max_body_size 16k;\n        proxy_set_header Authorization $http_authorization;\n        proxy_pass http://127.0.0.1:18791;\n    }\n location = /business-growth.html { alias /example; }\n}\n")
        after=m.proxy_candidate(before)
        self.assertIn(b"location = /api/commerce/v1/location {",after)
        self.assertIn(b"client_max_body_size 2k;",after)
        self.assertIn(b'Permissions-Policy "geolocation=(self), camera=(), microphone=()"',after)
        self.assertEqual(m.proxy_candidate(after),after)
        self.assertIn(b"location = /api/commerce/v1 {",after)
        with self.assertRaises(RuntimeError):m.proxy_candidate(after.replace(b"2k",b"100m"))
    def test_operator_text_encoded(self):
        value="test'; DROP TABLE example; --"
        self.assertEqual(m.literal(value),"convert_from(decode('"+value.encode().hex()+"','hex'),'UTF8')")
    def test_review_requires_explicit_operator_confirmation(self):
        with patch("builtins.input",side_effect=["admin@example.invalid","verified directory and premises","NO"]),patch.object(m.m,"psql") as db:
            with self.assertRaises(RuntimeError):m.review("aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa","approve")
            db.assert_not_called()
if __name__=="__main__":unittest.main()
