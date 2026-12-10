import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("installer",HERE/"install-founding-listing-templates.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
 def test_pins(self):
  root=HERE.parent.parent/"services"/"teyza-staff-campaigns"
  spec=importlib.util.spec_from_file_location('confirmation',HERE/'install-simple-whatsapp-confirmation.py')
  confirmation=importlib.util.module_from_spec(spec);spec.loader.exec_module(confirmation)
  spec=importlib.util.spec_from_file_location('listing',HERE/'install-listing-update-templates.py')
  listing=importlib.util.module_from_spec(spec);spec.loader.exec_module(listing)
  spec=importlib.util.spec_from_file_location('voucher',HERE/'install-registration-voucher-templates.py')
  voucher=importlib.util.module_from_spec(spec);spec.loader.exec_module(voucher)
  for k,(_,pin) in m.TEMPLATES.items():
   if k=='whatsapp-manual-ui.js':
    self.assertEqual(pin,confirmation.OLD_PIN);pin=confirmation.NEW_PIN
   self.assertEqual(pin,listing.PINS[k][0]);pin=listing.PINS[k][1]
   self.assertEqual(pin,voucher.PINS[k][0]);pin=voucher.PINS[k][1]
   self.assertEqual(m.blob((root/k).read_bytes()),pin)
 def test_only_exact_templates_change(self):
  keys=list(m.TEMPLATES)
  old={keys[0]:b"old mail",keys[1]:b"old wa\nconst refreshTeyzaWhatsAppSent=control;"}
  new={keys[0]:b"new mail",keys[1]:b"new wa\nconst refreshTeyzaWhatsAppSent=control;"}
  m.verify_wa_controls(old[keys[1]],new[keys[1]])
  raw=b"login unchanged\n"+old[keys[0]]+b"\n"+old[keys[1]]+b"\nemail tracking and contact reopen unchanged"
  revised=m.candidate(raw,old,new)
  self.assertEqual(revised,raw.replace(old[keys[0]],new[keys[0]]).replace(old[keys[1]],new[keys[1]]))
  self.assertEqual(m.candidate(revised,old,new),revised)
  with self.assertRaises(RuntimeError):m.candidate(raw.replace(old[keys[0]],b"unexpected"),old,new)
  with self.assertRaises(RuntimeError):m.verify_wa_controls(old[keys[1]],new[keys[1]].replace(b"control",b"other"))
if __name__=="__main__":unittest.main()
