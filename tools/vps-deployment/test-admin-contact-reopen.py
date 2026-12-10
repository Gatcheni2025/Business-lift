import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("installer",HERE/"install-admin-contact-reopen.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
HELPER=(HERE/"admin-contact-reopen.js").read_bytes()
class Tests(unittest.TestCase):
 def test_pin(self):self.assertEqual(m.blob(HELPER),m.HELPER_PIN)
 def test_exact_contact_only(self):
  raw=b"// existing session and email policy\n"+m.OPEN+b"\n closeContact();const seq=++contactGeneration,g=generation;\n "+m.OLD+b"\n return r;\n}\n// WhatsApp and acquisition unchanged"
  new=m.candidate(raw,HELPER)
  self.assertEqual(new,raw.replace(m.OPEN,HELPER+b"\n"+m.OPEN).replace(m.OLD,m.NEW))
  self.assertEqual(m.candidate(new,HELPER),new)
  self.assertTrue(new.endswith(b"// WhatsApp and acquisition unchanged"))
  with tempfile.TemporaryDirectory() as d:
   p=Path(d)/"browser.cjs";p.write_bytes(new);subprocess.run(["node","--check",str(p)],check=True)
  with self.assertRaises(RuntimeError):m.candidate(raw.replace(m.OLD,b"const r=await different();"),HELPER)
if __name__=="__main__":unittest.main()
