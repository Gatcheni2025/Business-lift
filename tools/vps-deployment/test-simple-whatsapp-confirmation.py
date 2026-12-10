import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-simple-whatsapp-confirmation")
class Tests(unittest.TestCase):
 def test_pin(self):
  raw=(HERE.parent.parent/m.REL).read_bytes()
  listing=load('install-listing-update-templates')
  old,new=listing.PINS['whatsapp-manual-ui.js']
  self.assertEqual(old,m.NEW_PIN)
  voucher=load('install-registration-voucher-templates')
  self.assertEqual(new,voucher.PINS['whatsapp-manual-ui.js'][0])
  self.assertEqual(m.blob(raw),voucher.PINS['whatsapp-manual-ui.js'][1])
  self.assertNotIn(b"globalThis.prompt",raw)
  self.assertEqual(load("install-founding-listing-templates").TEMPLATES["whatsapp-manual-ui.js"][1],m.OLD_PIN)
 def test_exact_only(self):
  old=b"old helper";new=b"new helper";raw=b"registration and email\n"+old+b"\nall search and dashboard"
  result=m.candidate(raw,old,new)
  self.assertEqual(result,raw.replace(old,new))
  self.assertEqual(m.candidate(result,old,new),result)
  for bad in (b"unknown",old+old,new+new,old+new):
   with self.assertRaises(RuntimeError):m.candidate(bad,old,new)
 def test_protect_message_and_send_logic(self):
  before=b"template\nconst refreshTeyzaWhatsAppSent=()=>{\n mark.onclick=async()=>{\n  prompt();\n  if(!isCurrent(c,seq,g))return;\n  existingLedger();\n };};"
  after=before.replace(b"prompt()",b"globalThis.confirm('actual sent')")
  m.verify_change(before,after)
  with self.assertRaises(RuntimeError):m.verify_change(before,after.replace(b"template",b"other"))
  with self.assertRaises(RuntimeError):m.verify_change(before,after.replace(b"existingLedger",b"sendMessage"))
if __name__=="__main__":unittest.main()
