#!/usr/bin/env python3
"""Offline validation of the pinned communications installer; no VPS or provider calls."""
import hashlib
import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("installer",HERE/"install-admin-communications-format.py")
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
class InstallerTests(unittest.TestCase):
 def setUp(self):
  self.old={"whatsapp-manual-ui.js":b"old helper","business-mail-manual-ui.js":b"old email\n"+m.HOOK+b"\nold end"}
  self.intermediate=b"intermediate email\n"+m.HOOK+b"\nintermediate end"
  self.deployed={"whatsapp-manual-ui.js":b"deployed helper","business-mail-manual-ui.js":b"deployed email\n"+m.HOOK+b"\ndeployed end"}
  self.new={"business-introduction-email.js":b"new voucher template","whatsapp-manual-ui.js":b"new helper","business-mail-manual-ui.js":b"new email\n"+m.HOOK+b"\nnew end"}
  self.expected=b"prefix\n"+m.RENDER_NEW+b"\n"+self.new["business-introduction-email.js"]+b"\n"+m.combined(self.new["whatsapp-manual-ui.js"],self.new["business-mail-manual-ui.js"])+b"\nsuffix"
 def test_existing_variants_and_idempotence(self):
  for email in (self.old["business-mail-manual-ui.js"],self.intermediate):
   standalone=b"prefix\n"+m.RENDER+b"\n"+email+b"\nsuffix"
   combined=b"prefix\n"+m.RENDER_NEW+b"\n"+m.combined(self.old["whatsapp-manual-ui.js"],email)+b"\nsuffix"
   deployed=b"prefix\n"+m.RENDER_NEW+b"\n"+m.combined(self.deployed["whatsapp-manual-ui.js"],self.deployed["business-mail-manual-ui.js"])+b"\nsuffix"
   for raw in (standalone,combined,deployed,self.expected):
    self.assertEqual(m.candidate(raw,self.old,self.intermediate,self.deployed,self.new),self.expected)
 def test_current_production_composer_upgrades_without_duplicate_template(self):
  current={"business-introduction-email.js":self.new["business-introduction-email.js"],"whatsapp-manual-ui.js":b"current helper","business-mail-manual-ui.js":b"current email\n"+m.HOOK+b"\ncurrent end"}
  raw=b"prefix\n"+m.RENDER_NEW+b"\n"+current["business-introduction-email.js"]+b"\n"+m.combined(current["whatsapp-manual-ui.js"],current["business-mail-manual-ui.js"])+b"\nsuffix"
  revised=m.candidate(raw,self.old,self.intermediate,self.deployed,self.new,current)
  self.assertEqual(revised,self.expected)
  self.assertEqual(revised.count(current["business-introduction-email.js"]),1)
  self.assertEqual(m.candidate(revised,self.old,self.intermediate,self.deployed,self.new,current),revised)
 def test_unknown_and_duplicate_baselines_stop(self):
  for raw in (b"unknown",self.expected+self.expected,self.old["business-mail-manual-ui.js"]+self.old["business-mail-manual-ui.js"]+m.RENDER):
   with self.assertRaises(RuntimeError):
    m.candidate(raw,self.old,self.intermediate,self.deployed,self.new)
 def test_release_assets_match_pins(self):
  root=HERE.parent.parent/"services"/"teyza-staff-campaigns"
  for name,pin in m.PINS.items():
   self.assertEqual(m.blob((root/name).read_bytes()),pin,name)
if __name__=="__main__":
 unittest.main()
