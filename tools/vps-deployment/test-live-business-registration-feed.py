import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("feed",HERE/"install-live-business-registration-feed.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
 def test_pins_and_projection(self):
  root=HERE.parent.parent/m.REL
  for name,pin in m.PINS.items():self.assertEqual(m.blob((root/name).read_bytes()),pin)
  checks=m.inventory((root/"live-business-registration-feed.sql").read_bytes())
  self.assertIn(b"count(registered_at)",checks)
  self.assertIn(b"has_table_privilege",checks)
 def test_patch_exact_gateway_and_existing_security(self):
  base=b"unchanged auth\\n"+m.ROUTE+b"\\n"+m.OLD+b"\\n}else if(req.method==='POST'){other}"
  after=m.gateway_candidate(base)
  self.assertEqual(after,base.replace(m.OLD,m.NEW))
  self.assertEqual(m.gateway_candidate(after),after)
  self.assertIn(b"requireAdmin(id)",after);self.assertIn(b"same(await auth.session(token),id)",after)
  with self.assertRaises(RuntimeError):m.gateway_candidate(base.replace(m.OLD,b"unexpected"))
 def test_html_and_browser_idempotence(self):
  for patches,fn in [(m.HTML_PATCHES,m.html_candidate),(m.UI_PATCHES,m.browser_candidate)]:
   raw=b"\\n".join(x for x,_ in patches)+(b"\\n"+m.DATE_ANCHOR if fn is m.browser_candidate else b"")
   after=fn(raw)
   self.assertEqual(fn(after),after)
   self.assertIn(b"Area",after)
   with self.assertRaises(RuntimeError):fn(raw.replace(patches[0][0],b"unexpected"))
  self.assertIn(b"Africa/Johannesburg",m.DATE_HELPER)
if __name__=="__main__":unittest.main()
