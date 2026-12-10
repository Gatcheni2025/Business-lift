import importlib.util
from pathlib import Path
import re
import subprocess
import tempfile
import unittest
HERE=Path(__file__).resolve().parent
def load(name):
 spec=importlib.util.spec_from_file_location(name,HERE/(name+".py"))
 m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
m=load("install-no-contact-status");acq=load("install-acquisition-channel-status");save=load("install-voucher-save-send")
class Tests(unittest.TestCase):
 def test_source_pins_and_css(self):
  root=HERE.parent.parent/"services"/"teyza-staff-campaigns"
  overview=load('install-admin-acquisition-overview')
  for key,(_,pin) in m.PINS.items():
   old,new=overview.PINS[key];self.assertEqual(old,pin)
   self.assertEqual(m.blob((root/key).read_bytes()),new)
  self.assertEqual(m.blob((root/"acquisition-contact-review.sql").read_bytes()),m.SQL_PIN)
  css=(root/"acquisition-contact-review.css").read_bytes()
  self.assertEqual(m.blob(css),m.CSS_PIN);self.assertIn(b":disabled",css);self.assertIn(b"#b91c1c",css)
  self.assertEqual(m.css_candidate(m.css_candidate(b"body{}",css),css),b"body{}"+css)
 def test_exact_gateway_only_and_idempotence(self):
  base=b"\n".join([b"async function g(){if(true){",acq.SEARCH, m.CONTACT,m.DATA,save.DIRECTORY_NEW,b"}else if(req.method==='POST'){",save.QUEUE_NEW,b"}}"])
  # the queue/directory anchors must match the already deployed acquisition version
  old=acq.gateway_candidate(base,save)
  new=m.gateway_candidate(old,acq,save)
  self.assertEqual(m.gateway_candidate(new,acq,save),new)
  self.assertIn(b"delete d.noContactReview",new)
  self.assertIn(b"contactReview(db,token,state.entry,state,result,review)",new)
  self.assertEqual(new.replace(m.DATA_NEW,m.DATA).replace(m.RESULT_NEW,m.RESULT),old)
  with self.assertRaises(RuntimeError):m.gateway_candidate(old.replace(m.CONTACT,b"unknown"),acq,save)
  with tempfile.TemporaryDirectory() as tmp:
   p=Path(tmp)/"g.cjs";p.write_bytes(new);subprocess.run(["node","--check",str(p)],check=True)
 def test_review_schema_detection(self):
  class Fake:
   def __init__(self,result):self.result=result
   def psql(self,query):
    assert query.count(" IS NOT NULL")==3
    return self.result
  self.assertFalse(m.schema_exists(Fake("000")))
  self.assertTrue(m.schema_exists(Fake("111")))
  with self.assertRaises(RuntimeError):m.schema_exists(Fake("110"))
if __name__=="__main__":unittest.main()
