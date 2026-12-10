import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("views",HERE/"install-acquisition-view-groups.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
ROOT=HERE.parent.parent/"services"/"teyza-staff-campaigns"
class Tests(unittest.TestCase):
 def test_pins_and_narrow_bundle(self):
  for name,pin in {**m.OLD,**m.NEW}.items():self.assertEqual(m.blob((ROOT/name).read_bytes()),pin)
  old=(ROOT/"acquisition-channel-ui.js").read_bytes();new=(ROOT/"acquisition-view-ui.js").read_bytes()
  protected=b"email and WhatsApp source stays unchanged"
  self.assertEqual(m.bundle(protected+old+protected,old,new),protected+new+protected)
  self.assertEqual(m.bundle(new,old,new),new)
  with self.assertRaises(RuntimeError):m.bundle(old+old,old,new)
  css=(ROOT/"acquisition-view-groups.css").read_bytes()
  self.assertEqual(m.style(m.style(b"body{}",css),css),b"body{}"+css)
 def test_schema_only_adds_views(self):
  sql=(ROOT/"acquisition-contact-views.sql").read_bytes()
  self.assertEqual(set(m.bodies(sql)),m.FUNCTIONS)
  self.assertEqual(set(m.bodies((ROOT/"acquisition-contact-review.sql").read_bytes())),m.PREVIOUS_FUNCTIONS)
  self.assertNotIn(b"COMMIT;",m.dryrun(sql))
  self.assertNotIn(b"INSERT INTO teyza.nbc_operations_events",sql)
  self.assertNotIn(b"INSERT INTO teyza.nbc_prospects",sql)
  self.assertNotIn(b"ALTER TABLE",sql)
if __name__=="__main__":unittest.main()
