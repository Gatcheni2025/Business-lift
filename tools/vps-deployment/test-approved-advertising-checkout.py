import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("enable-approved-advertising-checkout")
ROOT=HERE.parent.parent/"services"/"teyza-vps-registration"/"commerce"
class Address:
 def address_policy(self,sql):return sql.replace("GPS_GATE","ADDRESS_GATE")
class Tests(unittest.TestCase):
 def test_exact_pins_and_unchanged_selling(self):
  old=(ROOT/m.OLD_SQL).read_bytes();new=(ROOT/m.NEW_SQL).read_bytes()
  self.assertEqual(m.blob(old),m.OLD_PIN);self.assertEqual(m.blob(new),m.NEW_PIN)
  self.assertEqual(m.blob((HERE/"install-address-only-advertising.py").read_bytes()),m.OLD_MANAGER_PIN)
  self.assertNotEqual(m.body(old,"commerce_growth_claim"),m.body(new,"commerce_growth_claim"))
  self.assertIn(b"2900*n",new);self.assertIn(b"commerce_listing_active(reg)",new)
  self.assertIn(b"commerce_advertising_campaigns",new);self.assertIn(b"advertising_address_ready(reg)",new)
  self.assertIn(b"revoked_at IS NOT NULL",new)
  before="GPS_GATE SELLING_POLICY "+m.OLD_AD_SELECT
  self.assertEqual(m.policy_sql(Address(),before),"ADDRESS_GATE SELLING_POLICY "+m.NEW_AD_SELECT)
  with self.assertRaises(RuntimeError):m.policy_sql(Address(),"unknown")
  self.assertEqual(m.merged({"schema":1,"sell":["original"],"advertise":["old"]},["approved"]),{"schema":1,"sell":["original"],"advertise":["approved"]})
if __name__=="__main__":unittest.main()
