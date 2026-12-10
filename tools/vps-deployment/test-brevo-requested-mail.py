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
class ZohoReleaseTests(unittest.TestCase):
 def test_pins_schema_and_worker(self):
  spec=importlib.util.spec_from_file_location("zoho_release",HERE/"install-zoho-dashboard.py")
  release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
  root=HERE.parent.parent/m.REL
  for name,pin in release.PINS.items():self.assertEqual(m.blob((root/name).read_bytes()),pin)
  for _,name,pin in release.HELPERS.values():self.assertEqual(m.blob((HERE/name).read_bytes()),pin)
  sql=(root/"business-mail-zoho-dashboard.sql").read_bytes()
  bodies=release.bodies(sql)
  self.assertEqual(set(bodies),release.WORKER_SIGS|release.ADMIN_SIGS)
  self.assertIn(b"business_mail_offer_authorization",bodies["teyza.mail_v6_dashboard_transport(uuid)"])
  self.assertIn(b"business_mail_request",bodies["teyza.mail_v6_dashboard_transport(uuid)"])
  self.assertIn(b"email_sent",bodies["teyza.mail_v6_dashboard_finish(uuid,text,text,text)"])
  self.assertNotIn(b"email_sent",bodies["teyza.zoho_dashboard_test_finish(uuid,text,text,text)"])
  patch_spec=importlib.util.spec_from_file_location("worker_patch",HERE/"zoho-dashboard-worker-candidate.py")
  patch=importlib.util.module_from_spec(patch_spec);patch_spec.loader.exec_module(patch)
  from unittest.mock import patch as mock_patch
  installed=b"\n".join([m.NEW_PROVIDER,m.NEW_ACCEPT,m.NEW_FINISH,m.NEW_MAIN])
  with mock_patch.object(m,"worker_candidate",return_value=installed):
   raw=patch.candidate(m,b"fixture",installed)
   self.assertIn(b"dual.sendBusiness",raw);self.assertIn(b"dual.runTest()",raw)
   self.assertIn(b"mail_v6_dashboard_finish",raw);self.assertIn(m.NEW_PROVIDER,raw)
   with self.assertRaises(RuntimeError):patch.candidate(m,b"fixture",b"unexpected")
  self.assertEqual(release.bundle(m,b"prefixOLDsuffix",b"OLD",b"NEW"),b"prefixNEWsuffix")
  self.assertEqual(release.bundle(m,b"prefixNEWsuffix",b"OLD",b"NEW"),b"prefixNEWsuffix")
  with self.assertRaises(RuntimeError):release.bundle(m,b"OLDOLD",b"OLD",b"NEW")
class ZohoSelfTestReleaseTests(unittest.TestCase):
 def test_exact_test_only_changes(self):
  spec=importlib.util.spec_from_file_location("selftest",HERE/"install-zoho-self-test.py")
  release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
  zspec=importlib.util.spec_from_file_location("zoho",HERE/"install-zoho-dashboard.py")
  z=importlib.util.module_from_spec(zspec);zspec.loader.exec_module(z)
  root=HERE.parent.parent/m.REL
  self.assertEqual(m.blob((HERE/"install-zoho-dashboard.py").read_bytes()),release.PREVIOUS_PIN)
  old={name:(root/name).read_bytes() for name in z.PINS}
  new={name:(root/name).read_bytes() for name in release.PINS}
  for name,pin in release.PINS.items():self.assertEqual(m.blob(new[name]),pin)
  release.verify_sources(old,new)
  a=z.bodies(old["business-mail-zoho-dashboard.sql"])
  b=z.bodies(release.full_sql(old["business-mail-zoho-dashboard.sql"]))
  self.assertEqual([k for k in a if a[k]!=b[k]],[release.QUEUE])
  self.assertIn(b"u.actor_role<>'admin'",b[release.QUEUE])
  self.assertIn(b"interval '1 minute'",b[release.QUEUE])
  self.assertIn(b"interval '24 hours'",b[release.QUEUE])
  self.assertIn(b"if(email==='support@teyza.co.za')",new["business-mail-zoho-self-test-route.cjs"])
  self.assertIn(b"v!==officialSender&&address.test",new["business-mail-zoho-self-test-ui.js"])
  with self.assertRaises(RuntimeError):release.verify_sources(old,{**new,"business-mail-zoho-self-test-route.cjs":b"unexpected"})
