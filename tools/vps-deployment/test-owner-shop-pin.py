import importlib.util
from pathlib import Path
import unittest
from unittest.mock import MagicMock,patch
p=Path(__file__).resolve().parent/"install-owner-shop-pin.py"
s=importlib.util.spec_from_file_location("pin",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class OwnerPinInstallerTests(unittest.TestCase):
    def test_sql_source_body_is_pinned(self):
        import hashlib
        sql=b"CREATE FUNCTION teyza_registration.example() RETURNS boolean AS $fn$SELECT true$fn$;"
        self.assertEqual(m.function_hash(sql,"example"),hashlib.sha256(b"SELECT true").hexdigest())
        with self.assertRaises(RuntimeError):m.function_hash(sql,"other")
    def test_checkout_health_requires_existing_authoritative_admission(self):
        g=MagicMock()
        g.live.policy.return_value={"schema":1,"sell":["one"],"advertise":[]}
        g.live.trusted.return_value=b'{"schema":1,"sell":["one"],"advertise":[]}'
        g.duration.checked_probe.return_value=b'{"ok":true,"provider":"paystack","checkoutReady":true,"testReady":false,"customerCardPaymentsReady":false,"sellingCheckoutReady":true,"advertisingCheckoutReady":false}'
        self.assertEqual(m.health(g)["advertise"],[])
        g.duration.checked_probe.return_value=g.duration.checked_probe.return_value.replace(b'"advertisingCheckoutReady":false',b'"advertisingCheckoutReady":true')
        with self.assertRaises(RuntimeError):m.health(g)
    def test_source_pin_rejects_unexpected_content(self):
        g=MagicMock();g.command.return_value.stdout=b"unexpected"
        with self.assertRaises(RuntimeError):m.source(g,"entry")
if __name__=="__main__":unittest.main()
