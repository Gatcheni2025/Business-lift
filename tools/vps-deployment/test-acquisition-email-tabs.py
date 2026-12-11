import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-acquisition-email-tabs");helper=load("install-brevo-requested-mail")
ROOT=HERE.parent.parent/"services"/"teyza-staff-campaigns"
class Tests(unittest.TestCase):
 def test_exact_ui_only(self):
  old={name:(ROOT/name).read_bytes() for name in m.OLD};new={name:(ROOT/name).read_bytes() for name in m.NEW}
  for name,pin in {**m.OLD,**m.NEW}.items():self.assertEqual(m.blob((ROOT/name).read_bytes()),pin)
  protected=b"unrelated communication templates unchanged"
  raw=protected+old["acquisition-view-ui.js"]+protected+helper.hooked(old["business-mail-zoho-self-test-ui.js"])+protected
  expected=protected+new["acquisition-email-tabs-ui.js"]+protected+helper.hooked(new["business-mail-visible-actions-ui.js"])+protected
  self.assertEqual(m.candidate(helper,raw,old,new),expected)
  self.assertEqual(m.candidate(helper,expected,old,new),expected)
  with self.assertRaises(RuntimeError):m.verify_email_controls(old["business-mail-zoho-self-test-ui.js"],new["business-mail-visible-actions-ui.js"]+b"changed")
  self.assertEqual(m.style(old["acquisition-view-groups.css"],old["acquisition-view-groups.css"],new["acquisition-email-tabs.css"]),old["acquisition-view-groups.css"]+new["acquisition-email-tabs.css"])
if __name__=="__main__":unittest.main()
