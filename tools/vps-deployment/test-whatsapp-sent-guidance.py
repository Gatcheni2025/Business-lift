import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("installer",HERE/"install-whatsapp-sent-guidance.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
 def test_exact_replacement_and_idempotence(self):
  old=b"previous helper";new=b"guided helper"
  raw=b"acquisition\n"+old+b"\nemail"
  revised=m.candidate(raw,old,new)
  self.assertEqual(revised,b"acquisition\n"+new+b"\nemail")
  self.assertEqual(m.candidate(revised,old,new),revised)
  for bad in (b"unknown",old+old,new+new,old+new):
   with self.assertRaises(RuntimeError):m.candidate(bad,old,new)
 def test_reviewed_helper_pin(self):
  p=HERE.parent.parent/m.HELPER
  self.assertEqual(m.blob(p.read_bytes()),m.NEW_PIN)
if __name__=="__main__":unittest.main()
