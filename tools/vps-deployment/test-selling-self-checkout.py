import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("installer",HERE/"install-selling-self-checkout.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
 def test_source_pins_and_no_request_button(self):
  root=HERE.parent.parent
  for version,items in m.VERSIONS.items():
   before={}
   for key,(path,old,pin) in items.items():
    raw=(root/m.WEB/path).read_bytes()
    self.assertEqual(m.blob(raw),pin)
    self.assertNotIn(b"saveSell",raw)
    before[key]=raw
   self.assertEqual(m.select_version(before),version)
  self.assertEqual(m.blob((root/m.SQL).read_bytes()),m.SQL_PIN)
  with self.assertRaises(RuntimeError):m.select_version({"growth-js":b"unknown","growth-page":b"unknown"})
 def test_selling_admission_does_not_modify_advertising(self):
  self.assertEqual(m.selling_policy({"schema":1,"sell":["old"],"advertise":["preserved"]},{"schema":1,"sell":["new"],"advertise":["not applied"]}),{"schema":1,"sell":["new"],"advertise":["preserved"]})
if __name__=="__main__":unittest.main()
