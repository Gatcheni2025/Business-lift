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
  spec=importlib.util.spec_from_file_location('founding',HERE/'install-founding-listing-templates.py')
  founding=importlib.util.module_from_spec(spec);spec.loader.exec_module(founding)
  previous,current=founding.TEMPLATES[p.name]
  self.assertEqual(previous,m.NEW_PIN)
  spec=importlib.util.spec_from_file_location('confirmation',HERE/'install-simple-whatsapp-confirmation.py')
  confirmation=importlib.util.module_from_spec(spec);spec.loader.exec_module(confirmation)
  self.assertEqual(current,confirmation.OLD_PIN)
  spec=importlib.util.spec_from_file_location('listing',HERE/'install-listing-update-templates.py')
  listing=importlib.util.module_from_spec(spec);spec.loader.exec_module(listing)
  self.assertEqual(confirmation.NEW_PIN,listing.PINS[p.name][0])
  spec=importlib.util.spec_from_file_location('voucher',HERE/'install-registration-voucher-templates.py')
  voucher=importlib.util.module_from_spec(spec);spec.loader.exec_module(voucher)
  self.assertEqual(listing.PINS[p.name][1],voucher.PINS[p.name][0])
  self.assertEqual(m.blob(p.read_bytes()),voucher.PINS[p.name][1])
if __name__=="__main__":unittest.main()
