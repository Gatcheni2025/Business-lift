import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-registration-voucher-templates")
class Tests(unittest.TestCase):
 def test_pins(self):
  root=HERE.parent.parent/m.REL
  previous=load("install-listing-update-templates")
  controls=load("install-email-send-controls")
  self.assertEqual(controls.PINS[controls.UI][1],m.CONTROLS_PIN)
  self.assertEqual(controls.ROUTE_PIN,m.ROUTE_PIN)
  for k,(old,new) in m.PINS.items():
   self.assertEqual(previous.PINS[k][1],old)
   self.assertEqual(m.blob((root/k).read_bytes()),new)
 def test_exact_replacement_and_idempotence(self):
  oldmail=b"old email";newmail=b"new email";oldwa=b"old WA";newwa=b"new WA"
  raw=b"existing send controls\n"+oldmail+b"\n"+oldwa+b"\nexisting dashboard"
  revised=m.browser_candidate(raw,oldmail,[oldwa],newmail,newwa)
  self.assertEqual(revised,raw.replace(oldmail,newmail).replace(oldwa,newwa))
  self.assertEqual(m.browser_candidate(revised,oldmail,[oldwa],newmail,newwa),revised)
  with self.assertRaises(RuntimeError):m.browser_candidate(raw.replace(oldwa,b"unknown"),oldmail,[oldwa],newmail,newwa)
 def test_preserved_whatsapp_confirmation(self):
  before=b"old wording\nconst refreshTeyzaWhatsAppSent=()=>{confirm('actual send');};"
  after=before.replace(b"old wording",b"new wording")
  m.verify_wa_controls(before,after)
  with self.assertRaises(RuntimeError):m.verify_wa_controls(before,after.replace(b"confirm",b"send"))
if __name__=="__main__":unittest.main()
