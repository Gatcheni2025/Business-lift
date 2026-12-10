import importlib.util
from pathlib import Path
import unittest
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location("brevo",HERE/"install-brevo-requested-mail.py")
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
class Tests(unittest.TestCase):
 def test_pins(self):
  root=HERE.parent.parent/m.REL
  for name,pin in m.PINS.items():self.assertEqual(m.blob((root/name).read_bytes()),pin)
  self.assertEqual(m.blob((root/m.UI).read_bytes()),m.NEW_UI_PIN)
  self.assertEqual(m.blob((root/"introduction-pilot.sql").read_bytes()),m.INTRO_PIN)
 def test_status_compatibility_and_rollback(self):
  root=HERE.parent.parent/m.REL
  old,new=m.state_candidate((root/"introduction-pilot.sql").read_bytes())
  self.assertEqual(new,(root/"brevo-introduction-status.sql").read_bytes())
  self.assertIn(b"j.provider_id=j.internet_id",new)
  self.assertIn(b"j.provider_id ~ '^[0-9]{1,30}$'",new)
  self.assertIn(b"AND NOT j.campaign",new)
  s=(root/"brevo-requested-mail.sql").read_bytes()
  dry=m.migration(s,new,False)
  self.assertIn(b"ROLLBACK;",dry);self.assertNotIn(b"COMMIT;",dry)
  self.assertIn(new,dry)
 def test_structured_credentials(self):
  raw='a(ss) 1 "zoho.json" "/etc/teyza-mail-pilot/zoho.json"'
  self.assertEqual(m.parse_load_credentials(raw),{"zoho.json":str(m.ZOHO)})
  raw='a(ss) 2 "brevo.key" "/root/teyza-brevo-api.key" "zoho.json" "/etc/teyza-mail-pilot/zoho.json"'
  self.assertEqual(m.parse_load_credentials(raw),{"zoho.json":str(m.ZOHO),"brevo.key":str(m.KEY)})
  for bad in ('','a(ss) 1 "zoho.json"','a(ss) 2 "zoho.json" "/etc/a" "zoho.json" "/etc/b"','s "zoho.json:/etc/a"'):
   with self.assertRaises(RuntimeError):m.parse_load_credentials(bad)
 def test_unknown_worker_is_rejected(self):
  with self.assertRaises(RuntimeError):m.worker_candidate(b"unknown")
class OneClickReleaseTests(unittest.TestCase):
 def test_pins_and_additive_migration(self):
  spec=importlib.util.spec_from_file_location("one_click",HERE/"install-brevo-one-click.py")
  release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
  root=HERE.parent.parent/m.REL
  for name,pin in release.PINS.items():self.assertEqual(m.blob((root/name).read_bytes()),pin)
  sql=(root/"business-mail-one-click.sql").read_bytes()
  old=(root/"business-mail-final.sql").read_bytes()
  self.assertIn(b"teyza.business_mail_request",release.guard_body(sql))
  self.assertIn(b"teyza.voucher_campaign_permission",release.guard_body(sql))
  self.assertIn(b"v.revoked_at IS NULL",release.guard_body(sql))
  self.assertIn(b"teyza.business_mail_offer_authorization",release.guard_body(sql))
  self.assertNotIn(b"teyza.business_mail_offer_authorization",release.guard_body(old))
  self.assertIn(b"FOR SHARE",release.queue_body(sql))
  self.assertIn(b"ROLLBACK;",release.dryrun(sql))
  self.assertNotIn(b"COMMIT;",release.dryrun(sql))
 def test_exact_production_inactivity_variant(self):
  import hashlib
  spec=importlib.util.spec_from_file_location("one_click",HERE/"install-brevo-one-click.py")
  release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
  root=HERE.parent.parent/m.REL
  old=(root/"business-mail-final.sql").read_bytes()
  sql=(root/"business-mail-one-click.sql").read_bytes()
  self.assertEqual(hashlib.sha256(release.guard_body(old)).hexdigest(),"beef34bf5652ecd67ec662e5005d9090fcb2a4001a85add869527a9b03bbf63a")
  old10=release.guard_with_window(old,10)
  sql10=release.guard_with_window(sql,10)
  self.assertEqual(hashlib.sha256(release.guard_body(old10)).hexdigest(),"4d5a9a741828b9fde7924ccdd30d4e324370682a5d4c350d38148bfb4927326d")
  for minutes,prior,target in ((5,old,sql),(10,old10,sql10)):
   for current in (release.guard_body(prior),release.guard_body(target)):
    self.assertEqual(release.match_guard_window(current,old,sql),(prior,target,minutes))
   self.assertEqual(release.queue_body(target),release.queue_body(sql))
   self.assertEqual(release.guard_body(target),release.guard_body(sql).replace(release.IDLE_ANCHOR,release.IDLE_ANCHOR.replace(b"5 minutes",str(minutes).encode()+b" minutes"),1))
   self.assertIn(b"ROLLBACK;",release.dryrun(target))
  for invalid in (release.guard_body(old10)+b" ",release.guard_body(old10).replace(b"10 minutes",b"15 minutes"),release.guard_body(old10).replace(b"AND c.enabled",b"AND true")):
   with self.assertRaises(RuntimeError):release.match_guard_window(invalid,old,sql)
  with self.assertRaises(RuntimeError):release.guard_with_window(sql,15)
if __name__=="__main__":unittest.main()
