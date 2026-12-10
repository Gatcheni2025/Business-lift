import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-email-send-controls")
class Tests(unittest.TestCase):
 def test_pins(self):
  root=HERE.parent.parent/m.REL
  self.assertEqual(load("install-direct-email-composer").PINS[m.UI][1],m.PINS[m.UI][0])
  brevo=load('install-brevo-requested-mail')
  self.assertEqual(m.PINS[m.UI][1],brevo.OLD_UI_PIN)
  self.assertEqual(m.blob((root/m.UI).read_bytes()),brevo.NEW_UI_PIN)
  self.assertEqual(m.blob((root/m.ROUTE).read_bytes()),m.ROUTE_PIN)
 def test_exact_hook_and_preservation(self):
  old=b"old helper\n"+m.HOOK+b"\nend"
  new=b"new helper\n"+m.HOOK+b"\nend"
  raw=b"all current features\n"+m.hooked(old)+b"\nother code"
  revised=m.candidate(raw,m.hooked(old),m.hooked(new))
  self.assertEqual(revised,raw.replace(m.hooked(old),m.hooked(new)))
  self.assertEqual(m.candidate(revised,m.hooked(old),m.hooked(new)),revised)
  with self.assertRaises(RuntimeError):m.candidate(b"unknown",m.hooked(old),m.hooked(new))
if __name__=="__main__":unittest.main()
