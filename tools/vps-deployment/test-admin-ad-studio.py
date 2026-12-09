import importlib.util
from pathlib import Path
import unittest
from unittest.mock import MagicMock
p=Path(__file__).resolve().parent/"install-admin-ad-studio.py"
s=importlib.util.spec_from_file_location("studio",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class StudioInstallerTests(unittest.TestCase):
    def test_every_release_pin_matches_checked_out_source_bytes(self):
        m.validate_pins()
        root=p.parents[2]
        for rel,pin in [(m.PRIOR_PATH,m.PRIOR_PIN),*m.PINS.values()]:
            with self.subTest(source=rel):
                self.assertEqual(m.blob((root/rel).read_bytes()),pin)
    def test_advertising_worker_is_separate_from_existing_registration_client(self):
        root=p.parents[2]
        rel,pin=m.PINS["worker"]
        self.assertTrue(rel.endswith("/commerce/admin-ad-image-worker-client.cjs"))
        bridge=(root/m.PINS["bridge"][0]).read_text()
        self.assertIn("require('./admin-ad-image-worker-client.cjs')",bridge)
        self.assertNotIn("require('../real-evidence-worker-client.cjs')",bridge)
        self.assertEqual(m.blob((root/rel).read_bytes()),pin)
        source=p.read_text()
        self.assertIn('accept(g.REVIEW_ROOT/"commerce/admin-ad-image-worker-client.cjs","worker",None)',source)
        self.assertNotIn('accept(g.REVIEW_ROOT/"real-evidence-worker-client.cjs"',source)
    def test_malformed_hash_stops_before_fetch(self):
        with self.assertRaisesRegex(RuntimeError,"Malformed source hash"):
            m.fetch(m.COMMIT,"fixture","a"*38)
    def test_scoped_admin_route_retains_session_guard(self):
        old=b"'/admin/registrations/real/growth-ad-publish'\nconst id=await auth.session(token);requireAdmin(id);result=await genuineReview(id,token,req.url.split('/').pop(),await jsonBody(req));if(!same(await auth.session(token),id))throw err(403,'Session changed.');"
        new=m.gateway_candidate(old)
        self.assertIn(b"'/admin/registrations/real/growth-ad-studio'",new)
        self.assertEqual(m.gateway_candidate(new),new)
        with self.assertRaises(RuntimeError):m.gateway_candidate(old.replace(b"requireAdmin(id);",b""))
    def test_ui_refuses_unknown_premium_version(self):
        with self.assertRaises(RuntimeError):m.ui_candidate(b"unknown",b"new")
        self.assertEqual(m.ui_candidate(b"prefix\nnew",b"new"),b"prefix\nnew")
    def test_feed_rejects_unpublished_state(self):
        g=MagicMock()
        g.duration.checked_probe.return_value=b'{"ok":true,"schema":1,"ads":[{"publicationState":"pending_review","campaignType":"admin_promotion"}]}'
        with self.assertRaises(RuntimeError):m.probe_feed(g)
        g.duration.checked_probe.return_value=b'{"ok":true,"schema":1,"ads":[]}'
        m.probe_feed(g)
if __name__=="__main__":unittest.main()
