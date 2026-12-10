import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-direct-email-composer")
class Tests(unittest.TestCase):
 def test_pins(self):
  root=HERE.parent.parent/m.REL
  controls=load('install-email-send-controls')
  brevo=load('install-brevo-requested-mail')
  for k,(_,pin) in m.PINS.items():
   if k in controls.PINS:
    self.assertEqual(pin,controls.PINS[k][0]);pin=controls.PINS[k][1]
   if k==brevo.UI:
    self.assertEqual(pin,brevo.OLD_UI_PIN);pin=brevo.NEW_UI_PIN
   self.assertEqual(m.blob((root/k).read_bytes()),pin)
  self.assertEqual(m.PINS[m.UI][0],load("install-email-status-restoration").PINS[m.UI][1])
  voucher=load('install-registration-voucher-templates')
  for name,previous in [('whatsapp-manual-ui.js',m.WA_PIN),('business-introduction-email.js',m.EMAIL_PIN)]:
   self.assertEqual(previous,voucher.PINS[name][0])
   self.assertEqual(m.blob((root/name).read_bytes()),voucher.PINS[name][1])
 def test_exact_hook_preserves_everything_else(self):
  old=b"old email\n"+m.HOOK+b"\nend"
  new=b"new email\n"+m.HOOK+b"\nend"
  raw=b"WhatsApp and registration\n"+m.hooked(old)+b"\nsearch and dashboard"
  revised=m.candidate(raw,m.hooked(old),m.hooked(new))
  self.assertEqual(revised,raw.replace(m.hooked(old),m.hooked(new)))
  self.assertEqual(m.candidate(revised,m.hooked(old),m.hooked(new)),revised)
  with self.assertRaises(RuntimeError):m.candidate(b"unknown",m.hooked(old),m.hooked(new))
  with self.assertRaises(RuntimeError):m.hooked(b"unknown")
if __name__=="__main__":unittest.main()
