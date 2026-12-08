import importlib.util
from pathlib import Path
import unittest
from unittest.mock import MagicMock
p=Path(__file__).resolve().parent/"install-address-only-advertising.py"
s=importlib.util.spec_from_file_location("address",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class AddressInstallerTests(unittest.TestCase):
    def test_only_advertising_location_gate_replaced(self):
        before="historical approval clearance filters "+m.OLD_GATE+" sell policy and payment rules"
        after=m.address_policy(before)
        self.assertEqual(after,"historical approval clearance filters "+m.NEW_GATE+" sell policy and payment rules")
        self.assertIn("locationPublicationConsent",after)
        self.assertNotIn("mapPublicationPending",after)
        with self.assertRaises(RuntimeError):m.address_policy("unknown")
        with self.assertRaises(RuntimeError):m.address_policy(before+before)
    def test_refresh_preserves_original_new_account_policy(self):
        commercial=MagicMock();g=MagicMock();g.live.POLICY_SQL=m.OLD_GATE
        m.refresh(commercial,g)
        self.assertEqual(g.live.POLICY_SQL,m.NEW_GATE)
        commercial.refresh.assert_called_once_with(g)
    def test_source_pin_and_sql_extraction(self):
        import hashlib
        self.assertEqual(m.function_hash(b"CREATE FUNCTION teyza_registration.x() RETURNS boolean AS $fn$SELECT true$fn$;","x"),hashlib.sha256(b"SELECT true").hexdigest())
        g=MagicMock();g.command.return_value.stdout=b"unexpected"
        with self.assertRaises(RuntimeError):m.source(g,"sql")
if __name__=="__main__":unittest.main()
