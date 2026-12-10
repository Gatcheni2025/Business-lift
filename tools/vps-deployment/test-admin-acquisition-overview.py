import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-admin-acquisition-overview");contact=load("install-no-contact-status");acq=load("install-acquisition-channel-status");save=load("install-voucher-save-send")
class Tests(unittest.TestCase):
 def test_source_pins(self):
  root=HERE.parent.parent/"services"/"teyza-staff-campaigns"
  for key,(_,pin) in m.PINS.items():self.assertEqual(m.blob((root/key).read_bytes()),pin)
  repair=load("install-admin-directory-merge-fix")
  for key,pin in m.NEW_PINS.items():
   if key=="admin-acquisition-overview.cjs":
    self.assertEqual(pin,repair.OLD_PIN);pin=repair.NEW_PIN
   self.assertEqual(m.blob((root/key).read_bytes()),pin)
 def test_html_category_replacement(self):
  raw=b'<select id="province"></select><select id="category"><option value="spaza">Spaza</option><option value="variety">Other</option><option value="wholesale">Wholesalers</option></select><input id="query">'
  result=m.html_candidate(raw)
  self.assertEqual(result,b'<select id="province"></select><select id="category">'+m.HTML_NEW+b'</select><input id="query">')
  self.assertEqual(m.html_candidate(result),result)
  with self.assertRaises(RuntimeError):m.html_candidate(raw.replace(b'value="spaza"',b'value="unknown"'))
 def test_gateway_exact_anchors(self):
  base=b"\n".join([b"async function g(){if(true){",m.SEARCH,acq.SEARCH,contact.CONTACT,contact.DATA,save.DIRECTORY_NEW,b"}else if(req.method==='POST'){",m.CRM,save.QUEUE_NEW,b"}}"])
  initial=contact.gateway_candidate(acq.gateway_candidate(base,save),acq,save)
  new=m.gateway_candidate(initial,contact,acq,save)
  self.assertEqual(m.gateway_candidate(new,contact,acq,save),new)
  self.assertIn(b"requireAdmin(id);result=await require('./admin-acquisition-overview.cjs').overview",new)
  self.assertEqual(new.replace(m.SEARCH_NEW,m.SEARCH).replace(m.CRM_NEW,m.CRM),initial)
  with tempfile.TemporaryDirectory() as tmp:
   p=Path(tmp)/"g.cjs";p.write_bytes(new);subprocess.run(["node","--check",str(p)],check=True)
 def test_ui_exact_hooks(self):
  raw=b"// existing rows\n"+m.RESET+b"}\n"+m.LOAD+b"}\n"
  before=b"// existing rows";after=b"// updated rows";helper=b"// overview"
  new=m.ui_candidate(raw,before,after,helper)
  self.assertEqual(m.ui_candidate(new,before,after,helper),new)
  self.assertIn(m.LOAD_NEW,new);self.assertIn(m.RESET_NEW,new)
  with self.assertRaises(RuntimeError):m.ui_candidate(raw.replace(m.LOAD,b"unknown"),before,after,helper)
if __name__=="__main__":unittest.main()
