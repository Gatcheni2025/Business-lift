import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-listing-update-templates")
class Tests(unittest.TestCase):
 def test_pins(self):
  root=HERE.parent.parent/m.REL
  founding=load("install-founding-listing-templates")
  confirm=load("install-simple-whatsapp-confirmation")
  self.assertEqual(founding.TEMPLATES[m.EMAIL][1],m.PINS[m.EMAIL][0])
  self.assertEqual(confirm.OLD_PIN,m.PRE_CONFIRM_PIN)
  self.assertEqual(confirm.NEW_PIN,m.PINS[m.WA][0])
  voucher=load('install-registration-voucher-templates')
  for k,(_,pin) in m.PINS.items():
   self.assertEqual(pin,voucher.PINS[k][0])
   self.assertEqual(m.blob((root/k).read_bytes()),voucher.PINS[k][1])
 def test_preserve_both_supported_baselines_and_idempotence(self):
  oldemail=b"old email";newemail=b"new email";oldwa=b"old WA";confirmed=b"confirmed WA";newwa=b"new WA"
  for prior in (oldwa,confirmed):
   raw=b"admin and registration\n"+oldemail+b"\n"+prior+b"\nledger"
   result=m.browser_candidate(raw,oldemail,[oldwa,confirmed],newemail,newwa)
   self.assertEqual(result,raw.replace(oldemail,newemail).replace(prior,newwa))
   self.assertEqual(m.browser_candidate(result,oldemail,[oldwa,confirmed],newemail,newwa),result)
  for bad in (b"unknown",oldwa+oldwa,oldwa+confirmed,newwa+oldwa):
   with self.assertRaises(RuntimeError):m.candidate(bad,[oldwa,confirmed],newwa)
 def test_confirmed_controls_unchanged(self):
  before=b"old template\nconst refreshTeyzaWhatsAppSent=()=>{confirm('actual sent');existingLedger();};"
  after=before.replace(b"old template",b"new template")
  m.verify_wa_controls(before,after)
  with self.assertRaises(RuntimeError):m.verify_wa_controls(before,after.replace(b"existingLedger",b"send"))
if __name__=="__main__":unittest.main()
