import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch, Mock

spec=importlib.util.spec_from_file_location("smart",Path(__file__).with_name("install-smart-referral-links.py"))
smart=importlib.util.module_from_spec(spec)
spec.loader.exec_module(smart)

class SmartReferral(unittest.TestCase):
    def test_direct_routes_and_idempotence(self):
        raw=b"server {\n    location = /referral.html { return 200; }\n    location = /api/commerce/v1 { return 401; }\n}"
        candidate=smart.add_routes(raw)
        self.assertIn(b"location ^~ /i/",candidate)
        self.assertIn(b"&referrer=teyza_invite%3D$1",candidate)
        self.assertIn(smart.PLAY.encode(),candidate)
        self.assertIn(smart.APPLE.encode(),candidate)
        self.assertIn(b'add_header Vary "User-Agent" always;',candidate)
        self.assertEqual(smart.add_routes(candidate),candidate)
        self.assertIn(b"location = /api/commerce/v1 { return 401; }",candidate)
        with self.assertRaises(RuntimeError):smart.add_routes(raw.replace(b"location = /referral.html ",b"location = /i/ {} location = /referral.html "))
    def test_associations_are_narrow_and_public(self):
        android=smart.android_association(["a"*64,"b"*64])
        apple=smart.apple_association("ABCDEF1234.za.co.teyza.shopper")
        self.assertTrue(smart.android_matches(android,android))
        self.assertFalse(smart.android_matches(android,smart.android_association(["c"*64])))
        self.assertTrue(smart.apple_matches(apple,apple))
        self.assertEqual(apple["applinks"]["details"][0]["paths"],["/i/*","/referral.html","/referrals.html"])
        raw=b"location = /referral.html {}"
        candidate=smart.add_routes(raw,[(smart.DAL,android),(smart.AASA,apple)])
        self.assertIn(b"location = /.well-known/assetlinks.json",candidate)
        self.assertIn(b"location = /.well-known/apple-app-site-association",candidate)
        with self.assertRaises(RuntimeError):smart.add_routes(candidate,[(smart.DAL,android)])
        with self.assertRaises(RuntimeError):smart.fingerprint("not-a-certificate")
        with self.assertRaises(RuntimeError):smart.apple_association("6827037733")


    def test_reload_waits_for_transient_404_and_rechecks_every_rule(self):
        check=Mock(side_effect=[RuntimeError("Smart invitation routing failed: HTTP 404"),None])
        with patch.object(smart.time,"sleep") as sleep:
            smart.wait_for_verification(check)
        self.assertEqual(check.call_count,2)
        sleep.assert_called_once()

    def test_persistent_404_stops_without_accepting_a_broken_route(self):
        check=Mock(side_effect=RuntimeError("HTTP 404"))
        with patch.object(smart.time,"monotonic",side_effect=[0,26]):
            with self.assertRaisesRegex(RuntimeError,"still failed"):
                smart.wait_for_verification(check,timeout=25)
        self.assertEqual(check.call_count,1)

if __name__=="__main__":unittest.main()
