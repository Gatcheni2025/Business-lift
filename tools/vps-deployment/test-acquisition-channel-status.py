#!/usr/bin/env python3
import importlib.util
from pathlib import Path
import unittest
from types import SimpleNamespace
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-acquisition-channel-status")
prior=load("install-admin-communications-format")
save=load("install-voucher-save-send")
class Tests(unittest.TestCase):
 def test_exact_production_anchors_and_idempotence(self):
  old={"business-introduction-email.js":b"approved","whatsapp-manual-ui.js":b"old whatsapp","business-mail-manual-ui.js":b"old mail\n"+prior.HOOK+b"\nend"}
  assets={"business-introduction-email.js":b"approved","whatsapp-manual-ui.js":b"new whatsapp","business-mail-manual-ui.js":b"new mail\n"+prior.HOOK+b"\nend","acquisition-channel-ui.js":b"row helper"}
  raw=b"\n".join([m.ROW,prior.RENDER_NEW,m.OPT,old["business-introduction-email.js"]+b"\n"+prior.combined(old["whatsapp-manual-ui.js"],old["business-mail-manual-ui.js"])])
  new=m.ui_candidate(raw,prior,old,assets)
  self.assertEqual(new.count(b"approved"),1);self.assertIn(m.ROW_NEW,new);self.assertIn(m.OPT_NEW,new)
  self.assertEqual(m.ui_candidate(new,prior,old,assets),new)
  with self.assertRaises(RuntimeError):m.ui_candidate(raw.replace(m.ROW,b"unknown"),prior,old,assets)
  gw=b"\n".join([m.SEARCH,save.DIRECTORY_NEW,save.QUEUE_NEW]);candidate=m.gateway_candidate(gw,save)
  self.assertIn(m.SEARCH_NEW,candidate);self.assertIn(b"externalRecipient",candidate);self.assertIn(b"statusForEntry",candidate)
  self.assertEqual(m.gateway_candidate(candidate,save),candidate)
  with self.assertRaises(RuntimeError):m.gateway_candidate(gw.replace(m.SEARCH,b"unknown"),save)
 def test_release_pins(self):
  root=HERE.parent.parent/"services"/"teyza-staff-campaigns"
  # WhatsApp helper was superseded by the separately pinned, tested guidance installer.
  guidance=load('install-whatsapp-sent-guidance')
  self.assertEqual(m.PINS['whatsapp-manual-ui.js'],guidance.OLD_PIN)
  simple=load('install-simple-email-confirmation')
  restored=load('install-email-status-restoration')
  founding=load('install-founding-listing-templates')
  contact=load('install-no-contact-status')
  overview=load('install-admin-acquisition-overview')
  confirmation=load('install-simple-whatsapp-confirmation')
  listing=load('install-listing-update-templates')
  direct=load('install-direct-email-composer')
  controls=load('install-email-send-controls')
  brevo=load('install-brevo-requested-mail')
  voucher=load('install-registration-voucher-templates')
  for name,pin in m.PINS.items():
   if name in simple.PINS:
    self.assertEqual(pin,simple.PINS[name][0]);pin=simple.PINS[name][1]
   if name in restored.PINS:
    self.assertEqual(pin,restored.PINS[name][0]);pin=restored.PINS[name][1]
   if name=='whatsapp-manual-ui.js':pin=guidance.NEW_PIN
   if name in founding.TEMPLATES:
    self.assertEqual(pin,founding.TEMPLATES[name][0]);pin=founding.TEMPLATES[name][1]
   if name in contact.PINS:
    self.assertEqual(pin,contact.PINS[name][0]);pin=contact.PINS[name][1]
   if name in overview.PINS:
    self.assertEqual(pin,overview.PINS[name][0]);pin=overview.PINS[name][1]
   if name=='whatsapp-manual-ui.js':
    self.assertEqual(pin,confirmation.OLD_PIN);pin=confirmation.NEW_PIN
   if name in listing.PINS:
    self.assertEqual(pin,listing.PINS[name][0]);pin=listing.PINS[name][1]
   if name in direct.PINS:
    self.assertEqual(pin,direct.PINS[name][0]);pin=direct.PINS[name][1]
   if name in controls.PINS:
    self.assertEqual(pin,controls.PINS[name][0]);pin=controls.PINS[name][1]
   if name in voucher.PINS:
    self.assertEqual(pin,voucher.PINS[name][0]);pin=voucher.PINS[name][1]
   if name==brevo.UI:
    self.assertEqual(pin,brevo.OLD_UI_PIN);pin=brevo.NEW_UI_PIN
   self.assertEqual(m.blob((root/name).read_bytes()),pin,name)
if __name__=="__main__":unittest.main()
