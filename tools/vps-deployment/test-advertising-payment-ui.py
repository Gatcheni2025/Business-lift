import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("advertising",HERE/"install-advertising-payment-ui.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
ROOT=HERE.parent.parent/"web"/"app-first"/"public"
class Tests(unittest.TestCase):
 def test_pins_version_pair_and_preserved_routes(self):
  for name,items in m.VERSIONS.items():
   old={};new={}
   for k,(src,op,dst,np) in items.items():
    old[k]=(ROOT/src).read_bytes();new[k]=(ROOT/dst).read_bytes()
    self.assertEqual(m.blob(old[k]),op);self.assertEqual(m.blob(new[k]),np)
   self.assertEqual(m.select_version(old),name);self.assertEqual(m.select_version(new),name)
   with self.assertRaises(RuntimeError):m.select_version({"growth-js":new["growth-js"],"growth-page":old["growth-page"]})
   self.assertIn(b"/api/commerce/v1/payment",new["growth-js"])
   self.assertIn(b"/js/business-growth.mjs?v=20261211-advertising-1",new["growth-page"])
   self.assertIn(b"Pay R99 with Paystack",new["growth-js"])
   self.assertIn(b"2900*x.blocks",new["growth-js"])
   self.assertIn(b"owner.membershipActive!==true",new["growth-js"])
   self.assertIn(b"R15 per loaf",new["growth-page"])
if __name__=="__main__":unittest.main()