class PersonalizedEmailReleaseTests(unittest.TestCase):
 def test_pins_and_narrow_replacement(self):
  spec=importlib.util.spec_from_file_location("copy",HERE/"install-personalized-email-v3.py")
  release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
  root=HERE.parent.parent/m.REL
  for name,(target,pin) in release.TARGETS.items():
   original=(root/name).read_bytes();updated=(root/target).read_bytes()
   self.assertEqual(m.blob(original),release.ASSETS[name][0][2])
   self.assertEqual(m.blob(updated),pin)
   controls=b"unchanged sending controls"
   self.assertEqual(release.candidate(original+controls,[original],updated),updated+controls)
   self.assertEqual(release.candidate(updated+controls,[original],updated),updated+controls)
   with self.assertRaises(RuntimeError):release.candidate(original+original,[original],updated)
   with self.assertRaises(RuntimeError):release.candidate(b"unknown",[original],updated)
  self.assertEqual(m.blob((HERE/"install-brevo-requested-mail.py").read_bytes()),release.HELPER_PIN)
class PersonalizedCommunicationsReleaseTests(unittest.TestCase):
 def test_whatsapp_copy_only_and_combined_pins(self):
  spec=importlib.util.spec_from_file_location("combined",HERE/"install-personalized-communications-v3.py")
  release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
  root=HERE.parent.parent/m.REL
  original=(root/"whatsapp-manual-ui.js").read_bytes()
  revised=(root/release.WA_TARGET[1]).read_bytes()
  self.assertEqual(m.blob(original),release.WA_VARIANTS[0][2])
  self.assertEqual(m.blob(revised),release.WA_TARGET[2])
  self.assertEqual(original.split(release.WA_ANCHOR,1)[1],revised.split(release.WA_ANCHOR,1)[1])
  self.assertEqual(release.whatsapp_candidate(b"head"+original+b"tail",[original],revised),b"head"+revised+b"tail")
  self.assertEqual(release.whatsapp_candidate(b"head"+revised+b"tail",[original],revised),b"head"+revised+b"tail")
  with self.assertRaises(RuntimeError):release.whatsapp_candidate(original,[original],revised+b"unexpected")
  with self.assertRaises(RuntimeError):release.whatsapp_candidate(original+original,[original],revised)
  for name,(target,pin) in release.TARGETS.items():
   self.assertEqual(m.blob((root/target).read_bytes()),pin)
   self.assertEqual(m.blob((root/name).read_bytes()),release.ASSETS[name][0][2])
class ZohoWorkerBindingReleaseTests(unittest.TestCase):
 def test_pins_and_exact_worker_changes(self):
  spec=importlib.util.spec_from_file_location("binding",HERE/"install-zoho-worker-binding.py")
  release=importlib.util.module_from_spec(spec);spec.loader.exec_module(release)
  root=HERE.parent.parent/m.REL
  self.assertEqual(m.blob((root/release.MODULE).read_bytes()),release.MODULE_PIN)
  self.assertEqual(m.blob((HERE/"install-zoho-self-test.py").read_bytes()),release.PREVIOUS_PIN)
  raw=b"\n".join([b"pool.connect()",b"const value=async(sql,args=[])=>{const {rows}=await db.query(sql,args)",release.OLD_BIND,release.OLD_SEND,b".then(()=>dual.runTest())",b"unchanged business authorization"])
  after=release.candidate(m,raw)
  self.assertIn(release.NEW_BIND,after);self.assertIn(release.NEW_SEND,after)
  self.assertEqual(after.replace(release.NEW_BIND,release.OLD_BIND).replace(release.NEW_SEND,release.OLD_SEND),raw)
  with self.assertRaises(RuntimeError):release.candidate(m,raw.replace(b"pool.connect()",b"unknown"))
  with self.assertRaises(RuntimeError):release.candidate(m,raw+release.OLD_BIND)
if __name__=="__main__":unittest.main()
