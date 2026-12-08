import importlib.util
from pathlib import Path
import unittest
import struct
from unittest.mock import MagicMock
p=Path(__file__).resolve().parent/"install-premium-ad-builder.py"
s=importlib.util.spec_from_file_location("premium",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class PremiumInstallerTests(unittest.TestCase):
    def test_scoped_routes_and_idempotence(self):
        old=b"server {\n    location = /api/commerce/v1/location {\n        limit_except POST { deny all; }\n        client_max_body_size 2k;\n        proxy_set_header Authorization $http_authorization;\n        proxy_read_timeout 35s;\n        proxy_pass http://127.0.0.1:18791;\n    }\n}\n"
        new=m.candidate(old)
        self.assertEqual(m.candidate(new),new)
        self.assertIn(b"client_max_body_size 800k;",new)
        self.assertIn(b'proxy_set_header Authorization "";',new)
        self.assertIn(b"limit_except GET",new)
        self.assertEqual(new.count(b"proxy_pass http://127.0.0.1:18791;"),3)
        with self.assertRaises(RuntimeError):m.candidate(old.replace(b"18791",b"18792"))
    def test_fixture_is_png_with_expected_size(self):
        b=m.png_fixture()
        self.assertEqual(b[:8],b"\x89PNG\r\n\x1a\n")
        self.assertEqual(struct.unpack(">II",b[16:24]),(800,500))
    def test_only_owner_preview_requires_data_url_permission(self):
        x=MagicMock()
        x.output.return_value="HTTP/2 200\nContent-Security-Policy: default-src 'self'; img-src 'self' data:; script-src 'self'"
        m.check_owner_preview_csp(x)
        x.output.assert_called_once()
        self.assertEqual(x.output.call_args.args[0][-1],"https://teyza.co.za/business-growth.html")
        for policy in ("img-src 'self'","img-src *"):
            x.output.return_value="HTTP/2 200\nContent-Security-Policy: "+policy
            with self.assertRaises(RuntimeError):m.check_owner_preview_csp(x)
    def test_release_pin_and_admin_suffix(self):
        x=MagicMock();x.command.return_value.stdout=b"unknown"
        with self.assertRaises(RuntimeError):m.source(x,"entry")
        with self.assertRaises(RuntimeError):m.admin_candidate(b"unknown",b"new")
if __name__=="__main__":unittest.main()
