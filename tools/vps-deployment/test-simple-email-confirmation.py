import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-simple-email-confirmation");prior=load("install-admin-communications-format")
class Tests(unittest.TestCase):
 def test_exact_helpers_and_preservation(self):
  old={"business-mail-manual-ui.js":b"old email\n"+prior.HOOK+b"\nend","acquisition-channel-ui.js":b"old row"}
  new={"business-mail-manual-ui.js":b"new email\n"+prior.HOOK+b"\nend","acquisition-channel-ui.js":b"new row"}
  raw=b"unchanged idle policy\n"+old["acquisition-channel-ui.js"]+b"\nunchanged whatsapp\n"+old["business-mail-manual-ui.js"].replace(prior.HOOK,prior.HOOK_NEW)
  result=m.candidate(raw,prior,old,new)
  self.assertEqual(result,b"unchanged idle policy\n"+new["acquisition-channel-ui.js"]+b"\nunchanged whatsapp\n"+new["business-mail-manual-ui.js"].replace(prior.HOOK,prior.HOOK_NEW))
  self.assertEqual(m.candidate(result,prior,old,new),result)
  with self.assertRaises(RuntimeError):m.candidate(raw.replace(b"old row",b"unknown"),prior,old,new)
 def test_current_pins(self):
  root=HERE.parent.parent/"services"/"teyza-staff-campaigns"
  restored=load('install-email-status-restoration')
  contact=load('install-no-contact-status')
  overview=load('install-admin-acquisition-overview')
  direct=load('install-direct-email-composer')
  controls=load('install-email-send-controls')
  brevo=load('install-brevo-requested-mail')
  for key,(_,pin) in m.PINS.items():
   if key in restored.PINS:
    self.assertEqual(pin,restored.PINS[key][0]);pin=restored.PINS[key][1]
   if key in contact.PINS:
    self.assertEqual(pin,contact.PINS[key][0]);pin=contact.PINS[key][1]
   if key in overview.PINS:
    self.assertEqual(pin,overview.PINS[key][0]);pin=overview.PINS[key][1]
   if key in direct.PINS:
    self.assertEqual(pin,direct.PINS[key][0]);pin=direct.PINS[key][1]
   if key in controls.PINS:
    self.assertEqual(pin,controls.PINS[key][0]);pin=controls.PINS[key][1]
   if key==brevo.UI:
    self.assertEqual(pin,brevo.OLD_UI_PIN);pin=brevo.NEW_UI_PIN
   self.assertEqual(m.blob((root/key).read_bytes()),pin)
if __name__=="__main__":unittest.main()
