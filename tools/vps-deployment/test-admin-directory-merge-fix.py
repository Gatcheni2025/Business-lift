import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("fix",HERE/"install-admin-directory-merge-fix.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
 def test_pin_and_exact_old_source_policy(self):
  raw=(HERE.parent.parent/m.REL).read_bytes()
  self.assertEqual(m.blob(raw),m.NEW_PIN)
  with self.assertRaises(RuntimeError):m.candidate(raw,b"unknown",raw)
 def test_live_probe_is_read_only(self):
  self.assertIn("makeDirectory()",m.LIVE_TEST)
  self.assertIn("area:'Alexandra'",m.LIVE_TEST)
  self.assertNotIn("contacts.lookup",m.LIVE_TEST)
  self.assertNotIn("db.query",m.LIVE_TEST)
if __name__=="__main__":unittest.main()
