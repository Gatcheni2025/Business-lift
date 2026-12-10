import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-email-status-restoration");prior=load("install-admin-communications-format")
class Tests(unittest.TestCase):
 def test_exact_replacement_and_preservation(self):
  old={"business-mail-manual-ui.js":b"old email\n"+prior.HOOK+b"\nend"}
  new={"business-mail-manual-ui.js":b"new email\n"+prior.HOOK+b"\nend"}
  raw=b"unchanged idle and acquisition status\nunchanged WhatsApp\n"+old["business-mail-manual-ui.js"].replace(prior.HOOK,prior.HOOK_NEW)
  result=m.candidate(raw,prior,old,new)
  self.assertEqual(result,b"unchanged idle and acquisition status\nunchanged WhatsApp\n"+new["business-mail-manual-ui.js"].replace(prior.HOOK,prior.HOOK_NEW))
  self.assertEqual(m.candidate(result,prior,old,new),result)
  with self.assertRaises(RuntimeError):m.candidate(b"unknown",prior,old,new)
 def test_release_pin(self):
  root=HERE.parent.parent/"services"/"teyza-staff-campaigns"
  direct=load('install-direct-email-composer')
  controls=load('install-email-send-controls')
  brevo=load('install-brevo-requested-mail')
  for key,(_,pin) in m.PINS.items():
   if key in direct.PINS:
    self.assertEqual(pin,direct.PINS[key][0]);pin=direct.PINS[key][1]
   if key in controls.PINS:
    self.assertEqual(pin,controls.PINS[key][0]);pin=controls.PINS[key][1]
   if key==brevo.UI:
    self.assertEqual(pin,brevo.OLD_UI_PIN);pin=brevo.NEW_UI_PIN
   self.assertEqual(m.blob((root/key).read_bytes()),pin)
  contact=load("install-no-contact-status")
  previous,current=contact.PINS["acquisition-channel-ui.js"]
  self.assertEqual(previous,m.ROW_PIN)
  overview=load("install-admin-acquisition-overview")
  old,new=overview.PINS["acquisition-channel-ui.js"]
  self.assertEqual(old,current)
  self.assertEqual(m.blob((root/"acquisition-channel-ui.js").read_bytes()),new)
if __name__=="__main__":unittest.main()
